import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import './helpers/register-ts-paths.mjs';
import { withPostgres } from './helpers/postgres.mjs';
import { alice, bob, client, food, literal, scheduledRace, seedUsers, session } from './helpers/pantry-client.mjs';
const { completionResponseSchema, sessionResponseSchema } = await import('../src/contracts/cooking.ts');

const constraints = { servings: 1, maxMinutes: 30, diets: [], allergies: [], excludedFoods: [], equipment: ['bowl'] };
const document = () => ({ id: randomUUID(), schemaVersion: 1, title: 'Salad', description: '', constraints,
  draft: { template: 'chickpea_salad', servings: 1, ingredients: [{ foodId: 'cooked_chickpeas', amount: 1, unit: 'cup' }, { foodId: 'tomato', amount: 1, unit: 'item' }] },
  ingredients: [{ foodId: 'cooked_chickpeas', name: 'Chickpeas', amount: 1, unit: 'cup' }, { foodId: 'tomato', name: 'Tomato', amount: 1, unit: 'item' }],
  timeline: { steps: [{ id: 'mix', instruction: 'Mix.', startSeconds: 0, durationSeconds: 60, attention: 'active', equipment: ['bowl'], dependsOn: [] }], cleanup: [], totalSeconds: 60 }, createdAt: new Date().toISOString() });
const reviewFor = (id, items) => ({ id: randomUUID(), sessionId: id, lines: items.map(({ id, name, quantity, unit, version }) => ({ item: { id, name, quantity, unit, version }, suggestedAmount: 1 })), missing: [] });
const confirmFor = (review, amount = 1) => ({ requestId: randomUUID(), reviewId: review.id, deductions: review.lines.map(({ item }) => ({ itemId: item.id, amount })) });

await withPostgres(async ({ sql }) => {
  await seedUsers(sql);
  const a = client(sql); const b = client(sql, bob);
  const generation = (action, request, c = a) => c.rpc('recipe_generation', `'${action}',${literal(request)}`);
  const start = (request, c = a) => c.rpc('cooking_start', literal(request));
  const review = (id, value, c = a) => c.rpc('cooking_review', `'${id}',${literal(value)}`);
  const confirm = (id, value, c = a) => c.rpc('cooking_confirm', `'${id}',${literal(value)}`);
  const saved = async (id) => (await a.rpc('pantry_list')).items.find((item) => item.id === id);
  const saveRecipe = async () => {
    const requestId = randomUUID(); const recipe = document();
    const claim = await generation('claim', { requestId, constraints });
    assert.equal(claim.status, 'claimed', JSON.stringify(claim));
    const finished = await generation('finish', { requestId, claimToken: claim.claimToken, documents: [recipe] });
    assert.deepEqual(finished.documents, [recipe], JSON.stringify(finished));
    return recipe;
  };
  const setup = async (count = 2) => {
    const recipe = await saveRecipe();
    const items = await Promise.all(Array.from({ length: count }, () => a.create(food())));
    const request = { requestId: randomUUID(), recipeId: recipe.id };
    const started = sessionResponseSchema.parse(await start(request));
    const draft = reviewFor(started.session.id, items);
    assert.deepEqual((await review(started.session.id, draft)).review, draft);
    return { id: started.session.id, draft, items, recipe, request };
  };

  await test('generation claims prevent duplicate work, replay persisted documents and sanitize failures', async () => {
    const request = { requestId: randomUUID(), constraints };
    const claim = await generation('claim', request);
    assert.equal(claim.status, 'claimed');
    assert.equal((await generation('claim', request)).error.code, 'conflict');
    assert.equal((await generation('claim', { ...request, constraints: { ...constraints, servings: 2 } })).error.code, 'validation');
    assert.equal((await generation('finish', { requestId: request.requestId, claimToken: randomUUID(), documents: [] })).error.code, 'conflict');
    const recipe = document();
    assert.deepEqual(await generation('finish', { requestId: request.requestId, claimToken: claim.claimToken, documents: [recipe] }), { documents: [recipe] });
    assert.deepEqual(await generation('claim', request), { status: 'ready', documents: [recipe] });
    const failed = { requestId: randomUUID(), constraints };
    const failedClaim = await generation('claim', failed);
    assert.deepEqual(await generation('fail', { requestId: failed.requestId, claimToken: failedClaim.claimToken }), { failed: true });
    assert.equal((await generation('claim', failed)).error.code, 'conflict');
  });

  await test('start and review never change stock, starts replay and ownership applies to every operation', async () => {
    const { id, items, recipe, request, draft } = await setup();
    assert.equal((await start(request)).replayed, true);
    assert.equal((await start({ ...request, recipeId: randomUUID() })).error.code, 'validation');
    for (const item of items) assert.deepEqual(await saved(item.id), item);
    assert.equal((await b.rpc('recipe_read', `'${recipe.id}',20`)).error.code, 'not_found');
    assert.equal((await b.rpc('cooking_read', `'${id}',20`)).error.code, 'not_found');
    assert.equal((await start({ requestId: randomUUID(), recipeId: recipe.id }, b)).error.code, 'not_found');
    assert.equal((await review(id, draft, b)).error.code, 'not_found');
    assert.equal((await confirm(id, confirmFor(draft), b)).error.code, 'not_found');
    assert.deepEqual((await b.rpc('recipe_read')).documents, []);
    assert.deepEqual((await b.rpc('cooking_read')).sessions, []);
    await assert.rejects(sql(session(alice, 'select * from private.cooking_sessions')), /permission denied/);
    await assert.rejects(sql(session(alice, `select private.cooking_read_command('${id}',20)`)), /permission denied/);
    await assert.rejects(sql(session(alice, `select public.cooking_read('${id}',20)`, 'anon')), /permission denied/);
    assert.equal(await sql("select count(*) from pg_roles where rolname in ('pantry_writer','pantry_executor') and (rolbypassrls or rolsuper or rolcanlogin)"), '0');
  });

  await test('review persistence rejects forged stock, other owners and duplicate rows', async () => {
    const { id, items } = await setup(1);
    for (const change of [{ quantity: 20 }, { version: 2 }, { unit: 'g' }, { name: 'Forged' }]) {
      const forged = reviewFor(id, [{ ...items[0], ...change }]);
      assert.equal((await review(id, forged)).error.code, 'conflict');
    }
    assert.equal((await review(id, reviewFor(id, [await b.create()]))).error.code, 'conflict');
    assert.equal((await review(id, reviewFor(id, [items[0], items[0]]))).error.code, 'validation');
    const excessive = reviewFor(id, items); excessive.lines[0].suggestedAmount = 3;
    assert.equal((await review(id, excessive)).error.code, 'conflict');
  });

  await test('completion validates every line before writes and rejects stale versions, outside rows and precision', async () => {
    const { id, items, draft } = await setup();
    const valid = confirmFor(draft);
    for (const amount of [-1, 0.0001, 3, '1', null]) {
      assert.equal((await confirm(id, { ...valid, deductions: [{ itemId: items[0].id, amount }] })).error.code, 'validation');
    }
    const outside = await a.create();
    assert.equal((await confirm(id, { ...valid, deductions: [{ itemId: outside.id, amount: 1 }] })).error.code, 'validation');
    const other = await setup(1);
    assert.equal((await confirm(id, { ...valid, reviewId: other.draft.id })).error.code, 'not_found');
    await a.update(items[1], { notes: 'Changed after review' });
    assert.equal((await confirm(id, valid)).error.code, 'conflict');
    assert.deepEqual(await saved(items[0].id), items[0]);
    assert.equal((await a.rpc('cooking_read', `'${id}',20`)).session.status, 'cooking');
    const fresh = reviewFor(id, await Promise.all(items.map((item) => saved(item.id))));
    await review(id, fresh);
    assert.equal(completionResponseSchema.parse(await confirm(id, confirmFor(fresh))).session.status, 'completed');
  });

  await test('receipts survive edits and deletion, changed retry payloads reject, and a second key cannot deduct again', async () => {
    const { id, draft, items } = await setup(); const request = confirmFor(draft);
    const completed = completionResponseSchema.parse(await confirm(id, request));
    assert.equal(completed.items.length, 2); assert.equal(completed.entries.length, 2);
    assert.ok(completed.entries.every((entry) => entry.operation === 'recipe_deduction' && entry.quantityDelta === -1));
    for (const item of items) assert.equal((await saved(item.id)).version, 2);
    await a.update(await saved(items[0].id), { quantity: 5 });
    await a.remove(await saved(items[1].id));
    assert.deepEqual(await confirm(id, { ...request, deductions: [...request.deductions].reverse() }), { ...completed, replayed: true });
    assert.equal((await confirm(id, { ...request, deductions: [] })).error.code, 'validation');
    assert.equal((await confirm(id, { ...request, requestId: randomUUID() })).error.code, 'conflict');
    assert.equal((await review(id, reviewFor(id, []))).error.code, 'conflict');
    const other = await setup(1);
    assert.equal((await confirm(other.id, { ...confirmFor(other.draft), requestId: request.requestId })).error.code, 'validation');
    assert.deepEqual(await saved(other.items[0].id), other.items[0]);
  });

  await test('late session update failure rolls back all stock and history writes', async () => {
    const { id, draft, items } = await setup(); const request = confirmFor(draft);
    const history = await a.rpc('inventory_history', '100');
    await sql(`create function public.fail_cooking() returns trigger language plpgsql as $$ begin raise exception 'private injected diagnostic'; end $$;
      create trigger fail_cooking before update on private.cooking_sessions for each row execute function public.fail_cooking()`);
    try { assert.deepEqual(await confirm(id, request), { error: { code: 'server', message: 'Completion unavailable' } }); }
    finally { await sql('drop trigger fail_cooking on private.cooking_sessions; drop function public.fail_cooking()'); }
    for (const item of items) assert.deepEqual(await saved(item.id), item);
    assert.deepEqual(await a.rpc('inventory_history', '100'), history);
    assert.equal((await a.rpc('cooking_read', `'${id}',20`)).session.status, 'cooking');
    assert.equal((await confirm(id, request)).session.status, 'completed');
  });

  await test('two concurrent confirmations serialize on the session for equal and different keys', async () => {
    for (const sameKey of [true, false]) {
      const { id, draft, items } = await setup(1); const request = confirmFor(draft);
      const second = { ...request, requestId: sameKey ? request.requestId : randomUUID() };
      const [first, next] = await scheduledRace(sql, `select public.cooking_confirm('${id}',${literal(request)})`, `select public.cooking_confirm('${id}',${literal(second)})`, `cooking_${sameKey}`);
      assert.equal(first.session.status, 'completed');
      if (sameKey) assert.deepEqual(next, { ...first, replayed: true });
      else assert.equal(next.error.code, 'conflict');
      assert.equal((await saved(items[0].id)).quantity, 1);
      assert.equal((await saved(items[0].id)).version, 2);
    }
  });

  await test('concurrent generation claims authorize only one provider attempt', async () => {
    const request = { requestId: randomUUID(), constraints };
    const statement = `select public.recipe_generation('claim',${literal(request)})`;
    const [first, second] = await scheduledRace(sql, statement, statement, 'generation_claim');
    assert.equal(first.status, 'claimed');
    assert.equal(second.error.code, 'conflict');
  });

  await test('completion independently checks current quantity, unit, status and missing rows', async () => {
    for (const change of ['quantity=1', "unit='g'", "quantity=0,status='consumed'", 'delete']) {
      const { id, draft, items } = await setup(1);
      if (change === 'delete') await a.remove(items[0]);
      else await sql(`update public.pantry_items set ${change} where item_id='${items[0].id}'`);
      assert.equal((await confirm(id, confirmFor(draft))).error.code, 'conflict');
      assert.equal((await a.rpc('cooking_read', `'${id}',20`)).session.status, 'cooking');
    }
  });

  await test('empty deductions complete without stock changes and account deletion cascades private data', async () => {
    const { id, draft, items } = await setup(1);
    const response = completionResponseSchema.parse(await confirm(id, { ...confirmFor(draft), deductions: [] }));
    assert.deepEqual(response.items, []); assert.deepEqual(response.entries, []);
    assert.deepEqual(await saved(items[0].id), items[0]);
    await sql(`delete from auth.users where id='${alice}'`);
    for (const table of ['recipe_generations', 'recipe_documents', 'cooking_sessions', 'cooking_reviews']) {
      assert.equal(await sql(`select count(*) from private.${table} where user_id='${alice}'`), '0');
    }
  });
});
