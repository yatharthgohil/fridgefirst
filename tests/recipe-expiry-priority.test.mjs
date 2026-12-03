import assert from 'node:assert/strict';
import test from 'node:test';
import './helpers/register-ts-paths.mjs';
import { generatedDraft, constraints, pantry as fixture, proposal } from './helpers/generated-recipe.mjs';
const { buildRecipe, availableRecipes } = await import('../src/server/modules/recipes/policy.ts');
const { createRecipeGenerator } = await import('../src/server/modules/recipes/provider-client.ts');
const asOfDate = '2026-12-03';
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const dated = (row, day) => ({...row, expiration: day === null ? fixture[0].expiration : {kind:'override',date:`2026-12-${String(day + 3).padStart(2,'0')}`}});
function meal(n, day, seconds = 2400) {
 const pantry = fixture.map((row,i) => dated({...row,id:id(n * 10 + i),name:n === 1 ? row.name : `Meal ${n} food ${i}`},i === 0 ? day : null));
 const draft = {...generatedDraft,title:`Meal ${n}`,ingredients:generatedDraft.ingredients.map((row,i)=>({...row,foodId:pantry[i].id,pantryItemId:pantry[i].id,name:pantry[i].name})),tasks:generatedDraft.tasks.map((task,i)=>({...task,durationSeconds:i === 0 ? seconds - 60 : 60,ingredientRefs:task.ingredientRefs.map(ref=>pantry[fixture.findIndex(row=>row.id===ref)].id)}))};
 return {pantry,document:buildRecipe({draft,constraints,id:id(n),createdAt:'2026-12-03T00:00:00Z'})};
}
const ranked = meals => availableRecipes({documents:meals.map(row=>row.document),pantry:meals.flatMap(row=>row.pantry),asOfDate});

test('a complete 40 minute meal using eggs due in three days precedes a two minute long life meal', () => {
 const urgent = meal(1,3), quick = meal(2,20,120);
 const result = ranked([quick,urgent]);
 assert.equal(result.find(row=>row.id===urgent.document.id).rank.score,0.425);
 assert.equal(result.find(row=>row.id===quick.document.id).rank.score,0.49);
 assert.deepEqual(result.map(row=>row.id),[urgent.document.id,quick.document.id]);
});

test('actual allocated dates order today through day four before day five and unknown dates', () => {
 const meals = [meal(6,0),meal(5,1),meal(4,3),meal(3,4),meal(2,5,120),meal(1,null,180)];
 meals.forEach(row=>row.pantry.forEach(item=>{item.urgency={kind:'critical',daysRemaining:0,label:'Use today'};}));
 assert.deepEqual(ranked([...meals].reverse()).map(row=>row.id),meals.map(row=>row.document.id));
});

test('expired, consumed, depleted and unavailable urgent stock cannot promote or rescue a meal', () => {
 const quick=meal(2,20,120);
 for (const change of [{expiration:{kind:'override',date:'2026-12-02'}},{status:'consumed'},{quantity:0},{name:'Different food'},{id:id(999)}]) {
  const urgent=meal(1,0);
  urgent.pantry[0]={...urgent.pantry[0],...change};
  assert.deepEqual(ranked([urgent,quick]).map(row=>row.id),[quick.document.id]);
 }
 const ordinary=meal(1,20,2400), unallocated=dated({...fixture[0],id:id(999)},0);
 ordinary.pantry.push(unallocated);
 assert.deepEqual(ranked([ordinary,quick]).map(row=>row.id),[quick.document.id,ordinary.document.id]);
});

test('catalog meals use allocated pantry dates rather than declared ingredient names', () => {
 const catalog = (n, base) => buildRecipe({id:id(n),createdAt:'2026-12-03T00:00:00Z',constraints:{...constraints,equipment:[...constraints.equipment,'fridge']},draft:{template:'chickpea_salad',servings:2,ingredients:[{foodId:'cooked_chickpeas',amount:1,unit:'cup'},{foodId:base,amount:2,unit:'item'}]}});
 const tomato=catalog(1,'tomato'), cucumber=catalog(2,'cucumber');
 const pantry=[
  {...fixture[0],id:id(30),name:'canned chickpeas',quantity:1,unit:'cup'},
  dated({...fixture[0],id:id(31),name:'tomatoes',quantity:1},3),
  dated({...fixture[0],id:id(32),name:'tomato',quantity:1},20),
  dated({...fixture[0],id:id(33),name:'cucumbers',quantity:2},4),
 ];
 const result=availableRecipes({documents:[cucumber,tomato],pantry,asOfDate});
 assert.deepEqual(result.map(row=>row.id),[tomato.id,cucumber.id]);
 assert.deepEqual(result[0].matches[1].allocations.map(row=>row.itemId),[id(31),id(32)]);
 pantry[1].expiration={kind:'override',date:'2026-12-08'};
 assert.deepEqual(availableRecipes({documents:[tomato,cucumber],pantry,asOfDate}).map(row=>row.id),[cucumber.id,tomato.id]);
});

test('equal due dates retain weighted score and stable ID tie breaking', () => {
 const slow=meal(1,3), quick=meal(2,3,120), tied=meal(3,3,120);
 assert.deepEqual(ranked([tied,slow,quick]).map(row=>row.id),[quick.document.id,tied.document.id,slow.document.id]);
});

test('provider sends sorted anonymous priorities computed from current dates and excludes unusable rows', async () => {
 const rows=[meal(1,3).pantry[0],meal(2,0).pantry[0],meal(3,4).pantry[0],meal(4,5).pantry[0],meal(5,null).pantry[0],dated({...fixture[0],id:id(900),status:'consumed'},1),dated({...fixture[0],id:id(901),quantity:0},1),dated({...fixture[0],id:id(902)},-1)];
 let request, calls=0;
 const generate=createRecipeGenerator({apiKey:'test',model:'test',fetchImpl:async(_url,init)=>{calls++;request=JSON.parse(init.body);return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'{"drafts":[]}'}]}]});}});
 await generate({constraints,pantry:rows,asOfDate});
 const data=JSON.parse(request.input[0].content[0].text);
 assert.deepEqual(data.pantry.map(row=>row.name),[rows[1].name,rows[0].name,rows[2].name,rows[3].name,rows[4].name]);
 assert.deepEqual(data.priorities,{useFirst:[{itemRef:'p1',daysRemaining:0},{itemRef:'p2',daysRemaining:3}],useSoon:[{itemRef:'p3',daysRemaining:4}]});
 assert.match(request.instructions,/meaningful portions/);
 assert.match(request.instructions,/preference/);
 for(const row of rows) assert.ok(!JSON.stringify(request).includes(row.id));
 assert.equal(calls,1);
 await generate({constraints,pantry:[rows[3],rows[4]],asOfDate});
 assert.deepEqual(JSON.parse(request.input[0].content[0].text).priorities,{useFirst:[],useSoon:[]});
});

test('urgent foods still obey allergy, diet and food exclusion constraints', async () => {
 for(const restriction of [{allergies:['egg']},{diets:['vegan']},{excludedFoods:['eggs']}]) {
  let calls=0;
  const generate=createRecipeGenerator({apiKey:'test',model:'test',fetchImpl:async()=>{calls++;return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({drafts:[proposal]})}]}]});}});
  await assert.rejects(generate({constraints:{...constraints,...restriction},pantry:fixture.map((row,i)=>dated(row,i===0?0:null)),asOfDate}));
  assert.equal(calls,2);
 }
});

test('an invalid urgent suggestion gets corrected even when a valid long life fallback exists', async () => {
 const ordinary=meal(2,20).pantry.map(row=>dated(row,20));
 const rows=[...fixture.map(row=>dated(row,3)),...ordinary];
 const fallback={...proposal,title:'Long life fallback',ingredients:proposal.ingredients.map((row,i)=>({...row,itemRef:`p${i+3}`})),tasks:proposal.tasks.map(task=>({...task,ingredientRefs:task.ingredientRefs.map(ref=>`p${Number(ref.slice(1))+2}`)}))};
 const invalidUrgent={...proposal,tasks:proposal.tasks.map(task=>({...task,ingredientRefs:['p1']}))};
 for (const corrected of [[proposal], [], [invalidUrgent], null, 'stall']) {
  let calls=0;
  const generate=createRecipeGenerator({apiKey:'test',model:'test',timeoutMs:corrected==='stall'?100:90000,fetchImpl:async()=>{calls++;if(calls===2&&corrected==='stall')return new Promise(()=>{});if(calls===2&&corrected===null)return new Response('',{status:503});return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({drafts:calls===1?[invalidUrgent,fallback]:corrected})}]}]});}});
  const result=await generate({constraints,pantry:rows,asOfDate});
  assert.equal(calls,2);
  assert.equal(result[0].title,corrected?.[0]===proposal?proposal.title:fallback.title);
 }
});
