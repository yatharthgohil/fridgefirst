import { z } from "zod";
import { authenticatedApi } from "@/server/api/session";
import { methodNotAllowed, privateResponse, readJson } from "@/server/api/protocol";
import { reviewDeductions } from "@/server/modules/cooking/service";

type Context = { params: Promise<{ id: string }> };
export async function POST(request: Request, context: Context) {
  return authenticatedApi(async () => {
    await readJson(request, z.strictObject({}));
    return privateResponse(await reviewDeductions((await context.params).id), 201);
  });
}
export const GET = () => methodNotAllowed("POST");
export const HEAD = GET;
export const PUT = GET;
export const PATCH = GET;
export const DELETE = GET;
export const OPTIONS = GET;
