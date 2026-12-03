import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { randomUUID } from 'node:crypto';
import './helpers/register-ts-paths.mjs';
import { withPostgres } from './helpers/postgres.mjs';
import { alice, literal, session, seedUsers } from './helpers/pantry-client.mjs';

const state = { client: null };
globalThis.cookingJourneyTest = state;
const moduleText = (source) => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'server-only') return moduleText('export {};');
  if (specifier === '@/lib/supabase/server') return moduleText('export async function createClient(){return globalThis.cookingJourneyTest.client}');
  if (specifier === '@/lib/supabase/config') return moduleText('export function getSupabaseConfig(){return {url:"https://local.test",key:"test"}}');
  return next(specifier, context);
} });
const pantryRoute = await import('../src/app/api/pantry/route.ts');
const recipeRoute = await import('../src/app/api/recipes/route.ts');
const recipeDetail = await import('../src/app/api/recipes/[id]/route.ts');
const cookingRoute = await import('../src/app/api/cooking-sessions/route.ts');
const sessionDetail = await import('../src/app/api/cooking-sessions/[id]/route.ts');
const reviewRoute = await import('../src/app/api/cooking-sessions/[id]/reviews/route.ts');
const confirmRoute = await import('../src/app/api/cooking-sessions/[id]/confirm/route.ts');
const { createHttpCookingApi } = await import('../src/features/recipes/cooking-api.ts');

test('authenticated pantry to recipe to confirmed cooking runs through real routes and SQL', async () => {
  await withPostgres(async ({ sql }) => {
    await seedUsers(sql);
    state.client = {
      auth: { getUser: async () => ({ data: { user: { id: alice } }, error: null }) },
      rpc: async (name, args = {}) => {
        assert.match(name, /^[a-z_]+$/);
        const values = Object.entries(args).map(([key, value]) => {
          assert.match(key, /^[a-z_]+$/);
          const text = value === null ? 'null' : typeof value === 'object' ? literal(value) : typeof value === 'number' ? String(value) : `'${String(value).replaceAll("'", "''")}'`;
          return `${key} => ${text}`;
        });
        const output = await sql(session(alice, `select public.${name}(${values.join(',')})`));
        return { data: JSON.parse(output.split('\n').at(-1)), error: null };
      },
    };
    const previousSource = process.env.RECIPE_SOURCE;
    const previousOrigin = process.env.APP_ORIGIN;
    process.env.RECIPE_SOURCE = 'catalog';
    process.env.APP_ORIGIN = 'http://localhost:3000';
    try {
      const constraints = { servings: 2, maxMinutes: 30, diets: ['vegan'], allergies: ['milk', 'egg'], excludedFoods: [], equipment: ['knife', 'board', 'bowl', 'fridge', 'pot', 'pan', 'stovetop', 'microwave'] };
      const empty = await recipeRoute.POST(new Request('http://localhost:3000/api/recipes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: randomUUID(), constraints }),
      }));
      assert.equal(empty.status, 201, await empty.clone().text());
      assert.deepEqual(await empty.json(), { recipes: [] });
      const today = new Date().toISOString().slice(0, 10);
      for (const [name, quantity] of [['Cooked chickpeas', 600], ['Spinach', 400]]) {
        const response = await pantryRoute.POST(new Request('http://localhost:3000/api/pantry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, quantity, unit: 'g', storageLocation: 'Fridge', addedOn: today, expiration: { kind: 'unknown' } }) }));
        assert.equal(response.status, 201, await response.clone().text());
      }
      const before = (await state.client.rpc('pantry_list')).data.items;
      const fetchImpl = async (path, options) => {
        const request = new Request(`http://localhost:3000${path}`, options);
        const pathname = new URL(request.url).pathname;
        if (pathname === '/api/recipes') return options.method === 'POST' ? recipeRoute.POST(request) : recipeRoute.GET(request);
        if (pathname === '/api/cooking-sessions') return options.method === 'POST' ? cookingRoute.POST(request) : cookingRoute.GET(request);
        const parts = pathname.split('/');
        const params = { params: Promise.resolve({ id: parts[3] }) };
        if (parts[2] === 'recipes') return recipeDetail.GET(request, params);
        if (parts[4] === 'reviews') return reviewRoute.POST(request, params);
        if (parts[4] === 'confirm') return confirmRoute.POST(request, params);
        return sessionDetail.GET(request, params);
      };
      const api = createHttpCookingApi({ fetchImpl });
      assert.equal((await api.list()).recipes.length, 0);
      const requestId = randomUUID();
      const generated = await api.generate(requestId, constraints);
      assert.equal(generated.recipes.length, 1);
      assert.ok(generated.recipes.every((recipe) => recipe.matches.every((match) => match.missingAmount === 0)));
      assert.deepEqual(await api.generate(requestId, constraints), generated);
      const selected = generated.recipes.find((recipe) => recipe.draft.template === 'chickpea_salad');
      assert.ok(selected);
      assert.equal(selected.rank.coverage, 1);
      assert.equal(selected.matches.filter((match) => match.missingAmount > 0).length, 0);
      const recipe = (await api.recipe(selected.id)).recipe;
      assert.ok(recipe.timeline.cleanup.length > 0);
      assert.ok(recipe.timeline.steps.some((step) => step.attention === 'inactive'));
      const { session: cooking } = await api.start(randomUUID(), recipe.id);
      assert.equal((await api.sessions()).sessions[0].id, cooking.id);
      assert.equal((await api.session(cooking.id)).session.status, 'cooking');
      const { review } = await api.review(cooking.id);
      assert.deepEqual((await state.client.rpc('pantry_list')).data.items, before);
      const intent = { requestId: randomUUID(), reviewId: review.id, deductions: review.lines.map((line) => ({ itemId: line.item.id, amount: line.suggestedAmount })) };
      const completed = await api.confirm(cooking.id, intent);
      assert.equal(completed.session.status, 'completed');
      assert.equal(completed.entries.length, 2);
      assert.ok(completed.entries.every((entry) => entry.operation === 'recipe_deduction' && entry.quantityDelta < 0));
      const after = (await state.client.rpc('pantry_list')).data.items;
      assert.equal(after.find((item) => item.name === 'Cooked chickpeas').quantity, 300);
      assert.equal(after.find((item) => item.name === 'Spinach').quantity, 200);
      assert.equal((await api.confirm(cooking.id, intent)).replayed, true);
      assert.deepEqual((await state.client.rpc('pantry_list')).data.items, after);
      assert.equal((await api.session(cooking.id)).session.status, 'completed');
      const chickpeas = after.find((item) => item.name === 'Cooked chickpeas');
      const updated = await state.client.rpc('pantry_update', {
        p_item_id: chickpeas.id,
        p_request: { expectedVersion: chickpeas.version, changes: { quantity: 0 } },
      });
      assert.ok(updated.data.item, JSON.stringify(updated.data));
      assert.deepEqual((await api.list()).recipes, []);
      assert.deepEqual((await api.generate(requestId, constraints)).recipes, []);
      const savedDetail = (await api.recipe(selected.id)).recipe;
      assert.ok(savedDetail.matches.some((match) => match.missingAmount > 0));
    } finally {
      if (previousSource === undefined) delete process.env.RECIPE_SOURCE; else process.env.RECIPE_SOURCE = previousSource;
      if (previousOrigin === undefined) delete process.env.APP_ORIGIN; else process.env.APP_ORIGIN = previousOrigin;
    }
  });
});
