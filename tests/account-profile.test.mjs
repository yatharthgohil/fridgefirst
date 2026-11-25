import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import "./helpers/register-ts-paths.mjs";
const state = {};
globalThis.accountProfileTest = state;
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "@/lib/supabase/client") return { url: `data:text/javascript,${encodeURIComponent("export function createClient(){return globalThis.accountProfileTest.client}")}`, shortCircuit: true };
  return next(specifier, context);
} });
const { updateProfile, profileInputSchema } = await import("../src/features/account/profile.ts");
test("profiles cannot contain passwords or ownership fields", () => {
  for (const extra of [{ password: "secret" }, { id: "other" }]) assert.equal(profileInputSchema.safeParse({ name: "Name", email: "old@example.com", ...extra }).success, false);
});
test("profile waits for Auth update and keeps confirmed email while change is pending", async () => {
  const calls = [];
  let complete;
  state.client = { auth: {
    getUser: async () => ({ error: null, data: { user: { id: "immutable", email: "old@example.com" } } }),
    updateUser: async (input) => { calls.push(input); return new Promise((resolve) => { complete = resolve; }); },
  } };
  let finished = false;
  const saving = updateProfile({ name: " New name ", email: "new@example.com" }).then((value) => { finished = true; return value; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(finished, false);
  assert.deepEqual(calls, [{ data: { full_name: "New name" }, email: "new@example.com" }]);
  complete({ error: null, data: { user: { id: "immutable", email: "old@example.com" } } });
  const result = await saving;
  assert.deepEqual(result.profile, { name: "New name", email: "old@example.com" });
  assert.match(result.notice, /confirm/);
});
test("profile failures reject instead of returning a successful local profile", async () => {
  state.client = { auth: {
    getUser: async () => ({ error: null, data: { user: { email: "old@example.com" } } }),
    updateUser: async () => ({ error: { message: "Email update rejected" }, data: { user: null } }),
  } };
  await assert.rejects(updateProfile({ name: "Name", email: "new@example.com" }), /Email update rejected/);
  state.client.auth.getUser = async () => ({ error: null, data: { user: null } });
  await assert.rejects(updateProfile({ name: "Name", email: "new@example.com" }), /Sign in again/);
});
