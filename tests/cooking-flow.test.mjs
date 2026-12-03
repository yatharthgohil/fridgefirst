import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { randomUUID } from 'node:crypto';
import './helpers/register-ts-paths.mjs';
const contracts = await import('../src/contracts/cooking.ts');
const reviewCore = await import('../src/features/recipes/cooking-review.ts');
const client = await import('../src/features/recipes/cooking-api.ts');
const { buildRecipe, projectRecipe } = await import('../src/server/modules/recipes/policy.ts');
const constraints = { servings: 2, maxMinutes: 30, diets: [], allergies: [], excludedFoods: [], equipment: ['knife', 'board', 'bowl', 'fridge'] };
const document = buildRecipe({ id: randomUUID(), createdAt: '2026-11-25T00:00:00Z', constraints, draft: { template: 'chickpea_salad', servings: 2, ingredients: [{ foodId: 'cooked_chickpeas', amount: 300, unit: 'g' }, { foodId: 'tomato', amount: 200, unit: 'g' }] } });
const recipe = projectRecipe({ document, pantry: [], asOfDate: '2026-11-25' });
const session = { id: randomUUID(), recipe: document, startedAt: '2026-11-25T00:00:00Z', status: 'cooking' };
const itemId = randomUUID();
const review = { id: randomUUID(), sessionId: session.id, lines: [{ item: { id: itemId, name: 'Tomato', quantity: 300, unit: 'g', version: 1 }, suggestedAmount: 200 }], missing: [] };

function harness({ failFirstConfirmation = false, conflict = false, sourceRecipe = recipe } = {}) {
  const sourceSession = {...session, recipe: sourceRecipe};
  const values = [], effects = [];
  let cursor = 0, jobs = [];
  const calls = { confirmations: [], starts: 0, reviews: 0, refreshed: 0 };
  const react = {
    useState(initial) { const n = cursor++; if (!(n in values)) values[n] = typeof initial === 'function' ? initial() : initial; return [values[n], (next) => { values[n] = typeof next === 'function' ? next(values[n]) : next; }]; },
    useRef(initial) { const n = cursor++; if (!(n in values)) values[n] = { current: initial }; return values[n]; },
    useEffect(fn, deps) { const n = cursor++; if (!effects[n] || deps.some((dep, i) => dep !== effects[n][i])) jobs.push(fn); effects[n] = deps; },
  };
  const api = {
    list: async () => ({ recipes: [sourceRecipe] }), sessions: async () => ({ sessions: [] }),
    recipe: async () => ({ recipe: sourceRecipe }), generate: async () => ({ recipes: [sourceRecipe] }),
    start: async () => { calls.starts++; return { session: sourceSession, replayed: false }; },
    review: async () => { calls.reviews++; return { review: { ...review, id: calls.reviews === 1 ? review.id : '00000000-0000-4000-8000-000000000099' } }; },
    confirm: async (_id, intent) => {
      calls.confirmations.push(intent);
      if (conflict && calls.confirmations.length === 1) throw new client.CookingApiError('Stale stock', 'conflict', 409);
      if (failFirstConfirmation && calls.confirmations.length === 1) throw new client.CookingApiError('Network interrupted', 'network', 0);
      return { session: { ...session, status: 'completed', completedAt: '2026-11-25T01:00:00Z' }, items: [], entries: [], replayed: false };
    },
  };
  const require = (path) => {
    if (path === 'react') return react;
    if (path === 'react/jsx-runtime') return { jsx: (type, props) => typeof type === 'function' ? type(props) : ({ type, props }), jsxs: (type, props) => typeof type === 'function' ? type(props) : ({ type, props }) };
    if (path.endsWith('/Button')) return { Button: 'button' };
    if (path.endsWith('/Icon')) return { Icon: 'icon' };
    if (path === '@/contracts/cooking') return contracts;
    if (path === './cooking-api') return client;
    if (path === './cooking-review') return reviewCore;
    if (path.endsWith('.css')) return {};
    throw new Error(`Unexpected UI import ${path}`);
  };
  const source = fs.readFileSync(new URL('../src/features/recipes/recipe-cooking-flow.tsx', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const compiled = { exports: {} };
  vm.runInNewContext(output, { require, module: compiled, exports: compiled.exports, crypto: { randomUUID }, console, Error });
  return {
    calls,
    render() { cursor = 0; return compiled.exports.RecipeCookingFlow({ api, onInventoryChanged: () => calls.refreshed++ }); },
    async settle() { const current = jobs; jobs = []; current.forEach((job) => job()); await new Promise((resolve) => setImmediate(resolve)); },
  };
}

function nodes(tree) {
  if (!tree || typeof tree !== 'object') return [];
  return [tree, ...(Array.isArray(tree.props?.children) ? tree.props.children : [tree.props?.children]).flat(Infinity).flatMap(nodes)];
}
function text(tree) {
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree);
  if (!tree || typeof tree !== 'object') return '';
  const children = Array.isArray(tree.props?.children) ? tree.props.children : [tree.props?.children];
  return children.flat(Infinity).map(text).join(' ');
}
function button(tree, label) {
  const found = nodes(tree).find((node) => node.type === 'button' && text(node).includes(label));
  assert.ok(found, `Expected button ${label}`);
  return found;
}
async function openReview(h) {
  h.render(); await h.settle();
  button(h.render(), "Let's make this").props.onClick(); await h.settle();
  button(h.render(), 'Start cooking').props.onClick(); await h.settle();
  assert.equal(h.calls.starts, 1);
  assert.equal(h.calls.confirmations.length, 0);
  assert.equal(h.calls.refreshed, 0);
  button(h.render(), "I've cooked this").props.onClick(); await h.settle();
}

test('live cooking UI reviews edited amounts and retries the same confirmation after network failure', async () => {
  const h = harness({ failFirstConfirmation: true });
  await openReview(h);
  const input = nodes(h.render()).find((node) => node.props?.['aria-label'] === 'Amount of Tomato used');
  input.props.onChange({ target: { value: '125' } });
  button(h.render(), 'Confirm and update pantry').props.onClick(); await h.settle();
  assert.equal(h.calls.confirmations[0].deductions[0].amount, 125);
  assert.equal(h.calls.refreshed, 0);
  assert.ok(text(h.render()).includes('Network interrupted'));
  button(h.render(), 'Retry same confirmation').props.onClick(); await h.settle();
  assert.deepEqual(h.calls.confirmations[1], h.calls.confirmations[0]);
  assert.equal(h.calls.refreshed, 1);
  assert.ok(text(h.render()).includes("That's a meal well made."));
});

test('stock conflict requires a new review before a changed confirmation', async () => {
  const h = harness({ conflict: true });
  await openReview(h);
  button(h.render(), 'Confirm and update pantry').props.onClick(); await h.settle();
  assert.ok(text(h.render()).includes('Reload the review'));
  assert.equal(h.calls.refreshed, 0);
  button(h.render(), 'Reload review').props.onClick(); await h.settle();
  button(h.render(), 'Confirm and update pantry').props.onClick(); await h.settle();
  assert.notEqual(h.calls.confirmations[0].reviewId, h.calls.confirmations[1].reviewId);
  assert.notEqual(h.calls.confirmations[0].requestId, h.calls.confirmations[1].requestId);
  assert.equal(h.calls.refreshed, 1);
});

test('generated dishes show estimated macros on cards and assumptions after reload and opening detail', async () => {
 const {generatedDraft, constraints: generatedConstraints, pantry}=await import('./helpers/generated-recipe.mjs');
 const document=buildRecipe({draft:generatedDraft,constraints:generatedConstraints,id:randomUUID(),createdAt:'2026-12-03T00:00:00Z'});
 const sourceRecipe=projectRecipe({document,pantry,asOfDate:'2026-12-03'});
 const h=harness({sourceRecipe});
 h.render(); await h.settle();
 assert.match(text(h.render()),/Tortilla de patatas/);
 assert.match(text(h.render()),/410.*kcal/);
 assert.match(text(h.render()),/17.*g protein/);
 assert.match(text(h.render()),/51.*g carbs/);
 assert.match(text(h.render()),/16.*g fat/);
 assert.match(text(h.render()),/AI estimate per serving/);
 assert.ok(nodes(h.render()).some(node=>node.props?.['aria-label']==='General cooking inspiration, not a photograph of this dish'));
 button(h.render(), "Let's make this").props.onClick(); await h.settle();
 assert.match(text(h.render()),/Nutrition assumptions/);
 assert.match(text(h.render()),/500 g potatoes/);
 assert.match(text(h.render()),/Spanish/);
 assert.match(text(h.render()),/without oil/);
});
