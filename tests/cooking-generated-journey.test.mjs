import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { randomUUID } from 'node:crypto';
import './helpers/register-ts-paths.mjs';
import { withPostgres } from './helpers/postgres.mjs';
import { proposal } from './helpers/generated-recipe.mjs';
import { alice, literal, session, seedUsers } from './helpers/pantry-client.mjs';

const state = { client: null };
globalThis.generatedCookingJourneyTest = state;
const moduleText = (source) => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'server-only') return moduleText('export {};');
  if (specifier === '@/lib/supabase/server') return moduleText('export async function createClient(){return globalThis.generatedCookingJourneyTest.client}');
  if (specifier === '@/lib/supabase/config') return moduleText('export function getSupabaseConfig(){return {url:"https://local.test",key:"test"}}');
  return next(specifier, context);
} });
const pantryRoute = await import('../src/app/api/pantry/route.ts');
const pantryItemRoute = await import('../src/app/api/pantry/[itemId]/route.ts');
const { convertPackageQuantity } = await import('../src/features/pantry/package-quantity-core.ts');
const { itemToPantryFormValues, computePantryChanges } = await import('../src/features/pantry/pantry-form-core.ts');
const recipeRoute = await import('../src/app/api/recipes/route.ts');
const recipeDetail = await import('../src/app/api/recipes/[id]/route.ts');
const cookingRoute = await import('../src/app/api/cooking-sessions/route.ts');
const sessionDetail = await import('../src/app/api/cooking-sessions/[id]/route.ts');
const reviewRoute = await import('../src/app/api/cooking-sessions/[id]/reviews/route.ts');
const confirmRoute = await import('../src/app/api/cooking-sessions/[id]/confirm/route.ts');
const { createHttpCookingApi } = await import('../src/features/recipes/cooking-api.ts');

test('a corrected12-count egg carton persists through pantry edit, recipe generation and exact cooking deductions', async () => {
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
    const previousKey = process.env.OPENAI_API_KEY;
    const previousModel = process.env.RECIPE_MODEL;
    const previousFetch = globalThis.fetch;
    let providerCalls = 0;
    globalThis.fetch = async (url, init) => {
      assert.equal(url, 'https://api.openai.com/v1/responses');
      providerCalls++;
      const sent = JSON.parse(JSON.parse(init.body).input[0].content[0].text);
      const refs = new Map(sent.pantry.map(row=>[row.name,row.itemRef]));
      const remap = ref => refs.get(ref === 'p1' ? 'Eggs' : 'Potatoes');
      const boundProposal = {...proposal,ingredients:proposal.ingredients.map(row=>({...row,itemRef:remap(row.itemRef)})),tasks:proposal.tasks.map(task=>({...task,ingredientRefs:task.ingredientRefs.map(remap)}))};
      return Response.json({status:'completed',output:[{type:'message',status:'completed',content:[{type:'output_text',text:JSON.stringify({drafts:[boundProposal]})}]}]});
    };
    const previousOrigin = process.env.APP_ORIGIN;
    process.env.RECIPE_SOURCE = 'ai';
    process.env.OPENAI_API_KEY = 'test-key';
    process.env.RECIPE_MODEL = 'test-model';
    process.env.APP_ORIGIN = 'http://localhost:3000';
    try {
      const constraints = { servings: 2, maxMinutes: 30, diets: [], allergies: [], excludedFoods: [], equipment: ['knife', 'board', 'bowl', 'fridge', 'pot', 'pan', 'stovetop', 'microwave'] };
      const empty = await recipeRoute.POST(new Request('http://localhost:3000/api/recipes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: randomUUID(), constraints }),
      }));
      assert.equal(empty.status, 201, await empty.clone().text());
      assert.deepEqual(await empty.json(), { recipes: [] });
      const today = new Date().toISOString().slice(0, 10);
      for (const [name, quantity, unit] of [['Eggs', 1, 'item'], ['Potatoes', 1, 'bag']]) {
        const response = await pantryRoute.POST(new Request('http://localhost:3000/api/pantry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, quantity, unit, storageLocation: 'Fridge', addedOn: today, expiration: { kind: 'unknown' } }) }));
        assert.equal(response.status, 201, await response.clone().text());
      }
      const carton = (await state.client.rpc('pantry_list')).data.items.find(item => item.name === 'Eggs');
      assert.ok(carton);
      const contents = convertPackageQuantity({ packages: '1', amountPerPackage: '12', unit: 'item' });
      assert.equal(contents.kind, 'success');
      const initial = itemToPantryFormValues(carton);
      const patch = computePantryChanges(initial, { ...initial, quantity: contents.quantity, unit: contents.unit });
      assert.equal(patch.hasChanges, true);
      const edited = await pantryItemRoute.PATCH(new Request(`http://localhost:3000/api/pantry/${carton.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedVersion: carton.version, changes: patch.changes }),
      }), { params: Promise.resolve({ itemId: carton.id }) });
      assert.equal(edited.status, 200, await edited.clone().text());
      const savedEggs = (await edited.json()).item;
      assert.equal(savedEggs.quantity, 12);
      assert.equal(savedEggs.unit, 'item');
      assert.equal(savedEggs.version, carton.version + 1);
      const before = (await state.client.rpc('pantry_list')).data.items;
      assert.equal(before.find(item => item.id === carton.id).quantity, 12);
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
      const selected = generated.recipes.find((recipe) => recipe.draft.template === 'generated');
      assert.ok(selected);
      assert.equal(selected.rank.coverage, 1);
      assert.equal(selected.matches.filter((match) => match.missingAmount > 0).length, 0);
      const recipe = (await api.recipe(selected.id)).recipe;
      assert.equal(providerCalls, 1);
      assert.equal(recipe.title, 'Tortilla de patatas');
      assert.deepEqual(recipe.draft.nutrition, proposal.nutrition);
      assert.equal(recipe.draft.cuisine, 'Spanish');
      assert.deepEqual((await api.list()).recipes[0].draft.nutrition, proposal.nutrition);
      assert.equal(recipe.timeline.steps.length, 2);
      const { session: cooking } = await api.start(randomUUID(), recipe.id);
      assert.equal((await api.sessions()).sessions[0].id, cooking.id);
      assert.equal((await api.session(cooking.id)).session.status, 'cooking');
      const { review } = await api.review(cooking.id);
      const eggDeduction = review.lines.find(line => line.item.id === carton.id);
      assert.ok(eggDeduction);
      assert.equal(eggDeduction.item.quantity, 12);
      assert.equal(eggDeduction.suggestedAmount, 4);
      assert.deepEqual((await state.client.rpc('pantry_list')).data.items, before);
      const intent = { requestId: randomUUID(), reviewId: review.id, deductions: review.lines.map((line) => ({ itemId: line.item.id, amount: line.suggestedAmount })) };
      const completed = await api.confirm(cooking.id, intent);
      assert.equal(completed.session.status, 'completed');
      assert.equal(completed.entries.length, 2);
      assert.ok(completed.entries.every((entry) => entry.operation === 'recipe_deduction' && entry.quantityDelta < 0));
      const after = (await state.client.rpc('pantry_list')).data.items;
      assert.equal(after.find((item) => item.name === 'Eggs').quantity, 8);
      assert.equal(after.find((item) => item.name === 'Potatoes').quantity, 0.5);
      assert.equal((await api.confirm(cooking.id, intent)).replayed, true);
      assert.deepEqual((await state.client.rpc('pantry_list')).data.items, after);
      assert.equal((await api.session(cooking.id)).session.status, 'completed');
      assert.deepEqual((await api.session(cooking.id)).session.recipe.draft.nutrition, proposal.nutrition);
      assert.deepEqual((await api.session(cooking.id)).session.recipe.timeline, recipe.timeline);
      const chickpeas = after.find((item) => item.name === 'Eggs');
      const updated = await state.client.rpc('pantry_update', {
        p_item_id: chickpeas.id,
        p_request: { expectedVersion: chickpeas.version, changes: { quantity: 0 } },
      });
      assert.ok(updated.data.item, JSON.stringify(updated.data));
      assert.deepEqual((await api.list()).recipes, []);
      assert.deepEqual((await api.generate(requestId, constraints)).recipes, []);
      assert.equal(providerCalls, 1);
      const savedDetail = (await api.recipe(selected.id)).recipe;
      assert.deepEqual(savedDetail.draft.nutrition, proposal.nutrition);
      assert.equal(savedDetail.title, 'Tortilla de patatas');
      assert.ok(savedDetail.matches.some((match) => match.missingAmount > 0));
    } finally {
      globalThis.fetch = previousFetch;
      if (previousKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previousKey;
      if (previousModel === undefined) delete process.env.RECIPE_MODEL; else process.env.RECIPE_MODEL = previousModel;
      if (previousSource === undefined) delete process.env.RECIPE_SOURCE; else process.env.RECIPE_SOURCE = previousSource;
      if (previousOrigin === undefined) delete process.env.APP_ORIGIN; else process.env.APP_ORIGIN = previousOrigin;
    }
  });
});
