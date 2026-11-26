import { z } from "zod";
import { inventoryErrorResponseSchema } from "@/contracts/inventory";
import {
  cookingConstraintsSchema,
  recipeListSchema,
  recipeResponseSchema,
  sessionListSchema,
  sessionResponseSchema,
  reviewResponseSchema,
  completionResponseSchema,
  generateRecipesRequestSchema,
  startCookingRequestSchema,
  confirmCookingRequestSchema,
  type CookingConstraints,
  type ConfirmCookingRequest,
} from "@/contracts/cooking";

export class CookingApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(message: string, code: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export function createHttpCookingApi({
  fetchImpl = fetch,
}: { fetchImpl?: typeof fetch } = {}) {
  async function send<T>({
    path,
    schema,
    body,
  }: {
    path: string;
    schema: z.ZodType<T>;
    body?: unknown;
  }): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(path, {
        method: body === undefined ? "GET" : "POST",
        credentials: "same-origin",
        cache: "no-store",
        ...(body === undefined
          ? {}
          : {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }),
      });
    } catch {
      throw new CookingApiError(
        "The connection was interrupted. Retry the same request.",
        "network",
        0,
      );
    }
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const failure = inventoryErrorResponseSchema.safeParse(data);
      throw new CookingApiError(
        failure.success
          ? failure.data.error.message
          : "This request could not be completed. Please retry.",
        failure.success ? failure.data.error.code : "server",
        response.status,
      );
    }
    const parsed = schema.safeParse(data);
    if (!parsed.success)
      throw new CookingApiError(
        "The response could not be read. Reload to recover your saved cooking sessions.",
        "response",
        response.status,
      );
    return parsed.data;
  }
  const id = (value: string) => z.uuid().parse(value);
  return {
    list: () =>
      send({ path: "/api/recipes?limit=20", schema: recipeListSchema }),
    recipe: (recipeId: string) =>
      send({
        path: `/api/recipes/${id(recipeId)}`,
        schema: recipeResponseSchema,
      }),
    generate: (requestId: string, constraints: CookingConstraints) =>
      send({
        path: "/api/recipes",
        schema: recipeListSchema,
        body: generateRecipesRequestSchema.parse({
          requestId,
          constraints: cookingConstraintsSchema.parse(constraints),
        }),
      }),
    sessions: () =>
      send({
        path: "/api/cooking-sessions?limit=20",
        schema: sessionListSchema,
      }),
    start: (requestId: string, recipeId: string) =>
      send({
        path: "/api/cooking-sessions",
        schema: sessionResponseSchema,
        body: startCookingRequestSchema.parse({ requestId, recipeId }),
      }),
    session: (sessionId: string) =>
      send({
        path: `/api/cooking-sessions/${id(sessionId)}`,
        schema: sessionResponseSchema,
      }),
    review: (sessionId: string) =>
      send({
        path: `/api/cooking-sessions/${id(sessionId)}/reviews`,
        schema: reviewResponseSchema,
        body: {},
      }),
    confirm: (sessionId: string, request: ConfirmCookingRequest) =>
      send({
        path: `/api/cooking-sessions/${id(sessionId)}/confirm`,
        schema: completionResponseSchema,
        body: confirmCookingRequestSchema.parse(request),
      }),
  };
}
export type CookingApi = ReturnType<typeof createHttpCookingApi>;
