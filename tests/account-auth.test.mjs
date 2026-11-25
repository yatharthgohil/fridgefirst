import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import "./helpers/register-ts-paths.mjs";

const state = { calls: [] };
globalThis.accountAuthTest = state;
const moduleText = (source) => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "server-only") return moduleText("export {};");
  if (specifier === "@/lib/supabase/server") return moduleText("export async function createClient(){return globalThis.accountAuthTest.client}");
  if (specifier === "next/navigation") return moduleText("export function redirect(path){throw new Error('redirect '+path)}");
  return next(specifier, context);
} });
const { recoveryToken, authOrigin } = await import("../src/features/auth/contracts.ts");
const { recoverPassword, forgotPassword, emailLogin, emailSignup } = await import("../src/features/auth/email-actions.ts");
const token = "a".repeat(64);
const form = (values) => { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data; };
const idle = { kind: "idle" };

test("recovery links reject redirects, duplicates, wrong types, and malformed tokens", () => {
  assert.equal(recoveryToken(new URLSearchParams({ token_hash: token, type: "recovery" })), token);
  for (const query of [`token_hash=${token}&type=recovery&next=https://evil.test`, `token_hash=${token}&type=email`, `token_hash=${token}&token_hash=${token}&type=recovery`, `token_hash=x&type=recovery`, `code=abc&type=recovery`, `token_hash=${token}&type=recovery&type=recovery`]) assert.equal(recoveryToken(new URLSearchParams(query)), null);
  assert.equal(authOrigin("https://fridge.example"), "https://fridge.example");
  for (const origin of ["https://fridge.example/evil", "https://u:p@fridge.example", "http://evil.test", "//evil.test", "https://fridge.example?next=x"]) assert.throws(() => authOrigin(origin));
});

test("password update requires verified recovery OTP, session, and matching server-verified user", async () => {
  for (const variant of ["bad-otp", "no-session", "wrong-user", "valid"]) {
    const calls = [];
    state.client = { auth: {
      verifyOtp: async (input) => { calls.push(["verify", input]); return { error: variant === "bad-otp" ? {} : null, data: { session: variant === "no-session" ? null : {}, user: { id: "owner" } } }; },
      getUser: async () => { calls.push(["getUser"]); return { data: { user: { id: variant === "wrong-user" ? "other" : "owner" } }, error: null }; },
      updateUser: async (input) => { calls.push(["update", input]); return { error: null }; },
      signOut: async (input) => { calls.push(["signOut", input]); return { error: null }; },
    } };
    const result = await recoverPassword(idle, form({ token_hash: token, password: "new-password", confirmation: "new-password", next: "https://evil.test" }));
    assert.equal(result.kind, variant === "valid" ? "success" : "error");
    assert.equal(calls.some(([name]) => name === "update"), variant === "valid");
    assert.deepEqual(calls[0], ["verify", { token_hash: token, type: "recovery" }]);
    if (variant === "valid") assert.deepEqual(calls.at(-1), ["signOut", { scope: "global" }]);
  }
});

test("forgot password uses only the configured local recovery path", async () => {
  const previous = process.env.APP_ORIGIN;
  process.env.APP_ORIGIN = "https://fridge.example";
  try {
    state.client = { auth: { resetPasswordForEmail: async (email, options) => { assert.equal(email, "user@example.com"); assert.deepEqual(options, { redirectTo: "https://fridge.example/auth/recovery" }); return { error: null }; } } };
    assert.equal((await forgotPassword(idle, form({ email: "user@example.com", next: "https://evil.test" }))).kind, "success");
  } finally { if (previous === undefined) delete process.env.APP_ORIGIN; else process.env.APP_ORIGIN = previous; }
});

test("email login and signup surface failures and await Auth", async () => {
  state.client = { auth: { signInWithPassword: async () => ({ error: {} }), signUp: async () => ({ error: {}, data: {} }) } };
  const data = form({ email: "user@example.com", password: "password123" });
  assert.equal((await emailLogin(idle, data)).kind, "error");
  assert.equal((await emailSignup(idle, data)).kind, "error");
  state.client.auth.signUp = async () => ({ error: null, data: { session: null } });
  assert.equal((await emailSignup(idle, data)).kind, "success");
  state.client.auth.signInWithPassword = async () => ({ error: null });
  await assert.rejects(emailLogin(idle, data), /redirect \/dashboard/);
});
