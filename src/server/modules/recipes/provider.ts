import "server-only";
import type { CookingConstraints, RecipeDraft } from "@/contracts/cooking";
import type { PantryItem } from "@/contracts/pantry";
import { createRecipeGenerator } from "./provider-client";

export async function generateDrafts(input: {
  constraints: CookingConstraints;
  pantry: readonly PantryItem[];
}): Promise<RecipeDraft[]> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  const model = process.env.RECIPE_MODEL?.trim();
  if (!apiKey || !model)
    throw new Error(
      "Recipe generation is not configured. Contact the app owner.",
    );
  return createRecipeGenerator({ apiKey, model })(input);
}
