import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import "./helpers/register-ts-paths.mjs";
const state = {};
globalThis.accountPrivacyTest = state;
const moduleText = (source) => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "server-only") return moduleText("export {};");
  if (specifier === "@/lib/supabase/server") return moduleText("export async function createClient(){return globalThis.accountPrivacyTest.client}");
  if (specifier === "@supabase/supabase-js") return moduleText("export function createClient(){return globalThis.accountPrivacyTest.admin}");
  return next(specifier, context);
} });
const { deleteAccount } = await import("../src/server/modules/account/service.ts");
const { DELETE } = await import("../src/app/api/account/route.ts");
const { GET } = await import("../src/app/api/account/scans/route.ts");
const { accountDeleteSchema, ownedStoragePath } = await import("../src/server/modules/account/contracts.ts");
const owner = "00000000-0000-4000-8000-000000000001";
const scan = { id: "00000000-0000-4000-8000-000000000002", kind: "grocery_photo", status: "failed", message: "Pending", images: [{ path: `${owner}/scan/0.png`, contentType: "image/png", size: 10 }], version: 1, createdAt: "2026-11-25T12:00:00Z" };
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "public-test";

function setup({ fail, path = scan.images[0].path, signedIn = true } = {}) {
  const calls = [];
  let objectsRemain = true;
  state.client = { auth: {
    getUser: async () => ({ error: null, data: { user: signedIn ? { id: owner, user_metadata: { owner: "somebody-else" } } : null } }),
    signOut: async (input) => { calls.push(["signOut", input]); return { error: fail === "signOut" ? {} : null }; },
  }, rpc: async (name) => { calls.push(["rpc", name]); return { error: null, data: { scans: [{ ...scan, images: [{ ...scan.images[0], path }] }] } }; } };
  state.admin = { storage: { from: (bucket) => { assert.equal(bucket, "grocery-scans"); return {
    remove: async (paths) => { calls.push(["remove", paths]); if (fail === "storage") return { error: {} }; objectsRemain = false; return { error: null }; },
    list: async (folder) => { calls.push(["list", folder]); return { error: null, data: objectsRemain ? [{ name: "orphan.png", id: "object" }] : [] }; },
  }; } }, auth: { admin: { deleteUser: async (id) => { calls.push(["deleteUser", id]); return { error: fail === "auth" ? {} : null }; } } } };
  process.env.SUPABASE_SERVICE_ROLE_KEY = "server-test";
  return calls;
}
const request = (body) => new Request("http://localhost:3000/api/account", { method: "DELETE", headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" }, body: JSON.stringify(body) });

test("privacy contract accepts only explicit confirmation and no client owner", () => {
  assert.equal(accountDeleteSchema.safeParse({ confirmation: "DELETE MY ACCOUNT" }).success, true);
  for (const value of [{}, { confirmation: "delete" }, { confirmation: "DELETE MY ACCOUNT", owner }]) assert.equal(accountDeleteSchema.safeParse(value).success, false);
  for (const path of ["other/scan/0.png", `${owner}/../other`, `${owner}//x`]) assert.equal(ownedStoragePath(owner, path), false);
});
test("API rejects signed-out access and malformed confirmation before deleting anything", async () => {
  let calls = setup({ signedIn: false });
  assert.equal((await DELETE(request({ confirmation: "DELETE MY ACCOUNT" }))).status, 401);
  assert.equal((await GET()).status, 401);
  assert.deepEqual(calls, []);
  calls = setup();
  assert.equal((await DELETE(request({ confirmation: "DELETE MY ACCOUNT", owner: "other" }))).status, 422);
  assert.deepEqual(calls, []);
  const crossOrigin = request({ confirmation: "DELETE MY ACCOUNT" });
  crossOrigin.headers.set("Origin", "https://evil.test");
  assert.equal((await DELETE(crossOrigin)).status, 400);
  assert.deepEqual(calls, []);
});
test("missing service key returns explicit unavailable without preparing deletion", async () => {
  const calls = setup();
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const response = await DELETE(request({ confirmation: "DELETE MY ACCOUNT" }));
  assert.equal(response.status, 503);
  assert.match((await response.json()).error.message, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.deepEqual(calls, []);
});
test("storage, session revocation, and auth failures stop at their boundary", async () => {
  for (const fail of ["storage", "signOut", "auth"]) {
    const calls = setup({ fail });
    await assert.rejects(deleteAccount());
    assert.equal(calls.some(([name]) => name === "deleteUser"), fail === "auth");
    assert.equal(calls.some(([name]) => name === "signOut"), fail !== "storage");
  }
});
test("deletion retries cleanup and revokes sessions before removing only verified owner", async () => {
  const calls = setup();
  await deleteAccount();
  await deleteAccount();
  assert.deepEqual(calls.filter(([name]) => name === "deleteUser"), [["deleteUser", owner], ["deleteUser", owner]]);
  assert.ok(calls.findIndex(([name]) => name === "remove") < calls.findIndex(([name]) => name === "signOut"));
  assert.ok(calls.findIndex(([name]) => name === "signOut") < calls.findIndex(([name]) => name === "deleteUser"));
  assert.deepEqual(calls.find(([name]) => name === "signOut"), ["signOut", { scope: "global" }]);
  setup({ path: "other-user/scan/0.png" });
  await assert.rejects(deleteAccount(), /Photo cleanup could not be completed/);
});
