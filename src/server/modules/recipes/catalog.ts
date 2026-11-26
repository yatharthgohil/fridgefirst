import {
  cookingConstraintsSchema,
  type CookingConstraints,
  type FoodId,
  type RecipeDraft,
} from "@/contracts/cooking";
import type { PantryItem } from "@/contracts/pantry";
import {
  buildRecipe,
  foodCatalog,
  parseRecipeConstraints,
  recipeTemplates,
} from "./policy";

const templates: RecipeDraft["template"][] = [
  "chickpea_salad",
  "rice_bowl",
  "pasta_vegetables",
];
const normalize = (name: string) =>
  name.trim().toLowerCase().replace(/\s+/g, " ");

export function catalogDrafts({
  constraints: input,
  pantry,
}: {
  constraints: CookingConstraints;
  pantry: readonly PantryItem[];
}): RecipeDraft[] {
  const constraints = parseRecipeConstraints(
    cookingConstraintsSchema.parse(input),
  );
  const drafts: RecipeDraft[] = [];
  for (const template of templates) {
    const definition = recipeTemplates[template];
    const present = definition.vegetables.filter((foodId) =>
      pantry.some(
        (item) =>
          item.status === "active" &&
          item.quantity > 0 &&
          foodCatalog[foodId].aliases.includes(normalize(item.name)),
      ),
    );
    const vegetables: readonly FoodId[] = present.length
      ? present.slice(0, 2)
      : ["tomato"];
    const draft: RecipeDraft = {
      template,
      servings: constraints.servings,
      ingredients: [
        {
          foodId: definition.base,
          amount:
            (template === "pasta_vegetables" ? 75 : 150) * constraints.servings,
          unit: "g",
        },
        ...vegetables.map(
          (foodId) =>
            ({
              foodId,
              amount: (100 * constraints.servings) / vegetables.length,
              unit: "g",
            }) satisfies RecipeDraft["ingredients"][number],
        ),
      ],
    };
    try {
      buildRecipe({
        draft,
        constraints,
        id: "00000000-0000-4000-8000-000000000001",
        createdAt: "2026-01-01T00:00:00Z",
      });
      drafts.push(draft);
    } catch {
      continue;
    }
  }
  return drafts;
}
