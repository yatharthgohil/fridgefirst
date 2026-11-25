import { authenticatedApi } from "@/server/api/session";
import { methodNotAllowed, privateResponse } from "@/server/api/protocol";
import { accountScans } from "@/server/modules/account/service";

export const GET = () => authenticatedApi(async () => privateResponse(await accountScans()));
export const POST = () => methodNotAllowed("GET");
export const PUT = POST;
export const PATCH = POST;
export const DELETE = POST;
export const HEAD = POST;
export const OPTIONS = POST;
