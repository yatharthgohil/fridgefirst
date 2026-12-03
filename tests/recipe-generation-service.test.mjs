import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import './helpers/register-ts-paths.mjs';

const state = {};
globalThis.recipeGenerationTest = state;
const moduleText = (source) => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'server-only') return moduleText('export {};');
  if (specifier === '@/lib/supabase/server') return moduleText('export async function createClient(){return globalThis.recipeGenerationTest.client}');
  if (specifier === '@/server/modules/pantry/service') return moduleText('export async function listPantry(){return globalThis.recipeGenerationTest.inventory}');
  if (specifier === './provider' && context.parentURL?.endsWith('/recipes/service.ts')) return moduleText('export async function generateDrafts(input){globalThis.recipeGenerationTest.providerInput=input;return globalThis.recipeGenerationTest.drafts}');
  return next(specifier, context);
} });
const { generateRecipes, listRecipes } = await import('../src/server/modules/recipes/service.ts');
const { buildRecipe } = await import('../src/server/modules/recipes/policy.ts');
const constraints = { servings: 2, maxMinutes: 40, diets: [], allergies: [], excludedFoods: [], equipment: ['knife', 'board', 'bowl', 'pot', 'pan', 'stovetop', 'fridge', 'microwave'] };
const draft = {
  template: 'chickpea_salad', servings: 2,
  ingredients: [{ foodId: 'cooked_chickpeas', amount: 300, unit: 'g' }, { foodId: 'spinach', amount: 200, unit: 'g' }],
};
const document = buildRecipe({ draft, constraints, id: randomUUID(), createdAt: '2026-12-03T00:00:00Z' });
function setup() {
  state.inventory = { asOfDate: '2026-12-03', items: [
    { name: 'Cooked chickpeas', quantity: 300 }, { name: 'Spinach', quantity: 200 },
  ].map((row) => ({
    ...row, id: randomUUID(), unit: 'g', status: 'active', version: 1, notes: null,
    addedOn: '2026-12-01', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
    storageLocation: 'Fridge', expiration: { kind: 'unknown', date: null, reason: 'no_match' },
    urgency: { kind: 'unknown', daysRemaining: null, label: 'Unknown' },
  })) };
  state.drafts = [draft];
  state.documents = [];
  state.claim = { status: 'claimed', claimToken: randomUUID() };
  state.client = { rpc: async (name, args) => {
    if (name === 'recipe_read') return { data: { documents: state.documents }, error: null };
    assert.equal(name, 'recipe_generation');
    if (args.p_action === 'claim') return { data: state.claim, error: null };
    assert.equal(args.p_action, 'finish');
    state.documents = args.p_request.documents;
    return { data: { documents: state.documents }, error: null };
  } };
}

test('generation persists only fully covered drafts even when a provider returns shortages', async () => {
  setup();
  state.drafts.push({ ...draft, ingredients: [draft.ingredients[0], { foodId: 'tomato', amount: 200, unit: 'g' }] });
  const result = await generateRecipes({ requestId: randomUUID(), constraints });
  assert.equal(state.documents.length, 1);
  assert.equal(result.recipes.length, 1);
  assert.ok(result.recipes[0].matches.every((match) => match.missingAmount === 0));
  assert.equal(state.providerInput.asOfDate, state.inventory.asOfDate);
});

test('generation saves an empty result when no provider draft is covered', async () => {
  setup();
  state.inventory.items = [];
  const result = await generateRecipes({ requestId: randomUUID(), constraints });
  assert.deepEqual(result.recipes, []);
  assert.deepEqual(state.documents, []);
});

test('saved suggestions and generation replay are rechecked against current pantry stock', async () => {
  setup();
  state.documents = [document];
  state.claim = { status: 'ready', documents: state.documents };
  assert.equal((await listRecipes(20)).recipes.length, 1);
  state.inventory.items[0].quantity = 299.999;
  assert.deepEqual((await listRecipes(20)).recipes, []);
  assert.deepEqual((await generateRecipes({ requestId: randomUUID(), constraints })).recipes, []);
});
