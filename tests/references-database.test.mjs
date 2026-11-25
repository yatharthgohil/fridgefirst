import assert from 'node:assert/strict';
import test from 'node:test';
import './helpers/register-ts-paths.mjs';
import { withPostgres } from './helpers/postgres.mjs';
const { referenceFieldsSchema } = await import('../src/contracts/references.ts');

const admin = '00000000-0000-4000-8000-0000000000a1';
const user = '00000000-0000-4000-8000-0000000000a2';
const reference = '00000000-0000-4000-8000-0000000000b1';
const asUser = (id, statement) => `set session authorization authenticated; begin; select set_config('request.jwt.claim.sub','${id}',true); ${statement}; commit;`;
const last = (output) => output.split('\n').at(-1);

test('reference validation requires bounded sourced estimates', () => {
  const fields = { foodName: 'Cooked rice', storageLocation: 'Fridge', days: 3, sourceName: 'Source', sourceUrl: 'https://example.org/chart', sourceAccessedOn: '2026-11-25', assumptions: 'Continuously refrigerated.', active: true };
  assert.equal(referenceFieldsSchema.safeParse(fields).success, true);
  for (const patch of [{ days: 0 }, { days: 1.5 }, { sourceUrl: 'javascript:alert(1)' }, { assumptions: '' }, { sourceAccessedOn: '2026-02-30' }]) {
    assert.equal(referenceFieldsSchema.safeParse({ ...fields, ...patch }).success, false);
  }
});

await withPostgres(async ({ sql }) => {
  await sql(`insert into auth.users values ('${admin}'),('${user}'); insert into public.reference_administrators values ('${admin}');`);
  await test('users cannot provision themselves or edit shared shelf life', async () => {
    await assert.rejects(sql(asUser(user, `insert into public.reference_administrators values ('${user}')`)));
    assert.equal(last(await sql(asUser(user, 'select count(*) from public.reference_administrators'))), '0');
    await assert.rejects(sql(asUser(user, `insert into public.shelf_life_references (food_name,storage_location,shelf_life_days,source_name,source_url,source_accessed_on,assumptions) values ('Rice','Fridge',3,'Source','https://example.org','2026-11-25','Chilled')`)));
    assert.equal(last(await sql(asUser(user, "with changed as (update public.shelf_life_references set shelf_life_days=100 returning *) select count(*) from changed"))), '0');
  });
  await test('administrators add edit deactivate and restore references with stale-write detection', async () => {
    await sql(asUser(admin, `insert into public.shelf_life_references (reference_id,food_name,storage_location,shelf_life_days,source_name,source_url,source_accessed_on,assumptions) values ('${reference}','Cooked rice','Fridge',3,'Source','https://example.org','2026-11-25','Chilled')`));
    assert.equal(last(await sql(asUser(admin, `update public.shelf_life_references set active=false,version=2 where reference_id='${reference}' and version=1 returning active`))), 'f');
    assert.equal(last(await sql(asUser(admin, `with changed as (update public.shelf_life_references set active=true where reference_id='${reference}' and version=1 returning *) select count(*) from changed`))), '0');
    assert.equal(last(await sql(asUser(admin, `update public.shelf_life_references set active=true,shelf_life_days=2,version=3 where reference_id='${reference}' and version=2 returning shelf_life_days`))), '2');
    await assert.rejects(sql(asUser(admin, `delete from public.shelf_life_references where reference_id='${reference}'`)));
  });
  await test('reference administrator status grants no access to another pantry', async () => {
    await sql(`insert into public.pantry_items (user_id,name,quantity,unit,storage_location,added_on,expiration_mode,expiration_reason) values ('${user}','Rice',2,'cup','Pantry','2026-11-25','unknown','user_cleared')`);
    assert.equal(last(await sql(asUser(admin, 'select count(*) from public.pantry_items'))), '0');
  });
});
