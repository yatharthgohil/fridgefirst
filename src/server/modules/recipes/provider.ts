import "server-only";
import type { CookingConstraints, RecipeDraft } from "@/contracts/cooking";
import type { PantryItem } from "@/contracts/pantry";
import { createRecipeGenerator } from "./provider-client";
import { catalogDrafts } from "./catalog";

export async function generateDrafts(input: {
  constraints: CookingConstraints;
  pantry: readonly PantryItem[];
  asOfDate: string;
}): Promise<RecipeDraft[]> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  const model = process.env.RECIPE_MODEL?.trim() || process.env.SCAN_VISION_MODEL?.trim();
  const source = process.env.RECIPE_SOURCE?.trim();
  if (source && source !== "catalog" && source !== "ai") throw new Error("Invalid recipe source configuration.");
  if (source === "catalog") return catalogDrafts(input);
  if (!apiKey || !model)
    throw new Error(
      "Recipe generation is not configured. Contact the app owner.",
    );
  if (input.pantry.length === 0) return [];
  return createRecipeGenerator({ apiKey, model })(input);
}
