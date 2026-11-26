import assert from 'node:assert/strict';
import test from 'node:test';
import './helpers/register-ts-paths.mjs';
const { createHttpCookingApi, CookingApiError } = await import('../src/features/recipes/cooking-api.ts');
const { buildCookingConfirmation, reviewAmounts } = await import('../src/features/recipes/cooking-review.ts');
const sessionId = '00000000-0000-4000-8000-000000000001';
const reviewId = '00000000-0000-4000-8000-000000000002';
const itemId = '00000000-0000-4000-8000-000000000003';
const requestId = '00000000-0000-4000-8000-000000000004';
const review = { id: reviewId, sessionId, lines: [{ item: { id: itemId, name: 'Spinach', quantity: 75, unit: 'g', version: 2 }, suggestedAmount: 50 }], missing: [] };

test('deduction review uses actual amounts without inventing units or stock versions', () => {
  assert.deepEqual(reviewAmounts(review), { [itemId]: '50' });
  const intent = buildCookingConfirmation({ review, amounts: { [itemId]: '25.125' }, requestId, confirmNoStock: false });
  assert.deepEqual(intent, { requestId, reviewId, deductions: [{ itemId, amount: 25.125 }] });
  for (const amount of ['', '-1', '76', '1.0001', 'NaN', '1e2']) {
    assert.throws(() => buildCookingConfirmation({ review, amounts: { [itemId]: amount }, requestId, confirmNoStock: false }));
  }
});

test('empty or zero deductions require explicit no-stock confirmation', () => {
  assert.throws(() => buildCookingConfirmation({ review, amounts: { [itemId]: '0' }, requestId, confirmNoStock: false }), /no pantry ingredients/);
  const result = buildCookingConfirmation({ review, amounts: { [itemId]: '0' }, requestId, confirmNoStock: true });
  assert.equal(result.deductions[0].amount, 0);
  assert.throws(() => buildCookingConfirmation({ review: { ...review, lines: [] }, amounts: {}, requestId, confirmNoStock: false }));
});

test('HTTP client loads real saved recipes and rejects malformed success payloads', async () => {
  let call;
  const api = createHttpCookingApi({ fetchImpl: async (...args) => { call = args; return Response.json({ recipes: [] }); } });
  assert.deepEqual(await api.list(), { recipes: [] });
  assert.equal(call[0], '/api/recipes?limit=20');
  assert.equal(call[1].credentials, 'same-origin');
  assert.equal(call[1].cache, 'no-store');
  const bad = createHttpCookingApi({ fetchImpl: async () => Response.json({ recipes: [{ title: 'Fake recipe' }] }) });
  await assert.rejects(bad.list(), (error) => error instanceof CookingApiError && error.code === 'response');
});

test('network retries preserve the reviewed confirmation intent byte for byte', async () => {
  const bodies = [];
  const api = createHttpCookingApi({ fetchImpl: async (_path, options) => { bodies.push(options.body); throw new Error('offline'); } });
  const intent = buildCookingConfirmation({ review, amounts: reviewAmounts(review), requestId, confirmNoStock: false });
  await assert.rejects(api.confirm(sessionId, intent), (error) => error.code === 'network');
  await assert.rejects(api.confirm(sessionId, intent), (error) => error.code === 'network');
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0], bodies[1]);
  assert.deepEqual(JSON.parse(bodies[0]), intent);
});

test('conflicts and expired sessions remain explicit and never become fixture success', async () => {
  for (const [status, code, message] of [[409, 'conflict', 'Pantry changed.'], [401, 'unauthorized', 'Sign in to continue.']]) {
    const api = createHttpCookingApi({ fetchImpl: async () => Response.json({ error: { code, message } }, { status }) });
    await assert.rejects(api.review(sessionId), (error) => error instanceof CookingApiError && error.code === code && error.status === status && error.message === message);
  }
});

test('invalid IDs and duplicate deduction rows fail before network access', async () => {
  let calls = 0;
  const api = createHttpCookingApi({ fetchImpl: async () => { calls++; return Response.json({}); } });
  assert.throws(() => api.session('not-an-id'));
  assert.throws(() => api.confirm(sessionId, { requestId, reviewId, deductions: [{ itemId, amount: 1 }, { itemId, amount: 1 }] }));
  assert.equal(calls, 0);
});
