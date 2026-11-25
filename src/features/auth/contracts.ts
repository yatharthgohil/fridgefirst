import { z } from "zod";

export const passwordSchema = z.string().min(8).max(128);
export const emailSchema = z.email().max(254);
export const credentialsSchema = z.object({ email: emailSchema, password: passwordSchema });
export const recoverySchema = z.object({
  token_hash: z.string().regex(/^[a-zA-Z0-9_-]{20,512}$/),
  password: passwordSchema,
  confirmation: z.string(),
}).refine((value) => value.password === value.confirmation, { message: "Passwords must match." });

export type AuthState = { kind: "idle" } | { kind: "error" | "success"; message: string };

export function authOrigin(value: string | undefined): string {
  const url = new URL(value || "http://localhost:3000");
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "localhost"))) {
    throw new Error("APP_ORIGIN must be an HTTPS origin or http://localhost origin.");
  }
  return url.origin;
}

export function recoveryToken(query: URLSearchParams): string | null {
  const token = query.get("token_hash");
  if (query.getAll("token_hash").length !== 1 || query.get("type") !== "recovery" ||
      query.getAll("type").length !== 1 || [...query.keys()].some((key) => key !== "token_hash" && key !== "type")) return null;
  const result = recoverySchema.shape.token_hash.safeParse(token);
  return result.success ? result.data : null;
}
