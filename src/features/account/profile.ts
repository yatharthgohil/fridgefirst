import { z } from "zod";
import { createClient } from "@/lib/supabase/client";

export const profileInputSchema = z.strictObject({ name: z.string().trim().min(1).max(100), email: z.email().max(254) });

export async function updateProfile(input: unknown) {
  const parsed = profileInputSchema.safeParse(input);
  if (!parsed.success) throw new Error("Enter a name of 1 to 100 characters and a valid email address.");
  const fields = parsed.data;
  const client = createClient();
  const checked = await client.auth.getUser();
  if (checked.error || !checked.data.user) throw new Error("Sign in again before editing your profile.");
  const result = await client.auth.updateUser({
    data: { full_name: fields.name },
    ...(fields.email !== checked.data.user.email ? { email: fields.email } : {}),
  });
  if (result.error || !result.data.user) throw new Error(result.error?.message || "Profile could not be saved.");
  return {
    profile: { name: fields.name, email: result.data.user.email || checked.data.user.email || "" },
    notice: fields.email !== result.data.user.email ? "Name saved. Check your email to confirm the address change." : "Profile saved.",
  };
}
