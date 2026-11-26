import assert from 'node:assert/strict';
import test from 'node:test';
import './helpers/register-ts-paths.mjs';
const { catalogDrafts } = await import('../src/server/modules/recipes/catalog.ts');
const { buildRecipe } = await import('../src/server/modules/recipes/policy.ts');
const constraints = { servings: 2, maxMinutes: 30, diets: [], allergies: [], excludedFoods: [], equipment: ['knife', 'board', 'bowl', 'fridge', 'pot', 'stovetop', 'pan', 'microwave'] };

test('built-in recipes produce real validated plans without an external provider', () => {
  const drafts = catalogDrafts({ constraints, pantry: [] });
  assert.equal(drafts.length, 3);
  for (const draft of drafts) {
    const recipe = buildRecipe({ draft, constraints, id: '00000000-0000-4000-8000-000000000001', createdAt: '2026-11-25T00:00:00Z' });
    assert.equal(recipe.constraints.servings, 2);
    assert.ok(recipe.timeline.totalSeconds <= 1800);
    assert.ok(recipe.ingredients.every((ingredient) => ingredient.amount > 0));
  }
});

test('built-in catalog enforces time equipment allergies and exclusions', () => {
  assert.equal(catalogDrafts({ constraints: { ...constraints, equipment: ['bowl'] }, pantry: [] }).length, 0);
  assert.equal(catalogDrafts({ constraints: { ...constraints, maxMinutes: 5 }, pantry: [] }).length, 0);
  for (const allergy of ['wheat', 'egg']) {
    assert.ok(catalogDrafts({ constraints: { ...constraints, allergies: [allergy] }, pantry: [] }).every((draft) => draft.template !== 'pasta_vegetables'));
  }
  assert.equal(catalogDrafts({ constraints: { ...constraints, excludedFoods: ['tomato'] }, pantry: [] }).length, 0);
  assert.throws(() => catalogDrafts({ constraints: { ...constraints, excludedFoods: ['unknown sauce'] }, pantry: [] }));
});

test('catalog adapts vegetables to confirmed pantry food names', () => {
  const pantry = [{ name: 'Baby spinach', status: 'active', quantity: 100 }];
  const drafts = catalogDrafts({ constraints, pantry });
  assert.ok(drafts.every((draft) => draft.ingredients.some((ingredient) => ingredient.foodId === 'spinach')));
  assert.ok(drafts.every((draft) => !draft.ingredients.some((ingredient) => ingredient.foodId === 'tomato')));
});
