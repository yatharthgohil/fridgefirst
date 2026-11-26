import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import {
  completionResponseSchema,
  cookingSessionSchema,
  reviewResponseSchema,
  sessionListSchema,
  sessionResponseSchema,
  startCookingRequestSchema,
  type ConfirmCookingRequest,
  type CookingSession,
} from "@/contracts/cooking";
import { ApiError, rpcResult } from "@/server/api/protocol";
import { listPantry } from "@/server/modules/pantry/service";
import {
  getRecipe,
  rebuildRecipeDocument,
} from "@/server/modules/recipes/service";
import { buildDeductionReview } from "@/server/modules/recipes/policy";

type StartRequest = z.infer<typeof startCookingRequestSchema>;

function sessionId(id: string): string {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success)
    throw new ApiError({
      error: { code: "not_found", message: "Cooking session not found." },
    });
  return parsed.data;
}

function validatedSession(session: CookingSession): CookingSession {
  return cookingSessionSchema.parse({
    ...session,
    recipe: rebuildRecipeDocument(session.recipe),
  });
}

export async function startCooking(request: StartRequest) {
  await getRecipe(request.recipeId);
  const client = await createClient();
  const { data, error } = await client.rpc("cooking_start", {
    p_request: request,
  });
  if (error) throw new Error("Cooking session unavailable");
  const response = rpcResult(data, sessionResponseSchema);
  return { ...response, session: validatedSession(response.session) };
}

export async function listCooking(limit: number) {
  const client = await createClient();
  const { data, error } = await client.rpc("cooking_read", { p_limit: limit });
  if (error) throw new Error("Cooking list unavailable");
  return {
    sessions: rpcResult(data, sessionListSchema).sessions.map(validatedSession),
  };
}

export async function getCooking(id: string) {
  const client = await createClient();
  const { data, error } = await client.rpc("cooking_read", {
    p_id: sessionId(id),
  });
  if (error) throw new Error("Cooking session unavailable");
  const response = rpcResult(data, sessionResponseSchema);
  return { session: validatedSession(response.session), replayed: false };
}

export async function reviewDeductions(id: string) {
  const { session } = await getCooking(id);
  if (session.status === "completed")
    throw new ApiError({
      error: {
        code: "conflict",
        message: "Cooking session is already completed.",
      },
    });
  const { items: pantry, asOfDate } = await listPantry();
  const review = buildDeductionReview({
    sessionId: session.id,
    reviewId: randomUUID(),
    recipe: session.recipe,
    pantry,
    asOfDate,
  });
  const client = await createClient();
  const { data, error } = await client.rpc("cooking_review", {
    p_id: session.id,
    p_review: review,
  });
  if (error) throw new Error("Deduction review unavailable");
  return rpcResult(data, reviewResponseSchema);
}

export async function confirmCooking(
  id: string,
  request: ConfirmCookingRequest,
) {
  const client = await createClient();
  const { data, error } = await client.rpc("cooking_confirm", {
    p_id: sessionId(id),
    p_request: request,
  });
  if (error) throw new Error("Cooking completion unavailable");
  const response = rpcResult(data, completionResponseSchema);
  return { ...response, session: validatedSession(response.session) };
}
