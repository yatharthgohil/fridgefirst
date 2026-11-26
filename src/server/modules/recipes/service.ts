import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import {
  providerRecipesSchema,
  recipeDocumentSchema,
  recipeListSchema,
  recipeResponseSchema,
  type GenerateRecipesRequest,
  type RecipeDocument,
} from "@/contracts/cooking";
import { ApiError, rpcResult, validationError } from "@/server/api/protocol";
import { listPantry } from "@/server/modules/pantry/service";
import { buildRecipe, projectRecipe, parseRecipeConstraints } from "./policy";
import { generateDrafts } from "./provider";

const documentsSchema = z.strictObject({
  documents: z.array(recipeDocumentSchema).max(100),
});
const claimSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("claimed"), claimToken: z.uuid() }),
  documentsSchema.extend({ status: z.literal("ready") }),
]);

export function rebuildRecipeDocument(
  document: RecipeDocument,
): RecipeDocument {
  return recipeDocumentSchema.parse(
    buildRecipe({
      draft: document.draft,
      constraints: document.constraints,
      id: document.id,
      createdAt: document.createdAt,
    }),
  );
}

function recipeId(id: string): string {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success)
    throw new ApiError({
      error: { code: "not_found", message: "Recipe not found." },
    });
  return parsed.data;
}

export async function generateRecipes(request: GenerateRecipesRequest) {
  try {
    parseRecipeConstraints(request.constraints);
  } catch {
    throw validationError(
      "Check your constraints. Food exclusions must use supported ingredient names.",
    );
  }
  const { items: pantry, asOfDate } = await listPantry();
  const client = await createClient();
  const claimResult = await client.rpc("recipe_generation", {
    p_action: "claim",
    p_request: request,
  });
  if (claimResult.error) throw new Error("Recipe generation unavailable");
  const claim = rpcResult(claimResult.data, claimSchema);
  let documents: RecipeDocument[];
  if (claim.status === "ready") {
    documents = claim.documents.map(rebuildRecipeDocument);
  } else {
    try {
      const { drafts } = providerRecipesSchema.parse({
        drafts: await generateDrafts({
          constraints: request.constraints,
          pantry,
        }),
      });
      documents = drafts.map((draft) =>
        recipeDocumentSchema.parse(
          buildRecipe({
            draft,
            constraints: request.constraints,
            id: randomUUID(),
            createdAt: new Date().toISOString(),
          }),
        ),
      );
      const saved = await client.rpc("recipe_generation", {
        p_action: "finish",
        p_request: {
          requestId: request.requestId,
          claimToken: claim.claimToken,
          documents,
        },
      });
      if (saved.error) throw new Error("Recipe persistence unavailable");
      documents = rpcResult(saved.data, documentsSchema).documents.map(
        rebuildRecipeDocument,
      );
    } catch {
      await client.rpc("recipe_generation", {
        p_action: "fail",
        p_request: {
          requestId: request.requestId,
          claimToken: claim.claimToken,
        },
      });
      throw new ApiError(
        {
          error: {
            code: "server",
            message:
              "Recipe suggestions are temporarily unavailable. You can still use your saved recipes.",
          },
        },
        503,
      );
    }
  }
  return recipeListSchema.parse({
    recipes: documents
      .map((document) => projectRecipe({ document, pantry, asOfDate }))
      .sort((a, b) => b.rank.score - a.rank.score || a.id.localeCompare(b.id)),
  });
}

export async function listRecipes(limit: number) {
  const client = await createClient();
  const { data, error } = await client.rpc("recipe_read", { p_limit: limit });
  if (error) throw new Error("Recipe list unavailable");
  const { documents } = rpcResult(data, documentsSchema);
  const { items: pantry, asOfDate } = await listPantry();
  return recipeListSchema.parse({
    recipes: documents
      .map((saved) =>
        projectRecipe({
          document: rebuildRecipeDocument(saved),
          pantry,
          asOfDate,
        }),
      )
      .sort((a, b) => b.rank.score - a.rank.score || a.id.localeCompare(b.id)),
  });
}

export async function getRecipe(id: string) {
  const client = await createClient();
  const { data, error } = await client.rpc("recipe_read", {
    p_id: recipeId(id),
  });
  if (error) throw new Error("Recipe unavailable");
  const { document } = rpcResult(
    data,
    z.strictObject({ document: recipeDocumentSchema }),
  );
  const { items: pantry, asOfDate } = await listPantry();
  return recipeResponseSchema.parse({
    recipe: projectRecipe({
      document: rebuildRecipeDocument(document),
      pantry,
      asOfDate,
    }),
  });
}
