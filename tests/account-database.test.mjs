import assert from "node:assert/strict";
import test from "node:test";
import { withPostgres } from "./helpers/postgres.mjs";
const alice = "00000000-0000-4000-8000-000000000001";
const bob = "00000000-0000-4000-8000-000000000002";
const literal = (v) => `'${JSON.stringify(v).replaceAll("'", "''")}'::jsonb`;
const as = (user, sql) => `set session authorization authenticated; begin; select set_config('request.jwt.claim.sub','${user}',true); ${sql}; commit;`;
await withPostgres(async ({ sql }) => {
  await sql(`insert into auth.users values('${alice}'),('${bob}')`);
  const call = async (name, args = "", user = alice) => JSON.parse((await sql(as(user, `select public.${name}(${args})`))).split("\n").at(-1));
  const create = async (user) => (await call("scan_create", literal({ kind: "grocery_photo", images: [{ contentType: "image/png", size: 10 }] }), user)).scan;
  await test("account history is owned and prepare deletion preserves active scan locks", async () => {
    const a = await create(alice);
    const b = await create(bob);
    assert.deepEqual((await call("account_scans")).scans.map((s) => s.id), [a.id]);
    assert.deepEqual((await call("account_scans", "", bob)).scans.map((s) => s.id), [b.id]);
    const claim = await call("scan_claim", `'${a.id}'`);
    assert.equal((await call("account_prepare_delete")).error.code, "conflict");
    assert.equal(await sql("select count(*) from private.account_deletions"), "0");
    await call("scan_finish", `'${a.id}','${claim.token}',null,'Failed'`);
    const prepared = await call("account_prepare_delete");
    assert.equal(prepared.scans[0].status, "failed");
    const retry = await call("account_prepare_delete");
    assert.deepEqual(retry, prepared);
    assert.equal((await call("scan_create", literal({ kind: "grocery_photo", images: [{ contentType: "image/png", size: 10 }] }))).error.code, "conflict");
    assert.equal((await call("scan_claim", `'${a.id}'`)).error.code, "conflict");
    assert.equal(await sql(`set session authorization authenticated; select public.scan_upload_allowed('${a.images[0].path}')`), "f");
    assert.equal((await call("account_scans", "", bob)).scans[0].status, "uploading");
    assert.equal((await create(bob)).status, "uploading");
  });
  await test("app data cascades only for deleted authenticated ID", async () => {
    await sql(`delete from auth.users where id='${alice}'`);
    assert.equal(await sql(`select count(*) from private.scan_sessions where user_id='${alice}'`), "0");
    assert.equal(await sql("select count(*) from private.account_deletions"), "0");
    assert.equal(await sql(`select count(*) from private.scan_sessions where user_id='${bob}'`), "2");
  });
  await test("anonymous role cannot invoke account commands or inspect deletion state", async () => {
    await assert.rejects(sql("set session authorization anon; select public.account_prepare_delete()"), /permission denied/);
    await assert.rejects(sql("set session authorization authenticated; select * from private.account_deletions"), /permission denied/);
  });
});
