import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import './helpers/register-ts-paths.mjs';
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,export {};', shortCircuit: true };
  return next(specifier, context);
} });
const { generateDrafts } = await import('../src/server/modules/recipes/provider.ts');
const input = {
  constraints: { servings: 2, maxMinutes: 30, diets: [], allergies: [], excludedFoods: [], equipment: ['knife', 'board', 'bowl', 'fridge'] },
  pantry: [], asOfDate: '2026-12-03',
};

test('empty pantry avoids paid AI calls while invalid source configuration remains an error', async () => {
  const keys = ['RECIPE_SOURCE', 'RECIPE_MODEL', 'OPENAI_API_KEY'];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error('Unexpected paid call'); };
  try {
    process.env.RECIPE_SOURCE = 'ai';
    process.env.RECIPE_MODEL = 'test-model';
    process.env.OPENAI_API_KEY = 'test-key';
    assert.deepEqual(await generateDrafts(input), []);
    assert.equal(calls, 0);
    delete process.env.OPENAI_API_KEY;
    await assert.rejects(generateDrafts(input), /not configured/);
    process.env.RECIPE_SOURCE = 'unknown';
    await assert.rejects(generateDrafts(input), /Invalid recipe source/);
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});

test('default AI source uses configured scan model when no recipe model is set', async () => {
 const keys=['RECIPE_SOURCE','RECIPE_MODEL','SCAN_VISION_MODEL','OPENAI_API_KEY'];
 const saved=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 const originalFetch=globalThis.fetch;
 let request;
 try {
  delete process.env.RECIPE_SOURCE; delete process.env.RECIPE_MODEL;
  process.env.SCAN_VISION_MODEL='scan-configured-model'; process.env.OPENAI_API_KEY='test-key';
  globalThis.fetch=async(_url,init)=>{request=JSON.parse(init.body); return Response.json({status:'completed',output:[{type:'message',status:'completed',content:[{type:'output_text',text:'{"drafts":[]}'}]}]});};
  const {pantry}=await import('./helpers/generated-recipe.mjs');
  assert.deepEqual(await generateDrafts({...input,pantry}),[]);
  assert.equal(request.model,'scan-configured-model');
  delete process.env.OPENAI_API_KEY;
  await assert.rejects(generateDrafts({...input,pantry}),/not configured/);
 } finally {
  globalThis.fetch=originalFetch;
  for(const key of keys) if(saved[key]===undefined) delete process.env[key]; else process.env[key]=saved[key];
 }
});
