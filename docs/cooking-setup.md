# Connect recipe generation and cooking

Apply `supabase/migrations/20261125212257_cooking_persistence.sql` after the existing migrations using the project's normal migration process. This change has only been tested in disposable local PostgreSQL. Hosted application and authenticated Data API verification remain deployment work.

The migration preserves `pantry_writer` and `pantry_executor`, their `NOBYPASSRLS` restrictions, and `private.request_user_id()`. It adds no grants on the hosted `auth` schema. Recipe documents, generation claims, sessions, and reviews are private owner-scoped tables. Their owner foreign keys cascade when the account is deleted. Direct client roles have no access to these tables or private functions.

## Integrate the policy and provider

The services require the policy worker's implementations at these paths.

- `src/server/modules/recipes/provider.ts` exports server-only `generateDrafts({ constraints, pantry, asOfDate })`, returning `RecipeDraft[]`. AI generation is the default and uses `RECIPE_MODEL`, then `SCAN_VISION_MODEL`, with `OPENAI_API_KEY`. Set `RECIPE_SOURCE=catalog` only to opt into the legacy catalog. Missing configuration and provider failures never silently switch to catalog results. See [recipe setup](recipes-setup.md) for generated dishes and estimated nutrition.
- `src/server/modules/recipes/policy.ts` exports `buildRecipe({ draft, constraints, id, createdAt })`, `projectRecipe({ document, pantry, asOfDate })`, and `buildDeductionReview({ sessionId, reviewId, recipe, pantry, asOfDate })`.
- `buildRecipe` returns `RecipeDocument`. `projectRecipe` returns `RankedRecipe`. `buildDeductionReview` returns `DeductionReview`. These types come from `src/contracts/cooking.ts`.
- Pantry arguments are the `items` returned by `listPantry()`. The same call supplies `asOfDate`.

Reads rebuild plans from validated drafts and constraints. Generated drafts preserve their dish name, ingredient snapshots, instructions, and estimated macros. The server validates task references, equipment, time, and ingredient classifications. Known food classifications override model claims; unknown classifications remain model estimates. Suggestions require complete pantry coverage before saving and when loaded. Saved details still report shortages after stock changes.

For a deterministic catalog demonstration, set `RECIPE_SOURCE=catalog`, add `Cooked chickpeas` at 600 g and `Spinach` at 400 g, and select two servings, at least 15 minutes, and knife, board, bowl, and fridge equipment. The chickpea salad demonstrates coverage, refrigerated waiting, and deduction review. Default AI generation can instead use arbitrary pantry foods, including native bag or can amounts. Units remain exact throughout matching and deduction; estimated package weights affect nutrition assumptions only.

## Connect the interface

All endpoints require authentication. Send mutation bodies with `Content-Type: application/json` from the configured application origin. Responses use `Cache-Control: private, no-store`.

| Request | Body | Response |
| --- | --- | --- |
| `POST /api/recipes` | `{requestId,constraints}` | `{recipes}` |
| `GET /api/recipes?limit=20` | None | `{recipes}` with current pantry projections |
| `GET /api/recipes/{id}` | None | `{recipe}` with current pantry projection |
| `POST /api/cooking-sessions` | `{requestId,recipeId}` | `{session,replayed}` |
| `GET /api/cooking-sessions?limit=20` | None | `{sessions}` |
| `GET /api/cooking-sessions/{id}` | None | `{session,replayed:false}` |
| `POST /api/cooking-sessions/{id}/reviews` | `{}` | `{review}` |
| `POST /api/cooking-sessions/{id}/confirm` | `{requestId,reviewId,deductions}` | `{session,items,entries,replayed}` |

Use UUID request IDs. Preserve a request ID and its body for network retries. A generation claim allows one provider attempt. A duplicate pending or failed claim returns a sanitized conflict and never automatically calls the provider again. A completed claim returns saved recipes with fresh pantry projections. An explicit new generation uses a new request ID. There are no leases, background retries, or daily quotas.

Starting a session and building a review do not change stock. Review again after a conflict. Review persistence verifies every item's owner, quantity, version, unit, name, and active status against current stock. Confirmation accepts only items in that session's saved review. Amounts may differ from the suggestion but cannot exceed stock and must have at most three decimal places. The UI must explicitly confirm an empty deduction list.

Completion locks the session, then pantry rows in ascending ID order. It validates all deductions before writing. Stock, history, session status, and the receipt commit together. A session completes once. An exact retry returns the original receipt before checking current stock, including after a later pantry deletion. Reordered deduction rows are equivalent. A changed body with the same request ID fails, and another request ID cannot complete an already completed session.

## Verify locally

Run `node --experimental-strip-types --test tests/cooking-database.test.mjs` on the installed Node 22.16 runtime. The test helper creates a disposable PostgreSQL cluster and applies every migration. RPC assertions run with `SET SESSION AUTHORIZATION authenticated`. The suite covers owner isolation, forged review rejection, stale stock, rollback after a late write failure, concurrent calls, durable replay, and account cascades.

After integrating the policy and provider, run `npm run typecheck`, `npm run lint`, the policy and provider tests, and the database test above. Verify the authenticated browser journey against the migrated environment. Real provider availability, hosted permissions, and the polished interface have not been verified by these local database tests.

The role design follows the existing hosted-permissions migration and the [Supabase RLS guidance](https://supabase.com/docs/guides/database/postgres/row-level-security). The checked [CLI changelog](https://supabase.com/changelog/supabase-cli-v3) describes the current local-first CLI behavior. The migration file was created through `npx --yes supabase migration new` after command help discovery.
