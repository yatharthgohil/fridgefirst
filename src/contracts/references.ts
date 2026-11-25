import { z } from "zod";
import { calendarDateSchema, storageLocationSchema } from "./common";
import { versionSchema } from "./pantry";

export const referenceFieldsSchema = z.strictObject({
  foodName: z.string().trim().min(1).max(200),
  storageLocation: storageLocationSchema,
  days: z.number().int().min(1).max(36500),
  sourceName: z.string().trim().min(1).max(500),
  sourceUrl: z.url().max(2000).refine((value) => ["http:", "https:"].includes(new URL(value).protocol)),
  sourceAccessedOn: calendarDateSchema,
  assumptions: z.string().trim().min(1).max(4000),
  active: z.boolean(),
});
export const referenceSchema = referenceFieldsSchema.extend({ id: z.uuid(), version: versionSchema });
export const referenceListSchema = z.strictObject({ references: z.array(referenceSchema) });
export const referenceResponseSchema = z.strictObject({ reference: referenceSchema });
export const referenceUpdateSchema = z.strictObject({ expectedVersion: versionSchema, fields: referenceFieldsSchema });
export type ShelfLifeReference = z.infer<typeof referenceSchema>;
export type ReferenceFields = z.infer<typeof referenceFieldsSchema>;
