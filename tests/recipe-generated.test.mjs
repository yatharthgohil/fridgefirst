import assert from 'node:assert/strict';
import test from 'node:test';
import './helpers/register-ts-paths.mjs';
const { buildRecipe, projectRecipe, availableRecipes, buildDeductionReview } = await import('../src/server/modules/recipes/policy.ts');
import { generatedDraft, constraints, pantry } from './helpers/generated-recipe.mjs';

test('eggs and potatoes become a complete named dish with a persisted plan and estimated macros', () => {
 const document = buildRecipe({draft: generatedDraft, constraints, id:'00000000-0000-4000-8000-000000000001',createdAt:'2026-12-03T00:00:00Z'});
 assert.equal(document.title, 'Tortilla de patatas');
 assert.equal(document.draft.nutrition.calories, 410);
 assert.equal(projectRecipe({document, pantry, asOfDate:'2026-12-03'}).rank.coverage, 1);
 assert.deepEqual(buildRecipe({draft:JSON.parse(JSON.stringify(document.draft)),constraints,id:document.id,createdAt:document.createdAt}),document);
});


const build = (draft = generatedDraft, preferences = {}) => buildRecipe({draft, constraints:{...constraints,...preferences}, id:'00000000-0000-4000-8000-000000000001', createdAt:'2026-12-03T00:00:00Z'});
const project = (items) => projectRecipe({document:build(),pantry:items,asOfDate:'2026-12-03'});

test('exact generated pantry row and its stored name/unit prevent substitutions after edits or replacement', () => {
 for (const items of [[], pantry.map(row=>({...row,id:row.id.replace('0011','0099')})), pantry.map(row=>({...row,name:'Another food'})), pantry.map(row=>({...row,unit:'g'})), pantry.map(row=>({...row,status:'discarded'})), pantry.map(row=>({...row,expiration:{kind:'override',date:'2026-12-02'}}))]) {
  assert.ok(project(items).matches.some(match=>match.missingAmount>0));
  assert.deepEqual(availableRecipes({documents:[build()],pantry:items,asOfDate:'2026-12-03'}),[]);
 }
 const current = pantry.map(row=>({...row,version:4}));
 const review = buildDeductionReview({sessionId:build().id,reviewId:build().id,recipe:build(),pantry:current,asOfDate:'2026-12-03'});
 assert.equal(review.lines[0].item.version,4);
 assert.deepEqual(review.lines.map(row=>[row.item.name,row.suggestedAmount,row.item.unit]),[['Eggs',4,'item'],['Potatoes',0.5,'bag']]);
});

test('generated plans enforce exact servings, equipment, time, unique rows and complete task references', () => {
 for (const draft of [
  {...generatedDraft,servings:3},
  {...generatedDraft,ingredients:[generatedDraft.ingredients[0],generatedDraft.ingredients[0]]},
  {...generatedDraft,tasks:generatedDraft.tasks.map(task=>({...task,ingredientRefs:[]}))},
  {...generatedDraft,tasks:[{...generatedDraft.tasks[0],ingredientRefs:['foreign']},generatedDraft.tasks[1]]},
  {...generatedDraft,ingredients:generatedDraft.ingredients.map(row=>({...row,unit:'g',amount:0}))},
 ]) assert.throws(()=>build(draft));
 assert.throws(()=>build(generatedDraft,{equipment:['bowl']}));
 assert.throws(()=>build(generatedDraft,{maxMinutes:5}));
});

test('known classifications override model claims, arbitrary exact exclusions and restricted unknown uncertainty are enforced', () => {
 const lied = {...generatedDraft,ingredients:generatedDraft.ingredients.map(row=>({...row,classification:{allergens:[],animal:false,meatOrFish:false,uncertain:false}}))};
 for (const preferences of [{allergies:['egg']},{diets:['vegan']},{excludedFoods:['  POTATOES  ']},{excludedFoods:['egg']}])
  assert.throws(()=>build(lied,preferences));
 const uncertain = {...generatedDraft,ingredients:generatedDraft.ingredients.map(row=>({...row,classification:{...row.classification,uncertain:true}}))};
 assert.doesNotThrow(()=>build(uncertain));
 assert.throws(()=>build(uncertain,{diets:['vegetarian']}));
 const meat = {...generatedDraft,ingredients:generatedDraft.ingredients.map((row,index)=>index?{...row,classification:{...row.classification,animal:true,meatOrFish:true}}:row)};
 assert.throws(()=>build(meat,{diets:['vegetarian']}));
 assert.doesNotThrow(()=>build(generatedDraft,{excludedFoods:['mushrooms']}));
});

test('unknown diet classification cannot contradict its own reported animal allergens', () => {
 for(const [allergen,diet] of [['egg','vegan'],['fish','vegetarian']]) {
  const contradictory={...generatedDraft,ingredients:generatedDraft.ingredients.map(row=>({...row,name:'Prepared food',classification:{allergens:[allergen],animal:false,meatOrFish:false,uncertain:false}}))};
  assert.throws(()=>build(contradictory,{diets:[diet]}));
 }
});
