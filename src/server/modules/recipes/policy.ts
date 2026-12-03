import { calendarDateSchema } from "@/contracts/common";
import {
  cookingConstraintsSchema,
  foodIdSchema,
  recipeDraftSchema,
  recipeDocumentSchema,
  recipeSchema,
  deductionReviewSchema,
  type CookingConstraints,
  type RecipeDraft,
  type CatalogRecipeDraft,
  type GeneratedRecipeDraft,
  type RecipeDocument,
  type RankedRecipe,
  type DeductionReview,
  type FoodId,
  type IngredientMatch,
} from "@/contracts/cooking";
import { pantryItemSchema, type PantryItem } from "@/contracts/pantry";
import {
  compareBySoonestExpiration,
  expirationUrgency,
} from "@/server/modules/expiration/policy";
import { buildPlan, type PlanTask } from "@/server/modules/cooking/plan";

type Food = {
  name: string;
  aliases: readonly string[];
  allergens: readonly CookingConstraints["allergies"][number][];
  animal: boolean;
  units: readonly RecipeDraft["ingredients"][number]["unit"][];
};
const vegetableUnits = [
  "g",
  "kg",
  "cup",
  "item",
  "bunch",
  "head",
] satisfies Food["units"];
const plant = (
  name: string,
  aliases: string[],
  units: Food["units"] = vegetableUnits,
): Food => ({ name, aliases, units, allergens: [], animal: false });
export const foodCatalog: Readonly<Record<FoodId, Food>> = {
  spinach: plant("Spinach", ["spinach", "baby spinach"]),
  tomato: plant("Tomato", ["tomato", "tomatoes", "cherry tomatoes"]),
  cucumber: plant("Cucumber", ["cucumber", "cucumbers"]),
  carrot: plant("Carrot", ["carrot", "carrots"]),
  bell_pepper: plant("Bell pepper", [
    "bell pepper",
    "bell peppers",
    "red bell pepper",
    "green bell pepper",
    "yellow bell pepper",
  ]),
  broccoli: plant("Broccoli", ["broccoli"]),
  onion: plant("Onion", ["onion", "onions", "red onion", "yellow onion"]),
  garlic: plant(
    "Garlic",
    ["garlic", "garlic cloves"],
    ["g", "kg", "item", "tsp", "tbsp"],
  ),
  lemon: plant(
    "Lemon",
    ["lemon", "lemons"],
    ["g", "item", "tbsp", "tsp", "mL"],
  ),
  olive_oil: plant(
    "Olive oil",
    ["olive oil", "extra virgin olive oil"],
    ["mL", "L", "tsp", "tbsp", "cup"],
  ),
  salt: plant("Salt", ["salt", "table salt", "sea salt"], ["g", "tsp", "tbsp"]),
  black_pepper: plant(
    "Black pepper",
    ["black pepper", "ground black pepper"],
    ["g", "tsp", "tbsp"],
  ),
  cooked_chickpeas: plant(
    "Cooked chickpeas",
    ["cooked chickpeas", "canned chickpeas", "cooked garbanzo beans"],
    ["g", "kg", "cup", "can", "portion"],
  ),
  cooked_black_beans: plant(
    "Cooked black beans",
    ["cooked black beans", "canned black beans"],
    ["g", "kg", "cup", "can", "portion"],
  ),
  cooked_rice: plant(
    "Cooked rice",
    ["cooked rice", "cooked white rice", "cooked brown rice"],
    ["g", "kg", "cup", "portion"],
  ),
  dry_pasta: {
    ...plant(
      "Dry pasta",
      ["dry pasta", "uncooked pasta", "dried pasta"],
      ["g", "kg", "cup"],
    ),
    allergens: ["wheat", "egg"],
  },
  feta: {
    ...plant("Feta", ["feta", "feta cheese"], ["g", "kg", "cup"]),
    animal: true,
    allergens: ["milk"],
  },
  plain_yogurt: {
    ...plant(
      "Plain yogurt",
      ["plain yogurt", "plain yoghurt"],
      ["g", "kg", "cup", "tbsp"],
    ),
    animal: true,
    allergens: ["milk"],
  },
  egg: {
    ...plant("Egg", ["egg", "eggs"], ["item", "g"]),
    animal: true,
    allergens: ["egg"],
  },
  tofu: {
    ...plant("Tofu", ["tofu", "plain tofu"], ["g", "kg"]),
    allergens: ["soy"],
  },
  peanut: {
    ...plant("Peanut", ["peanut", "peanuts"], ["g", "kg", "cup"]),
    allergens: ["peanut"],
  },
  sesame: {
    ...plant("Sesame", ["sesame", "sesame seeds"], ["g", "tsp", "tbsp"]),
    allergens: ["sesame"],
  },
};
const saladVegetables: readonly FoodId[] = [
  "spinach",
  "tomato",
  "cucumber",
  "carrot",
  "bell_pepper",
];
const cookedVegetables: readonly FoodId[] = [
  "spinach",
  "tomato",
  "carrot",
  "bell_pepper",
  "broccoli",
  "onion",
];
type Template = {
  title: string;
  base: FoodId;
  vegetables: readonly FoodId[];
  extras: readonly FoodId[];
  equipment: CookingConstraints["equipment"];
};
export const recipeTemplates: Readonly<
  Record<CatalogRecipeDraft["template"], Template>
> = {
  chickpea_salad: {
    title: "Chickpea salad",
    base: "cooked_chickpeas",
    vegetables: saladVegetables,
    extras: ["lemon", "olive_oil", "salt", "black_pepper", "feta"],
    equipment: ["knife", "board", "bowl", "fridge"],
  },
  rice_bowl: {
    title: "Vegetable rice bowl",
    base: "cooked_rice",
    vegetables: cookedVegetables,
    extras: [
      "garlic",
      "lemon",
      "olive_oil",
      "salt",
      "black_pepper",
      "feta",
      "cooked_chickpeas",
      "cooked_black_beans",
    ],
    equipment: ["knife", "board", "bowl", "pan", "stovetop", "microwave"],
  },
  pasta_vegetables: {
    title: "Vegetable pasta",
    base: "dry_pasta",
    vegetables: cookedVegetables,
    extras: ["garlic", "olive_oil", "salt", "black_pepper", "feta"],
    equipment: ["knife", "board", "bowl", "pot", "pan", "stovetop"],
  },
};
const normalize = (name: string) =>
  name.trim().toLowerCase().replace(/\s+/g, " ");
export function identify(name: string): FoodId | undefined {
  const normalized = normalize(name);
  return foodIdSchema.options.find(
    (id) => id === normalized || foodCatalog[id].aliases.includes(normalized),
  );
}

export function parseRecipeConstraints(input: unknown): CookingConstraints {
  const constraints = cookingConstraintsSchema.parse(input);
  return constraints;
}

function renderTasks(draft: CatalogRecipeDraft): PlanTask[] {
  const template = recipeTemplates[draft.template];
  const list = (ids: readonly FoodId[]) =>
    draft.ingredients
      .filter((row) => ids.includes(row.foodId))
      .map(
        (row) =>
          `${row.amount} ${row.unit} ${foodCatalog[row.foodId].name.toLowerCase()}`,
      )
      .join(", ");
  const base = list([template.base]);
  const vegetables = list(template.vegetables);
  const extras = list(template.extras);
  const task = (
    id: string,
    instruction: string,
    durationSeconds: number,
    equipment: PlanTask["equipment"],
    dependsOn: string[],
    attention: PlanTask["attention"] = "active",
  ): PlanTask => ({
    id,
    instruction,
    durationSeconds,
    equipment,
    dependsOn,
    attention,
  });
  if (draft.template === "chickpea_salad")
    return [
      task(
        "01-base",
        `Measure and drain ${base} into a bowl. Use ready-to-eat cooked chickpeas.`,
        180,
        ["bowl"],
        [],
      ),
      task(
        "02-chill",
        "Cover the chickpeas and keep them refrigerated in the fridge for 10 minutes. Leave them in the fridge until assembly.",
        600,
        ["fridge"],
        ["01-base"],
        "inactive",
      ),
      task(
        "03-vegetables",
        `Wash and chop ${vegetables}.`,
        240,
        ["knife", "board"],
        [],
      ),
      task(
        "04-assemble",
        `Remove the chickpeas from the fridge. Combine with the prepared vegetables${extras ? ` and ${extras}` : ""}. Serve promptly.`,
        120,
        ["bowl"],
        ["02-chill", "03-vegetables"],
      ),
    ];
  const prep = task(
    "01-vegetables",
    `Wash and chop ${vegetables}${draft.ingredients.some((row) => row.foodId === "garlic") ? ` and ${list(["garlic"])}` : ""}.`,
    240,
    ["knife", "board"],
    [],
  );
  const cook = task(
    "03-vegetables",
    `Cook the prepared vegetables in a pan, stirring and attending throughout, until tender.${extras ? ` Use ${list(template.extras.filter((id) => id !== "garlic")) || "the prepared garlic"} as listed.` : ""}`,
    480,
    ["pan", "stovetop"],
    ["01-vegetables"],
  );
  if (draft.template === "rice_bowl")
    return [
      prep,
      task(
        "02-rice",
        `Microwave ${base} in a microwave-safe bowl until steaming hot throughout. Attend heating and stir carefully. Only use safely refrigerated cooked rice; do not reheat more than once.`,
        300,
        ["microwave", "bowl"],
        [],
      ),
      cook,
      task(
        "04-assemble",
        "Combine the hot rice and cooked vegetables in the bowl. Serve immediately.",
        120,
        ["bowl"],
        ["02-rice", "03-vegetables"],
      ),
    ];
  return [
    prep,
    task(
      "02-pasta",
      `Boil ${base} in water in a pot until cooked through, following the package timing. Attend the stovetop throughout and drain carefully. This plan reserves 15 minutes; reject this recipe if the package requires longer.`,
      900,
      ["pot", "stovetop"],
      [],
    ),
    cook,
    task(
      "04-assemble",
      "Combine the drained pasta and cooked vegetables in a bowl. Serve promptly.",
      120,
      ["bowl"],
      ["02-pasta", "03-vegetables"],
    ),
  ];
}

export function buildRecipe({
  draft: input,
  constraints: inputConstraints,
  id,
  createdAt,
}: {
  draft: RecipeDraft;
  constraints: CookingConstraints;
  id: string;
  createdAt: string;
}): RecipeDocument {
  const draft = recipeDraftSchema.parse(input);
  const constraints = parseRecipeConstraints(inputConstraints);
  if (draft.servings !== constraints.servings)
    throw new Error("Recipe servings must match the requested servings.");
  if (draft.template === "generated") return buildGeneratedRecipe({draft, constraints, id, createdAt});
  const excluded = constraints.excludedFoods.map(identify);
  const template = recipeTemplates[draft.template];
  if (
    !draft.ingredients.some((row) => row.foodId === template.base) ||
    !draft.ingredients.some((row) => template.vegetables.includes(row.foodId))
  )
    throw new Error(
      "Recipe requires its reviewed base and supported vegetables.",
    );
  for (const row of draft.ingredients) {
    const food = foodCatalog[row.foodId];
    if (
      ![template.base, ...template.vegetables, ...template.extras].includes(
        row.foodId,
      )
    )
      throw new Error("Food is not supported by this template.");
    if (!food.units.includes(row.unit))
      throw new Error("Food quantity uses an unsupported unit.");
    if (
      excluded.includes(row.foodId) ||
      constraints.allergies.some((allergy) =>
        food.allergens.includes(allergy),
      ) ||
      (constraints.diets.includes("vegan") && food.animal) ||
      (constraints.diets.includes("dairy_free") &&
        food.allergens.includes("milk")) ||
      (constraints.diets.includes("gluten_free") &&
        food.allergens.includes("wheat"))
    )
      throw new Error("Recipe violates a diet, allergy, or food exclusion.");
  }
  if (template.equipment.some((item) => !constraints.equipment.includes(item)))
    throw new Error("Recipe requires unavailable equipment.");
  return recipeDocumentSchema.parse({
    id,
    schemaVersion: 1,
    title: template.title,
    description: draft.template === "chickpea_salad"
      ? "Cool, crisp vegetables and chickpeas for a fresh, simple meal."
      : draft.template === "rice_bowl"
      ? "Warm rice and tender vegetables for an easy, comforting meal."
      : "Pasta tossed with tender vegetables, made for a relaxed evening.",
    constraints,
    draft,
    ingredients: draft.ingredients.map((row) => ({
      ...row,
      name: foodCatalog[row.foodId].name,
    })),
    timeline: buildPlan({
      tasks: renderTasks(draft),
      maxMinutes: constraints.maxMinutes,
    }),
    createdAt,
  });
}

function buildGeneratedRecipe({draft, constraints, id, createdAt}: {
  draft: GeneratedRecipeDraft; constraints: CookingConstraints; id: string; createdAt: string;
}): RecipeDocument {
  const refs = new Set(draft.ingredients.map((row) => row.foodId));
  const used = new Set(draft.tasks.flatMap((task) => task.ingredientRefs));
  if (draft.ingredients.some((row) => row.foodId !== row.pantryItemId) ||
      [...used].some((ref) => !refs.has(ref)) || [...refs].some((ref) => !used.has(ref)))
    throw new Error("Recipe tasks must use every listed ingredient and only declared ingredients.");
  for (const row of draft.ingredients) {
    const knownId = identify(row.name);
    const known = knownId ? foodCatalog[knownId] : undefined;
    const classification = known ? {
      allergens: known.allergens, animal: known.animal, meatOrFish: false, uncertain: false,
    } : row.classification;
    const restricted = constraints.diets.length > 0 || constraints.allergies.length > 0;
    const fishOrShellfish = classification.allergens.some((allergen) => allergen === "fish" || allergen === "shellfish");
    const animalAllergen = fishOrShellfish || classification.allergens.some((allergen) => allergen === "milk" || allergen === "egg");
    if ((!known && classification.uncertain && restricted) ||
        constraints.excludedFoods.some((name) => normalize(name) === normalize(row.name) ||
          (knownId !== undefined && identify(name) === knownId)) ||
        constraints.allergies.some((allergen) => classification.allergens.includes(allergen)) ||
        (constraints.diets.includes("vegan") && (classification.animal || classification.meatOrFish || animalAllergen)) ||
        (constraints.diets.includes("vegetarian") && (classification.meatOrFish || fishOrShellfish)) ||
        (constraints.diets.includes("dairy_free") && classification.allergens.includes("milk")) ||
        (constraints.diets.includes("gluten_free") && classification.allergens.includes("wheat")))
      throw new Error("Recipe violates a diet, allergy, or food exclusion, or its classification is uncertain.");
  }
  if (draft.tasks.some((task) => task.equipment.some((item) => !constraints.equipment.includes(item))))
    throw new Error("Recipe requires unavailable equipment.");
  return recipeDocumentSchema.parse({
    id, schemaVersion: 1, title: draft.title, description: draft.description, constraints, draft,
    ingredients: draft.ingredients,
    timeline: buildPlan({
      tasks: draft.tasks.map((task) => ({
        id: task.id, instruction: task.instruction, durationSeconds: task.durationSeconds,
        attention: task.attention, equipment: task.equipment, dependsOn: task.dependsOn,
      })),
      maxMinutes: constraints.maxMinutes,
    }),
    createdAt,
  });
}

export function projectRecipe({
  document: input,
  pantry,
  asOfDate: inputDate,
}: {
  document: RecipeDocument;
  pantry: readonly PantryItem[];
  asOfDate: string;
}): RankedRecipe {
  const stored = recipeDocumentSchema.parse(input);
  const document = buildRecipe({
    draft: stored.draft,
    constraints: stored.constraints,
    id: stored.id,
    createdAt: stored.createdAt,
  });
  const asOfDate = calendarDateSchema.parse(inputDate);
  const items = pantry.map((item) => pantryItemSchema.parse(item));
  if (new Set(items.map((item) => item.id)).size !== items.length)
    throw new Error("Pantry item IDs must be unique.");
  const available = items
    .filter(
      (item) =>
        item.status === "active" &&
        item.quantity > 0 &&
        (!item.expiration.date || item.expiration.date >= asOfDate),
    )
    .sort(compareBySoonestExpiration);
  const remaining = new Map(
    available.map((item) => [item.id, Math.round(item.quantity * 1000)]),
  );
  let coverage = 0;
  let urgency = 0;
  const matches: IngredientMatch[] = document.ingredients.map((ingredient) => {
    let needed = Math.round(ingredient.amount * 1000);
    let urgentCoverage = 0;
    const allocations: IngredientMatch["allocations"] = [];
    for (const item of available) {
      if (
        ("pantryItemId" in ingredient
          ? item.id !== ingredient.pantryItemId || normalize(item.name) !== normalize(ingredient.name)
          : identify(item.name) !== ingredient.foodId) ||
        item.unit !== ingredient.unit
      )
        continue;
      const amount = Math.min(needed, remaining.get(item.id) ?? 0);
      if (amount <= 0) continue;
      remaining.set(item.id, (remaining.get(item.id) ?? 0) - amount);
      needed -= amount;
      const urgency = expirationUrgency(item.expiration, asOfDate);
      const weight =
        urgency.kind === "critical" ? 1 : urgency.kind === "soon" ? 0.5 : 0;
      urgentCoverage += amount * weight;
      allocations.push({
        itemId: item.id,
        amount: amount / 1000,
        unit: item.unit,
        expectedVersion: item.version,
      });
    }
    const required = Math.round(ingredient.amount * 1000);
    coverage += (required - needed) / required;
    urgency += urgentCoverage / required;
    return {
      foodId: ingredient.foodId,
      name: ingredient.name,
      requiredAmount: ingredient.amount,
      unit: ingredient.unit,
      missingAmount: needed / 1000,
      allocations,
    };
  });
  coverage /= matches.length;
  urgency /= matches.length;
  const timeFit = Math.max(
    0,
    1 - document.timeline.totalSeconds / (document.constraints.maxMinutes * 60),
  );
  return recipeSchema.parse({
    ...document,
    matches,
    asOfDate,
    rank: {
      coverage,
      urgency,
      timeFit,
      score: 0.5 * urgency + 0.3 * coverage + 0.2 * timeFit,
    },
  });
}

export function availableRecipes({
  documents,
  pantry,
  asOfDate,
}: {
  documents: readonly RecipeDocument[];
  pantry: readonly PantryItem[];
  asOfDate: string;
}): RankedRecipe[] {
  const today = calendarDateSchema.parse(asOfDate);
  const priorityByItem = new Map<string, number>();
  for (const item of pantry) {
    if (item.status !== "active" || item.quantity <= 0) continue;
    const urgency = expirationUrgency(item.expiration, today);
    if (urgency.kind === "critical" || urgency.kind === "soon")
      priorityByItem.set(item.id, urgency.daysRemaining);
  }
  return documents
    .map((document) => projectRecipe({ document, pantry, asOfDate }))
    .filter((recipe) => recipe.matches.every((match) => match.missingAmount === 0))
    .map((recipe) => ({
      recipe,
      earliestDue: recipe.matches.reduce(
        (earliest, match) => match.allocations.reduce(
          (due, allocation) => Math.min(due, priorityByItem.get(allocation.itemId) ?? 5),
          earliest,
        ),
        5,
      ),
    }))
    .sort((a, b) => a.earliestDue - b.earliestDue ||
      b.recipe.rank.score - a.recipe.rank.score || a.recipe.id.localeCompare(b.recipe.id))
    .map(({ recipe }) => recipe);
}

export function buildDeductionReview({
  sessionId,
  reviewId,
  recipe,
  pantry,
  asOfDate,
}: {
  sessionId: string;
  reviewId: string;
  recipe: RecipeDocument;
  pantry: readonly PantryItem[];
  asOfDate: string;
}): DeductionReview {
  const projected = projectRecipe({ document: recipe, pantry, asOfDate });
  const amounts = new Map<string, number>();
  for (const match of projected.matches)
    for (const allocation of match.allocations)
      amounts.set(
        allocation.itemId,
        (amounts.get(allocation.itemId) ?? 0) +
          Math.round(allocation.amount * 1000),
      );
  return deductionReviewSchema.parse({
    id: reviewId,
    sessionId,
    lines: [...amounts].map(([id, amount]) => {
      const item = pantry.find((row) => row.id === id);
      if (!item) throw new Error("Allocated pantry row is unavailable.");
      return {
        item: {
          id,
          name: item.name,
          quantity: item.quantity,
          unit: item.unit,
          version: item.version,
        },
        suggestedAmount: amount / 1000,
      };
    }),
    missing: projected.matches.filter((match) => match.missingAmount > 0),
  });
}
