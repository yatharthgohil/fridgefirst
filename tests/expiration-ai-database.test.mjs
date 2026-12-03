import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/register-ts-paths.mjs";
import { withPostgres } from "./helpers/postgres.mjs";
const { scanConfirmResponseSchema } = await import("../src/contracts/scans.ts");
const owner = "00000000-0000-4000-8000-000000000001";
const proposalId = "00000000-0000-4000-8000-000000000002";
const literal = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;

await withPostgres(async ({ sql }) => {
  await sql(`insert into auth.users values('${owner}')`);
  const call = async (statement) => JSON.parse((await sql(`set session authorization authenticated; begin;
    select set_config('request.jwt.claim.sub','${owner}',true); ${statement}; commit;`)).split("\n").at(-1));
  const proposal = { id: proposalId, name: "broccoli crowns", quantity: 1, unit: "head",
    storageLocation: "Fridge", confidence: "high", imageIndex: 0, warnings: [],
    sourceText: "BROC CROWNS", expirationEstimate: { days: 3, model: "gpt-5.4-nano" } };
  const fields = { name: proposal.name, quantity: 1, unit: "head", storageLocation: "Fridge",
    addedOn: "2026-12-03", expiration: { kind: "estimate" } };
  const review = async (suggestion = proposal) => {
    await sql("update private.scan_daily_usage set attempts=0,created=0");
    await sql("update private.scan_sessions set lease_until=now()-interval '1 second' where status='analyzing'");
    const { scan } = await call(`select public.scan_create(${literal({kind:"receipt",images:[{contentType:"image/png",size:10}]})})`);
    const { token } = await call(`select public.scan_claim('${scan.id}')`);
    const result = await call(`select public.scan_finish('${scan.id}','${token}',${literal([suggestion])},null)`);
    return result;
  };
  await test("receipt confirmation stores an AI estimate, preserves age, and retries without duplicate items", async () => {
    const { scan } = await review();
    assert.deepEqual(scan.proposals[0].expirationEstimate, proposal.expirationEstimate);
    const request = { expectedVersion: scan.version, items: [{proposalId, fields}] };
    const result = scanConfirmResponseSchema.parse(await call(`select public.scan_confirm('${scan.id}',${literal(request)})`));
    const item = result.items[0];
    assert.deepEqual(item.expiration, { kind: "estimate", date: "2026-12-06", provenance: {
      method: "ai", foodName: fields.name, storageLocation: "Fridge", days: 3, model: "gpt-5.4-nano",
    } });
    assert.deepEqual(await call(`select public.scan_confirm('${scan.id}',${literal(request)})`), result);
    const update = await call(`select public.pantry_update('${item.id}',${literal({expectedVersion:item.version,changes:{addedOn:"2026-12-01"}})})`);
    assert.equal(update.item.expiration.date, "2026-12-04");
  });
  await test("user dates and cleared dates take precedence; edited foods cannot reuse an unrelated estimate", async () => {
    for (const changes of [{expiration:{kind:"override",date:"2026-12-10"}},
      {expiration:{kind:"unknown"}}, {name:"cooked leftovers"}, {storageLocation:"Pantry"}]) {
      const { scan } = await review();
      const result = await call(`select public.scan_confirm('${scan.id}',${literal({expectedVersion:scan.version,items:[{proposalId,fields:{...fields,...changes}}]})})`);
      assert.notEqual(result.items[0].expiration.kind, "estimate");
    }
  });
  await test("malformed day counts are rejected and known references take precedence", async () => {
    for (const days of [0, -1, 1.5, 3651, "3", null]) {
      assert.equal((await review({...proposal,expirationEstimate:{days,model:"test"}})).error.code, "validation");
    }
    const result = await call(`select public.pantry_create(${literal({...fields,name:"Raw eggs in shell",expiration:{kind:"estimate",suggestion:{days:7,model:"test"}}})})`);
    assert.equal(result.item.expiration.provenance.days, 21);
    assert.equal(result.item.expiration.provenance.referenceId, "5f0e1a20-0000-4000-8000-000000000003");
  });
});
