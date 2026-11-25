"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { authOrigin, credentialsSchema, emailSchema, recoverySchema, type AuthState } from "./contracts";

export async function emailLogin(_state: AuthState, form: FormData): Promise<AuthState> {
  const parsed = credentialsSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { kind: "error", message: "Enter a valid email and a password of 8 to 128 characters." };
  try {
    const client = await createClient();
    const { error } = await client.auth.signInWithPassword(parsed.data);
    if (error) return { kind: "error", message: "Could not sign in. Check your details and email confirmation, then try again." };
  } catch { return { kind: "error", message: "Sign-in is unavailable. Try again later." }; }
  redirect("/dashboard");
}

export async function emailSignup(_state: AuthState, form: FormData): Promise<AuthState> {
  const parsed = credentialsSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { kind: "error", message: "Enter a valid email and a password of 8 to 128 characters." };
  try {
    const client = await createClient();
    const { data, error } = await client.auth.signUp({ ...parsed.data, options: { emailRedirectTo: `${authOrigin(process.env.APP_ORIGIN)}/auth/callback` } });
    if (error) return { kind: "error", message: "Could not create your account. Try again or sign in if you already have an account." };
    if (!data.session) return { kind: "success", message: "Check your email to confirm your account, then sign in. If you already have an account, sign in or reset your password." };
  } catch { return { kind: "error", message: "Account creation is unavailable. Try again later." }; }
  redirect("/dashboard");
}

export async function forgotPassword(_state: AuthState, form: FormData): Promise<AuthState> {
  const parsed = emailSchema.safeParse(form.get("email"));
  if (!parsed.success) return { kind: "error", message: "Enter a valid email address." };
  try {
    const client = await createClient();
    const { error } = await client.auth.resetPasswordForEmail(parsed.data, { redirectTo: `${authOrigin(process.env.APP_ORIGIN)}/auth/recovery` });
    if (error) return { kind: "error", message: "Could not send recovery email. Wait a moment and try again." };
    return { kind: "success", message: "If an account exists for this email, you will receive a password recovery link." };
  } catch { return { kind: "error", message: "Recovery is unavailable. Try again later." }; }
}

export async function recoverPassword(_state: AuthState, form: FormData): Promise<AuthState> {
  const parsed = recoverySchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { kind: "error", message: "Use matching passwords of 8 to 128 characters and a valid recovery link." };
  try {
    const client = await createClient();
    const verified = await client.auth.verifyOtp({ token_hash: parsed.data.token_hash, type: "recovery" });
    if (verified.error || !verified.data.session || !verified.data.user) return { kind: "error", message: "This recovery link is invalid or expired. Request a new link." };
    const checked = await client.auth.getUser();
    if (checked.error || checked.data.user?.id !== verified.data.user.id) return { kind: "error", message: "Recovery session could not be verified. Request a new link." };
    const updated = await client.auth.updateUser({ password: parsed.data.password });
    if (updated.error) return { kind: "error", message: "Password update failed. Request a new recovery link and try again." };
    try {
      const signedOut = await client.auth.signOut({ scope: "global" });
      if (signedOut.error) throw new Error("Session revocation failed");
    } catch {
      return { kind: "success", message: "Your password changed, but session revocation could not be confirmed. Sign out from your other devices." };
    }
    return { kind: "success", message: "Your password changed. Sign in with your new password." };
  } catch { return { kind: "error", message: "Recovery could not be completed. Request a new link and try again." }; }
}
