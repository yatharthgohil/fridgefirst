"use client";

import Link from "next/link";
import { useActionState } from "react";
import { emailLogin, emailSignup, forgotPassword, recoverPassword } from "./email-actions";
import type { AuthState } from "./contracts";

const actions = { login: emailLogin, signup: emailSignup, forgot: forgotPassword, recovery: recoverPassword };
const labels = { login: "Sign in with email", signup: "Create account", forgot: "Send recovery email", recovery: "Update password" };

export function EmailForm({ mode, token, configured = true }: { mode: keyof typeof actions; token?: string; configured?: boolean }) {
  const [state, action, pending] = useActionState(actions[mode], { kind: "idle" } satisfies AuthState);
  return <form action={action} className="mt-6 space-y-4">
    {mode !== "recovery" && <label className="block">Email address<input className="mt-1 w-full rounded border p-2" name="email" type="email" autoComplete="email" required maxLength={254} /></label>}
    {mode !== "forgot" && <label className="block">{mode === "recovery" ? "New password" : "Password"}<input className="mt-1 w-full rounded border p-2" name="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} required minLength={8} maxLength={128} /></label>}
    {mode === "recovery" && <><input type="hidden" name="token_hash" value={token ?? ""} /><label className="block">Confirm new password<input className="mt-1 w-full rounded border p-2" name="confirmation" type="password" autoComplete="new-password" required minLength={8} maxLength={128} /></label></>}
    {state.kind !== "idle" && <p role={state.kind === "error" ? "alert" : "status"}>{state.message}</p>}
    <button className="button w-full" disabled={pending || !configured || state.kind === "success"}>{pending ? "Please wait..." : labels[mode]}</button>
    <p className="text-sm"><Link href={mode === "login" ? "/signup" : "/login"}>{mode === "login" ? "Create an account" : "Back to sign in"}</Link></p>
    {mode === "login" && <p className="text-sm"><Link href="/forgot-password">Forgot password?</Link></p>}
  </form>;
}
