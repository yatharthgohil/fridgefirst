import { z } from "zod";
import { scanSchema } from "@/contracts/scans";

export const accountScansSchema = z.strictObject({ scans: z.array(scanSchema).max(100) });
export const accountDeleteSchema = z.strictObject({ confirmation: z.literal("DELETE MY ACCOUNT") });
export const deletedAccountSchema = z.strictObject({ deleted: z.literal(true) });

export function ownedStoragePath(owner: string, path: string): boolean {
  return path.startsWith(`${owner}/`) && path.split("/").every((part) => part.length > 0 && part !== "." && part !== "..");
}
