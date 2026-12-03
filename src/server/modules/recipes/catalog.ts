import type {
  CookingConstraints,
  FoodId,
  CatalogRecipeDraft,
} from "@/contracts/cooking";
import { calendarDateSchema } from "@/contracts/common";
import type { PantryItem } from "@/contracts/pantry";
import {
  availableRecipes,
  buildRecipe,
  parseRecipeConstraints,
  recipeTemplates,
} from "./policy";

type Portion = Pick<CatalogRecipeDraft["ingredients"][number], "amount" | "unit">;
const vegetables = (cups: number, items?: number): Portion[] => [
  { amount: 100, unit: "g" },
  { amount: 0.1, unit: "kg" },
  { amount: cups, unit: "cup" },
  ...(items === undefined
    ? []
    : [{ amount: items, unit: "item" } satisfies Portion]),
];
const portions: Partial<Record<FoodId, readonly Portion[]>> = {
  cooked_chickpeas: [
    { amount: 150, unit: "g" },
    { amount: 0.15, unit: "kg" },
    { amount: 0.75, unit: "cup" },
  ],
  cooked_rice: [
    { amount: 150, unit: "g" },
    { amount: 0.15, unit: "kg" },
    { amount: 0.75, unit: "cup" },
  ],
  dry_pasta: [
    { amount: 75, unit: "g" },
    { amount: 0.075, unit: "kg" },
    { amount: 0.75, unit: "cup" },
  ],
  spinach: vegetables(3),
  tomato: vegetables(0.75, 1),
  cucumber: vegetables(1, 0.5),
  carrot: vegetables(0.75, 1),
  bell_pepper: vegetables(0.75, 1),
  broccoli: vegetables(1),
  onion: vegetables(0.75, 0.5),
};
const templates: CatalogRecipeDraft["template"][] = [
  "chickpea_salad",
  "rice_bowl",
  "pasta_vegetables",
];

export function catalogDrafts({
  constraints: input,
  pantry,
  asOfDate: inputDate,
}: {
  constraints: CookingConstraints;
  pantry: readonly PantryItem[];
  asOfDate: string;
}): CatalogRecipeDraft[] {
  const constraints = parseRecipeConstraints(input);
  const asOfDate = calendarDateSchema.parse(inputDate);
  const drafts: CatalogRecipeDraft[] = [];
  const units = new Set(pantry.map((item) => item.unit));
  for (const template of templates) {
    const definition = recipeTemplates[template];
    const choices = definition.vegetables.flatMap((foodId) =>
      (portions[foodId] ?? [])
        .filter((portion) => units.has(portion.unit))
        .map((portion) => ({ foodId, ...portion })),
    );
    const ingredientSets: CatalogRecipeDraft["ingredients"][] = [];
    for (const [index, first] of choices.entries()) {
      for (const second of choices.slice(index + 1)) {
        if (first.foodId === second.foodId) continue;
        ingredientSets.push(
          [first, second].map((row) => ({
            ...row,
            amount: (row.amount * constraints.servings) / 2,
          })),
        );
      }
    }
    ingredientSets.push(
      ...choices.map((row) => [{
        ...row,
        amount: row.amount * constraints.servings,
      }]),
    );
    let selected: CatalogRecipeDraft | undefined;
    const bases = (portions[definition.base] ?? []).filter((portion) =>
      units.has(portion.unit),
    );
    for (const base of bases) {
      for (const ingredients of ingredientSets) {
        const draft: CatalogRecipeDraft = {
          template,
          servings: constraints.servings,
          ingredients: [
            {
              foodId: definition.base,
              ...base,
              amount: base.amount * constraints.servings,
            },
            ...ingredients,
          ],
        };
        try {
          const document = buildRecipe({
            draft,
            constraints,
            id: "00000000-0000-4000-8000-000000000001",
            createdAt: "2026-01-01T00:00:00Z",
          });
          if (availableRecipes({ documents: [document], pantry, asOfDate }).length) {
            selected = draft;
            break;
          }
        } catch {
          continue;
        }
      }
      if (selected) break;
    }
    if (selected) drafts.push(selected);
  }
  return drafts;
}
