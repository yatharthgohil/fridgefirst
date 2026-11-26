import { startCookingRequestSchema } from "@/contracts/cooking";
import { authenticatedApi } from "@/server/api/session";
import { historyLimit, methodNotAllowed, privateResponse, readJson } from "@/server/api/protocol";
import { listCooking, startCooking } from "@/server/modules/cooking/service";

export async function GET(request: Request) {
  return authenticatedApi(async () => privateResponse(await listCooking(historyLimit(request.url))));
}
export async function POST(request: Request) {
  return authenticatedApi(async () => privateResponse(await startCooking(await readJson(request, startCookingRequestSchema)), 201));
}
export const PUT = () => methodNotAllowed("GET, POST");
export const PATCH = PUT;
export const DELETE = PUT;
export const OPTIONS = PUT;
