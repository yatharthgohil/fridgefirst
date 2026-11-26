import { generateRecipesRequestSchema } from "@/contracts/cooking";
import { authenticatedApi } from "@/server/api/session";
import { historyLimit, methodNotAllowed, privateResponse, readJson } from "@/server/api/protocol";
import { generateRecipes, listRecipes } from "@/server/modules/recipes/service";

export async function GET(request: Request) {
  return authenticatedApi(async () => privateResponse(await listRecipes(historyLimit(request.url))));
}
export async function POST(request: Request) {
  return authenticatedApi(async () => privateResponse(await generateRecipes(await readJson(request, generateRecipesRequestSchema)), 201));
}
export const PUT = () => methodNotAllowed("GET, POST");
export const PATCH = PUT;
export const DELETE = PUT;
export const OPTIONS = PUT;
