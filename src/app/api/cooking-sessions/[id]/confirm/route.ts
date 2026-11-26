import { confirmCookingRequestSchema } from "@/contracts/cooking";
import { authenticatedApi } from "@/server/api/session";
import { methodNotAllowed, privateResponse, readJson } from "@/server/api/protocol";
import { confirmCooking } from "@/server/modules/cooking/service";

type Context = { params: Promise<{ id: string }> };
export async function POST(request: Request, context: Context) {
  return authenticatedApi(async () => {
    const body = await readJson(request, confirmCookingRequestSchema);
    return privateResponse(await confirmCooking((await context.params).id, body));
  });
}
export const GET = () => methodNotAllowed("POST");
export const HEAD = GET;
export const PUT = GET;
export const PATCH = GET;
export const DELETE = GET;
export const OPTIONS = GET;
