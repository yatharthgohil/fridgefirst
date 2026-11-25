import { referenceFieldsSchema } from "@/contracts/references";
import { authenticatedApi } from "@/server/api/session";
import { methodNotAllowed, privateResponse, readJson } from "@/server/api/protocol";
import { createReference, listReferences } from "@/server/modules/references/service";

export async function GET() {
  return authenticatedApi(async () => privateResponse(await listReferences()));
}
export async function POST(request: Request) {
  return authenticatedApi(async () => privateResponse(await createReference(await readJson(request, referenceFieldsSchema)), 201));
}
export const PUT = () => methodNotAllowed("GET, HEAD, POST");
export const PATCH = PUT;
export const DELETE = PUT;
export const OPTIONS = PUT;
