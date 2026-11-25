import { authenticatedApi } from "@/server/api/session";
import { methodNotAllowed, privateResponse, readJson } from "@/server/api/protocol";
import { accountDeleteSchema } from "@/server/modules/account/contracts";
import { deleteAccount } from "@/server/modules/account/service";

export async function DELETE(request: Request) {
  return authenticatedApi(async () => {
    await readJson(request, accountDeleteSchema);
    return privateResponse(await deleteAccount());
  });
}
export const GET = () => methodNotAllowed("DELETE");
export const POST = GET;
export const PUT = GET;
export const PATCH = GET;
export const HEAD = GET;
export const OPTIONS = GET;
