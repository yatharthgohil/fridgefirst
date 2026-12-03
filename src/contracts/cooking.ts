import { z } from "zod";
import { calendarDateSchema, positiveQuantitySchema, quantitySchema, timestampSchema, unitSchema } from "./common";
import { persistedPantryItemSchema, versionSchema } from "./pantry";
import { inventoryHistoryEntrySchema } from "./inventory";

export const foodIdSchema = z.enum(["spinach", "tomato", "cucumber", "carrot", "bell_pepper", "broccoli", "onion", "garlic", "lemon", "olive_oil", "salt", "black_pepper", "cooked_chickpeas", "cooked_black_beans", "cooked_rice", "dry_pasta", "feta", "plain_yogurt", "egg", "tofu", "peanut", "sesame"]);
export const dietSchema = z.enum(["vegetarian", "vegan", "gluten_free", "dairy_free"]);
export const allergenSchema = z.enum(["milk", "egg", "fish", "shellfish", "tree_nut", "peanut", "wheat", "soy", "sesame"]);
export const equipmentSchema = z.enum(["knife", "board", "bowl", "pot", "stovetop", "pan", "fridge", "microwave"]);
const distinct = <T>(values: T[]) => new Set(values).size === values.length;
export const cookingConstraintsSchema = z.strictObject({
  servings: z.number().int().min(1).max(6), maxMinutes: z.number().int().min(5).max(180),
  diets: z.array(dietSchema).max(4).refine(distinct), allergies: z.array(allergenSchema).max(9).refine(distinct),
  excludedFoods: z.array(z.string().trim().min(1).max(100)).max(20),
  equipment: z.array(equipmentSchema).min(1).max(9).refine(distinct),
});
export const ingredientRequirementSchema = z.strictObject({ foodId: foodIdSchema, amount: positiveQuantitySchema, unit: unitSchema });
export const catalogRecipeDraftSchema = z.strictObject({
  template: z.enum(["chickpea_salad", "rice_bowl", "pasta_vegetables"]),
  servings: z.number().int().min(1).max(6),
  ingredients: z.array(ingredientRequirementSchema).min(2).max(20).refine((rows) => distinct(rows.map((row) => row.foodId)), "List each food once"),
});

export const scheduledStepSchema = z.strictObject({
  id: z.string().min(1).max(40), instruction: z.string().min(1).max(1000),
  startSeconds: z.number().int().min(0).max(86400), durationSeconds: z.number().int().positive().max(10800),
  attention: z.enum(["active", "inactive"]), equipment: z.array(equipmentSchema).max(9),
  dependsOn: z.array(z.string().min(1).max(40)).max(40),
});
export const ingredientClassificationSchema = z.strictObject({
  allergens: z.array(allergenSchema).max(9).refine(distinct),
  animal: z.boolean(), meatOrFish: z.boolean(), uncertain: z.boolean(),
});
export const estimatedNutritionSchema = z.strictObject({
  kind: z.literal("ai_estimate"), basis: z.literal("per_serving"),
  calories: z.number().min(150).max(3000), proteinG: z.number().min(0).max(250),
  carbsG: z.number().min(0).max(500), fatG: z.number().min(0).max(250),
  assumptions: z.array(z.string().min(1).max(500)).min(1).max(12),
});
const generatedMetadata = {
  title: z.string().trim().min(3).max(120), cuisine: z.string().trim().min(1).max(100),
  adaptation: z.string().trim().max(500), description: z.string().trim().min(1).max(500),
  servings: z.number().int().min(1).max(6), nutrition: estimatedNutritionSchema,
};
const generatedTaskSchema = scheduledStepSchema.omit({ startSeconds: true }).extend({
  ingredientRefs: z.array(z.string().min(1).max(40)).max(20).refine(distinct),
});
export const generatedIngredientSchema = z.strictObject({
  foodId: z.uuid(), pantryItemId: z.uuid(), name: z.string().trim().min(1).max(200),
  amount: positiveQuantitySchema, unit: unitSchema, classification: ingredientClassificationSchema,
});
export const generatedRecipeDraftSchema = z.strictObject({
  template: z.literal("generated"), ...generatedMetadata,
  ingredients: z.array(generatedIngredientSchema).min(2).max(20)
    .refine((rows) => distinct(rows.map((row) => row.pantryItemId)), "List each pantry row once"),
  tasks: z.array(generatedTaskSchema).min(1).max(40),
});
export const recipeDraftSchema = z.discriminatedUnion("template", [catalogRecipeDraftSchema, generatedRecipeDraftSchema]);
export const providerRecipesSchema = z.strictObject({ drafts: z.array(recipeDraftSchema).max(3) });
export const generatedProposalSchema = z.strictObject({
  ...generatedMetadata,
  ingredients: z.array(z.strictObject({
    itemRef: z.string().regex(/^p[1-9][0-9]*$/), amount: positiveQuantitySchema,
    unit: unitSchema, classification: ingredientClassificationSchema,
  })).min(2).max(20).refine((rows) => distinct(rows.map((row) => row.itemRef)), "List each pantry row once"),
  tasks: z.array(generatedTaskSchema.omit({ attention: true })).min(1).max(40),
});
export const generatedProposalsSchema = z.strictObject({ drafts: z.array(generatedProposalSchema).max(3) });
export const timelineSchema = z.strictObject({
  steps: z.array(scheduledStepSchema).min(1).max(40),
  cleanup: z.array(z.strictObject({ instruction: z.string().min(1).max(500), startSeconds: z.number().int().nonnegative(), durationSeconds: z.number().int().positive() })).max(20),
  totalSeconds: z.number().int().positive().max(10800),
});
export const recipeDocumentSchema = z.strictObject({
  id: z.uuid(), schemaVersion: z.literal(1), title: z.string().min(1).max(120), description: z.string().max(500),
  constraints: cookingConstraintsSchema, draft: recipeDraftSchema,
  ingredients: z.array(z.union([ingredientRequirementSchema.extend({ name: z.string().min(1).max(200) }), generatedIngredientSchema])).min(2).max(20),
  timeline: timelineSchema, createdAt: timestampSchema,
});
export const ingredientMatchSchema = z.strictObject({
  foodId: z.union([foodIdSchema, z.uuid()]), name: z.string(), requiredAmount: positiveQuantitySchema, unit: unitSchema,
  missingAmount: quantitySchema,
  allocations: z.array(z.strictObject({ itemId: z.uuid(), amount: positiveQuantitySchema, unit: unitSchema, expectedVersion: versionSchema })).max(100),
});
export const recipeSchema = recipeDocumentSchema.extend({
  matches: z.array(ingredientMatchSchema).max(20), asOfDate: calendarDateSchema,
  rank: z.strictObject({ urgency: z.number().min(0).max(1), coverage: z.number().min(0).max(1), timeFit: z.number().min(0).max(1), score: z.number().min(0).max(1) }),
});
export const recipeListSchema = z.strictObject({ recipes: z.array(recipeSchema).max(100) });
export const recipeResponseSchema = z.strictObject({ recipe: recipeSchema });
export const generateRecipesRequestSchema = z.strictObject({ requestId: z.uuid(), constraints: cookingConstraintsSchema });
export const startCookingRequestSchema = z.strictObject({ requestId: z.uuid(), recipeId: z.uuid() });
const sessionBaseSchema = z.strictObject({ id: z.uuid(), recipe: recipeDocumentSchema, startedAt: timestampSchema });
export const cookingSessionSchema = z.discriminatedUnion("status", [
  sessionBaseSchema.extend({ status: z.literal("cooking") }),
  sessionBaseSchema.extend({ status: z.literal("completed"), completedAt: timestampSchema }),
]);
export const sessionResponseSchema = z.strictObject({ session: cookingSessionSchema, replayed: z.boolean() });
export const sessionListSchema = z.strictObject({ sessions: z.array(cookingSessionSchema).max(100) });
export const deductionReviewSchema = z.strictObject({
  id: z.uuid(), sessionId: z.uuid(),
  lines: z.array(z.strictObject({
    item: z.strictObject({ id: z.uuid(), name: z.string(), quantity: quantitySchema, unit: unitSchema, version: versionSchema }),
    suggestedAmount: positiveQuantitySchema,
  })).max(100),
  missing: z.array(ingredientMatchSchema).max(20),
});
export const reviewResponseSchema = z.strictObject({ review: deductionReviewSchema });
export const confirmCookingRequestSchema = z.strictObject({
  requestId: z.uuid(), reviewId: z.uuid(),
  deductions: z.array(z.strictObject({ itemId: z.uuid(), amount: quantitySchema })).max(100)
    .refine((rows) => distinct(rows.map((row) => row.itemId)), "List each pantry row once"),
});
export const completionResponseSchema = z.strictObject({
  session: cookingSessionSchema, items: z.array(persistedPantryItemSchema).max(100),
  entries: z.array(inventoryHistoryEntrySchema).max(100), replayed: z.boolean(),
});
export type FoodId = z.infer<typeof foodIdSchema>;
export type CookingConstraints = z.infer<typeof cookingConstraintsSchema>;
export type CatalogRecipeDraft = z.infer<typeof catalogRecipeDraftSchema>;
export type GeneratedRecipeDraft = z.infer<typeof generatedRecipeDraftSchema>;
export type GeneratedProposal = z.infer<typeof generatedProposalSchema>;
export type RecipeDraft = z.infer<typeof recipeDraftSchema>;
export type RecipeDocument = z.infer<typeof recipeDocumentSchema>;
export type RankedRecipe = z.infer<typeof recipeSchema>;
export type Timeline = z.infer<typeof timelineSchema>;
export type ScheduledStep = z.infer<typeof scheduledStepSchema>;
export type IngredientMatch = z.infer<typeof ingredientMatchSchema>;
export type CookingSession = z.infer<typeof cookingSessionSchema>;
export type DeductionReview = z.infer<typeof deductionReviewSchema>;
export type GenerateRecipesRequest = z.infer<typeof generateRecipesRequestSchema>;
export type ConfirmCookingRequest = z.infer<typeof confirmCookingRequestSchema>;
