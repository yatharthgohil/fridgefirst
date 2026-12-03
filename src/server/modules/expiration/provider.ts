import "server-only";
import type { VisionOutput } from "@/contracts/scans";
import { createExpirationEstimator } from "./provider-client";

export async function estimateGroceryExpirations(items: VisionOutput["items"]) {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey || items.length === 0) return [];
  try {
    return await createExpirationEstimator({
      apiKey, model: process.env.EXPIRATION_MODEL?.trim() || "gpt-5.4-nano",
    })(items.map(({ name, storageLocation }) => ({ name, storageLocation })));
  } catch {
    console.error("Expiration estimation failed", { code: "expiration_provider" });
    return [];
  }
}
