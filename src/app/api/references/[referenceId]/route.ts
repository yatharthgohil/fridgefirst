import { z } from "zod";
import { referenceUpdateSchema } from "@/contracts/references";
import { authenticatedApi } from "@/server/api/session";
import { methodNotAllowed, privateResponse, readJson, validationError } from "@/server/api/protocol";
import { updateReference } from "@/server/modules/references/service";

export async function PATCH(request: Request, { params }: { params: Promise<{ referenceId: string }> }) {
  return authenticatedApi(async () => {
    const result = z.uuid().safeParse((await params).referenceId);
    if (!result.success) throw validationError("Supply a valid reference ID.");
    const input = await readJson(request, referenceUpdateSchema);
    return privateResponse(await updateReference({ id: result.data, ...input }));
  });
}
export const GET = () => methodNotAllowed("PATCH");
export const PUT = GET;
export const POST = GET;
export const DELETE = GET;
export const OPTIONS = GET;
