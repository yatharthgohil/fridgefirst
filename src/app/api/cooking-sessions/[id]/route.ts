import { authenticatedApi } from "@/server/api/session";
import { methodNotAllowed, privateResponse } from "@/server/api/protocol";
import { getCooking } from "@/server/modules/cooking/service";

type Context = { params: Promise<{ id: string }> };
export async function GET(_request: Request, context: Context) {
  return authenticatedApi(async () => privateResponse(await getCooking((await context.params).id)));
}
export const POST = () => methodNotAllowed("GET");
export const PUT = POST;
export const PATCH = POST;
export const DELETE = POST;
export const OPTIONS = POST;
