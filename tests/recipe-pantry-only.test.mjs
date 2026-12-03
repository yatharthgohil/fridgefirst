import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import './helpers/register-ts-paths.mjs';
const { catalogDrafts } = await import('../src/server/modules/recipes/catalog.ts');

const constraints = {
  servings: 2, maxMinutes: 40, diets: [], allergies: [], excludedFoods: [],
  equipment: ['knife', 'board', 'bowl', 'pot', 'pan', 'stovetop', 'fridge', 'microwave'],
};
const asOfDate = '2026-12-03';
const stock = (name, quantity, unit = 'g', changes = {}) => ({
  id: randomUUID(), name, quantity, unit, status: 'active', version: 1,
  storageLocation: 'Fridge', addedOn: '2026-12-01', notes: null,
  createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  expiration: { kind: 'unknown', date: null, reason: 'no_match' },
  urgency: { kind: 'unknown', daysRemaining: null, label: 'Unknown' },
  ...changes,
});
const generate = (pantry, overrides = {}) => catalogDrafts({
  constraints: { ...constraints, ...overrides }, pantry, asOfDate,
});

test('an empty pantry cannot produce a recipe with invented ingredients', () => {
  assert.deepEqual(generate([]), []);
});

test('vegetables without an available recipe base cannot invent that base', () => {
  assert.deepEqual(generate([stock('Spinach', 400)]), []);
});

test('a base without any available vegetables cannot invent tomatoes', () => {
  assert.deepEqual(generate([stock('Cooked chickpeas', 600)]), []);
});

test('insufficient, expired, or inactive stock cannot satisfy a recipe', () => {
  for (const base of [
    stock('Cooked chickpeas', 299.999),
    stock('Cooked chickpeas', 600, 'g', { expiration: { kind: 'override', date: '2026-12-02' } }),
    stock('Cooked chickpeas', 600, 'g', { status: 'discarded' }),
    stock('Cooked chickpeas', 0),
  ]) assert.deepEqual(generate([base, stock('Spinach', 400)]), []);
});

test('a stocked pantry yields only meals whose full quantities are available', () => {
  const drafts = generate([stock('Cooked chickpeas', 300), stock('Baby spinach', 200)]);
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].template, 'chickpea_salad');
  assert.deepEqual(new Set(drafts[0].ingredients.map((row) => row.foodId)), new Set(['cooked_chickpeas', 'spinach']));
});

test('excluded vegetables do not hide an available alternative', () => {
  const drafts = generate([
    stock('Cooked chickpeas', 300), stock('Tomato', 400), stock('Cucumber', 200),
  ], { excludedFoods: ['tomato'] });
  assert.equal(drafts.length, 1);
  assert.ok(drafts[0].ingredients.some((row) => row.foodId === 'cucumber'));
  assert.ok(drafts[0].ingredients.every((row) => row.foodId !== 'tomato'));
});
