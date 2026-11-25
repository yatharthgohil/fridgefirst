import "server-only";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { referenceSchema, type ReferenceFields } from "@/contracts/references";
import { ApiError } from "@/server/api/protocol";

const rowSchema = z.object({
  reference_id: z.uuid(), food_name: z.string(), storage_location: z.string(),
  shelf_life_days: z.number(), source_name: z.string(), source_url: z.string(),
  source_accessed_on: z.string(), assumptions: z.string(), active: z.boolean(), version: z.number(),
});
const columns = "reference_id,food_name,storage_location,shelf_life_days,source_name,source_url,source_accessed_on,assumptions,active,version";

function referenceFromRow(value: unknown) {
  const row = rowSchema.parse(value);
  return referenceSchema.parse({ id: row.reference_id, foodName: row.food_name,
    storageLocation: row.storage_location, days: row.shelf_life_days,
    sourceName: row.source_name, sourceUrl: row.source_url, sourceAccessedOn: row.source_accessed_on,
    assumptions: row.assumptions, active: row.active, version: row.version });
}

export async function requireReferenceAdmin() {
  const client = await createClient();
  const { data: identity, error: identityError } = await client.auth.getUser();
  if (identityError || !identity.user) throw new ApiError({ error: { code: "unauthorized", message: "Sign in to continue." } });
  const { data, error } = await client.from("reference_administrators").select("user_id").eq("user_id", identity.user.id).maybeSingle();
  if (error) throw new Error("Reference permissions could not be checked");
  if (!data) throw new ApiError({ error: { code: "unauthorized", message: "Administrator access is required." } }, 403);
  return client;
}

function toRow(fields: ReferenceFields) {
  return { food_name: fields.foodName, storage_location: fields.storageLocation, shelf_life_days: fields.days,
    source_name: fields.sourceName, source_url: fields.sourceUrl, source_accessed_on: fields.sourceAccessedOn,
    assumptions: fields.assumptions, active: fields.active };
}

export async function listReferences() {
  const client = await requireReferenceAdmin();
  const { data, error } = await client.from("shelf_life_references").select(columns).order("food_name").limit(1000);
  if (error) throw new Error("References could not be loaded");
  return { references: z.array(rowSchema).parse(data).map(referenceFromRow) };
}

export async function createReference(fields: ReferenceFields) {
  const client = await requireReferenceAdmin();
  const { data, error } = await client.from("shelf_life_references").insert(toRow(fields)).select(columns).single();
  if (error?.code === "23505") throw new ApiError({ error: { code: "conflict", message: "An active reference already exists for that food and location." } });
  if (error) throw new Error("Reference could not be created");
  return { reference: referenceFromRow(data) };
}

export async function updateReference({ id, expectedVersion, fields }: { id: string; expectedVersion: number; fields: ReferenceFields }) {
  const client = await requireReferenceAdmin();
  const { data, error } = await client.from("shelf_life_references").update({ ...toRow(fields), version: expectedVersion + 1 })
    .eq("reference_id", id).eq("version", expectedVersion).select(columns).maybeSingle();
  if (error?.code === "23505") throw new ApiError({ error: { code: "conflict", message: "An active reference already exists for that food and location." } });
  if (error) throw new Error("Reference could not be updated");
  if (!data) throw new ApiError({ error: { code: "conflict", message: "This reference changed. Reload before saving." } });
  return { reference: referenceFromRow(data) };
}
