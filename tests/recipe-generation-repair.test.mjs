import assert from 'node:assert/strict';
import test from 'node:test';
import './helpers/register-ts-paths.mjs';
import { constraints, pantry, proposal } from './helpers/generated-recipe.mjs';
const { createRecipeGenerator } = await import('../src/server/modules/recipes/provider-client.ts');
const input = { constraints: { ...constraints, maxMinutes: 30 }, pantry, asOfDate: '2026-12-03' };
const response = (drafts) => Response.json({ status: 'completed', output: [{ type: 'message', status: 'completed', content: [{ type: 'output_text', text: JSON.stringify({ drafts }) }] }] });
function generator(results) {
  const requests = [];
  const generate = createRecipeGenerator({ apiKey: 'test-key', model: 'test-model', fetchImpl: async (_url, init) => {
    requests.push(JSON.parse(init.body));
    const result = results[Math.min(requests.length - 1, results.length - 1)];
    return result instanceof Response ? result : response(result);
  } });
  return { requests, generate };
}
const tooSlow = { ...proposal, tasks: proposal.tasks.map(task => ({ ...task, durationSeconds: 1200 })) };
const wrongUnit = { ...proposal, ingredients: proposal.ingredients.map((row, index) => index ? { ...row, unit: 'g' } : row) };

test('a valid candidate survives invalid candidates without a correction request', async () => {
  const { generate, requests } = generator([[wrongUnit, tooSlow, proposal]]);
  const drafts = await generate(input);
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].title, proposal.title);
  assert.equal(requests.length, 1);
});

test('all invalid candidates receive one correction with explicit time and native-unit feedback', async () => {
  const { generate, requests } = generator([[tooSlow, wrongUnit], [proposal]]);
  assert.equal((await generate(input)).length, 1);
  assert.equal(requests.length, 2);
  const correction = JSON.stringify(requests[1].input);
  assert.match(correction, /1800/);
  assert.match(correction, /durationSeconds/);
  assert.match(correction, /unit/);
  assert.match(correction, /previousOutput/);
  assert.match(requests[0].instructions, /fractions/);
  assert.match(requests[0].instructions, /1800/);
});

test('correction identifies exact unused and undeclared ingredient references', async () => {
  const broken = { ...proposal, tasks: proposal.tasks.map(task => ({ ...task, ingredientRefs: ['p1', 'p9'] })) };
  const { generate, requests } = generator([[broken], [proposal]]);
  assert.equal((await generate(input)).length, 1);
  const { correction } = JSON.parse(requests[1].input[0].content[0].text);
  assert.match(correction.feedback[0], /unused ingredients: p2/);
  assert.match(correction.feedback[0], /undeclared references: p9/);
  assert.equal(requests.length, 2);
});

test('schema binds each opaque pantry ref to its stored unit and available amount', async () => {
  const native = pantry.map((row, index) => index ? { ...row, name: 'Soy sauce', unit: 'item', quantity: 0.5 } : { ...row, name: 'Garlic', unit: 'kg', quantity: 0.02 });
  const { generate, requests } = generator([[]]);
  assert.deepEqual(await generate({ ...input, pantry: native }), []);
  const schema = requests[0].text.format.schema;
  function expand(value) { return value.$ref ? expand(schema.$defs[value.$ref.split('/').at(-1)]) : value; }
  const draftSchema = expand(schema.properties.drafts.items);
  const ingredient = expand(draftSchema.properties.ingredients.items);
  const branches = ingredient.anyOf.map(expand);
  assert.equal(branches.length, 2);
  assert.deepEqual(branches.map(row => ({ ref: row.properties.itemRef.const, unit: row.properties.unit.const, max: row.properties.amount.maximum })), [
    { ref: 'p1', unit: 'kg', max: 0.02 }, { ref: 'p2', unit: 'item', max: 0.5 },
  ]);
  assert.ok(!JSON.stringify(requests[0]).includes(native[0].id));
  assert.equal(requests.length, 1);
});

test('unrepaired invalid results fail safely after two calls', async () => {
  const { generate, requests } = generator([[tooSlow]]);
  await assert.rejects(generate(input), /could not be validated/);
  assert.equal(requests.length, 2);
});

test('transport errors are not correction attempts', async () => {
  const { generate, requests } = generator([new Response('private provider detail', { status: 503 })]);
  await assert.rejects(generate(input), /temporarily unavailable/);
  assert.equal(requests.length, 1);
});

test('a meal with garlic kilograms, sauce items and rice package fractions is corrected without clamping', async () => {
  const rows = [
    ['Eggs', 6, 'item'], ['Garlic', 0.02, 'kg'], ['Soy sauce', 1, 'item'], ['Rice package', 2, 'item'],
  ].map(([name, quantity, unit], index) => ({ ...pantry[0], id: `00000000-0000-4000-8000-${String(index + 31).padStart(12, '0')}`, name, quantity, unit }));
  const meal = { ...proposal, title: 'Garlic egg fried rice', ingredients: rows.map((row, index) => ({
    ...proposal.ingredients[index ? 1 : 0], itemRef: `p${index + 1}`, unit: row.unit, amount: [4, 0.005, 0.02, 0.25][index],
  })), tasks: [{ ...proposal.tasks[0], instruction: 'Cook the rice in water, then stir fry with garlic, sauce and eggs until the eggs are fully set.', durationSeconds: 1500, ingredientRefs: ['p1', 'p2', 'p3', 'p4'] }] };
  const broken = { ...meal, ingredients: meal.ingredients.map((row, index) => ({ ...row, amount: index === 0 ? 8 : row.amount, unit: index === 1 ? 'g' : index === 2 ? 'tbsp' : row.unit })) };
  const { generate, requests } = generator([[broken], [meal]]);
  const [result] = await generate({ ...input, pantry: rows });
  assert.deepEqual(result.ingredients.map(({ unit, amount }) => ({ unit, amount })), meal.ingredients.map(({ unit, amount }) => ({ unit, amount })));
  assert.equal(requests.length, 2);
});

test('malformed completed model output gets one schema correction', async () => {
  const malformed = Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{' }] }] });
  const { generate, requests } = generator([malformed, [proposal]]);
  assert.equal((await generate(input)).length, 1);
  assert.equal(requests.length, 2);
});

test('the original deadline also bounds a stalled correction', async () => {
  let calls = 0;
  let signal;
  const generate = createRecipeGenerator({ apiKey: 'test-key', model: 'test-model', timeoutMs: 25, fetchImpl: async (_url, init) => {
    signal = init.signal;
    calls++;
    if (calls === 1) return response([tooSlow]);
    return new Promise(() => {});
  } });
  await assert.rejects(generate(input), /timed out/);
  assert.equal(calls, 2);
  assert.equal(signal.aborted, true);
});
