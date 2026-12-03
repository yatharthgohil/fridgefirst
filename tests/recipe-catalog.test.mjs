import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import './helpers/register-ts-paths.mjs';
const { catalogDrafts } = await import('../src/server/modules/recipes/catalog.ts');
const { buildRecipe, availableRecipes } = await import('../src/server/modules/recipes/policy.ts');
const constraints = { servings: 2, maxMinutes: 30, diets: [], allergies: [], excludedFoods: [], equipment: ['knife', 'board', 'bowl', 'fridge', 'pot', 'stovetop', 'pan', 'microwave'] };
const asOfDate = '2026-12-03';
const stock = (name, quantity, unit = 'g', changes = {}) => ({
  id: randomUUID(), name, quantity, unit, status: 'active', version: 1,
  storageLocation: 'Fridge', addedOn: '2026-12-01', notes: null,
  createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  expiration: { kind: 'unknown', date: null, reason: 'no_match' },
  urgency: { kind: 'unknown', daysRemaining: null, label: 'Unknown' }, ...changes,
});
const pantry = [stock('Cooked chickpeas', 300), stock('Cooked rice', 300), stock('Dry pasta', 150), stock('Baby spinach', 200)];
const generate = (items = pantry, changes = {}) => catalogDrafts({ constraints: { ...constraints, ...changes }, pantry: items, asOfDate });

test('built-in recipes produce fully covered validated plans from actual pantry food', () => {
  const drafts = generate();
  assert.equal(drafts.length, 3);
  const documents = drafts.map((draft) => buildRecipe({ draft, constraints, id: randomUUID(), createdAt: '2026-11-25T00:00:00Z' }));
  assert.equal(availableRecipes({ documents, pantry, asOfDate }).length, 3);
  assert.ok(documents.every((recipe) => recipe.timeline.totalSeconds <= 1800));
  assert.ok(drafts.every((draft) => draft.ingredients.some((ingredient) => ingredient.foodId === 'spinach')));
  assert.ok(drafts.every((draft) => !draft.ingredients.some((ingredient) => ingredient.foodId === 'tomato')));
});

test('built-in catalog enforces time equipment allergies and exclusions', () => {
  assert.deepEqual(generate(pantry, { equipment: ['bowl'] }), []);
  assert.deepEqual(generate(pantry, { maxMinutes: 5 }), []);
  for (const allergy of ['wheat', 'egg']) {
    const drafts = generate(pantry, { allergies: [allergy] });
    assert.equal(drafts.length, 2);
    assert.ok(drafts.every((draft) => draft.template !== 'pasta_vegetables'));
  }
  assert.deepEqual(generate(pantry, { excludedFoods: ['spinach'] }), []);
  assert.doesNotThrow(() => generate(pantry, { excludedFoods: ['unknown sauce'] }));
});

test('native units use authored serving quantities without package conversions', () => {
  for (const items of [
    [stock('Cooked chickpeas', 1.5, 'cup'), stock('Tomato', 2, 'item')],
    [stock('cooked_chickpeas', 0.3, 'kg'), stock('spinach', 0.2, 'kg')],
  ]) {
    const drafts = generate(items);
    assert.equal(drafts.length, 1);
    assert.ok(drafts[0].ingredients.every((row) => items.some((item) => item.unit === row.unit)));
  }
  assert.deepEqual(generate([stock('Cooked chickpeas', 2, 'can'), stock('Spinach', 200)]), []);
  assert.deepEqual(generate([stock('Cooked chickpeas', 299.999), stock('Cooked chickpeas', 1, 'kg'), stock('Spinach', 200)]).map((draft) => draft.ingredients[0].unit), ['kg']);
  assert.deepEqual(generate([stock('Cooked chickpeas', 299.999), stock('Cooked chickpeas', 0.001, 'kg'), stock('Spinach', 200)]), []);
});

test('exact IDs aliases and same-unit batches aggregate while compound names cannot match', () => {
  const items = [stock('cooked_chickpeas', 150), stock('Cooked garbanzo beans', 150), stock('Baby spinach', 200)];
  assert.equal(generate(items).length, 1);
  assert.deepEqual(generate([stock('Brand cooked chickpeas soup', 300), items[2]]), []);
});

test('same-day stock is eligible but expired vegetables and tiny portions are not', () => {
  const dated = (date) => stock('Spinach', 200, 'g', { expiration: { kind: 'override', date } });
  assert.equal(generate([pantry[0], dated(asOfDate)]).length, 1);
  assert.deepEqual(generate([pantry[0], dated('2026-12-02')]), []);
  assert.deepEqual(generate([pantry[0], stock('Spinach', 199.999)]), []);
  assert.equal(generate([pantry[0], stock('Spinach', 1), stock('Cucumber', 200)]).length, 1);
  assert.deepEqual(generate(pantry, { servings: 6 }), []);
});
