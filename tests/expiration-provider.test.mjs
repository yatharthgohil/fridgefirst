import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/register-ts-paths.mjs";
const { createExpirationEstimator } = await import("../src/server/modules/expiration/provider-client.ts");
const { explainExpiration } = await import("../src/features/pantry/expiration-display.ts");
const foods = [{ name: "broccoli crowns", storageLocation: "Fridge" },
  { name: "sushi chef", storageLocation: "Pantry" }];
const response = (estimates) => Response.json({ status: "completed", output: [{
  type: "message", content: [{ type: "output_text", text: JSON.stringify({ estimates }) }],
}] });

test("expiration estimation batches names and storage in one bounded request", async () => {
  let calls = 0;
  const estimate = createExpirationEstimator({ apiKey: "secret", fetchImpl: async (_url, init) => {
    calls++;
    const body = JSON.parse(init.body);
    assert.equal(body.model, "gpt-5.4-nano");
    assert.equal(body.store, false);
    assert.equal(body.max_output_tokens, 2000);
    assert.deepEqual(JSON.parse(body.input), foods);
    return response([{ index: 0, days: 3 }, { index: 1, days: null }]);
  } });
  assert.deepEqual(await estimate(foods), [{ days: 3, model: "gpt-5.4-nano" }, undefined]);
  assert.deepEqual(await estimate([]), []);
  assert.equal(calls, 1);
});

test("invalid, partial or mismatched estimates never become pantry dates", async () => {
  for (const estimates of [[{ index: 0, days: -1 }, { index: 1, days: 3 }],
    [{ index: 0, days: 0 }, { index: 1, days: 3 }],
    [{ index: 0, days: 3.5 }, { index: 1, days: 3 }],
    [{ index: 0, days: 3651 }, { index: 1, days: 3 }],
    [{ index: 0, days: 3 }], [{ index: 0, days: 3 }, { index: 0, days: 3 }]]) {
    await assert.rejects(createExpirationEstimator({ apiKey: "test", fetchImpl: async () => response(estimates) })(foods));
  }
});

test("AI dates are displayed as editable estimates without assumption wording or fabricated sources", () => {
  const details = explainExpiration({ kind: "estimate", date: "2026-12-06", provenance: {
    method: "ai", foodName: "broccoli crowns", storageLocation: "Fridge", days: 3, model: "gpt-5.4-nano",
  } }, { kind: "soon", daysRemaining: 3, label: "3 days left" });
  assert.match(details.lines[0], /Estimated as about 3 days/);
  assert.doesNotMatch(details.lines.join(" "), /assum/i);
  assert.equal(details.source, null);
});
