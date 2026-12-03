# Recipe and cooking implementation

The user needs the confirmed pantry to lead to a suitable meal, a safe parallel plan, and reviewed persistent deductions. The initial implementation uses immutable recipe documents, current pantry projections, persistent cooking sessions, fresh review snapshots, and one atomic SQL completion command.

Two independent designs were examined. Candidate A specified review ownership, stale stock checks, replay ordering, exact ranking weights, and conservative ingredient and action validation. Candidate B proposed a session aggregate but changed the source ranking weights and left review/version semantics unspecified. A is the base. B's compact document storage is retained. Normalized per-step tables and client-owned deductions are rejected.

The configured cross-family judges were unavailable. GLM was explicitly rejected by T3 as not advertised; the live MiniMax search returned no model. The parent selected the design. This is a review gap, not an independent approval.

## Recipe generation

AI generation supports recognizable complete dishes from arbitrary eligible pantry ingredients. A separate proposal schema accepts opaque pantry references, dish metadata, task instructions, and estimated nutrition per serving. The server resolves references to exact pantry row snapshots, assigns attended cooking steps, and validates the schedule against equipment and time. Known allergen and diet metadata overrides model classifications; unknown foods retain explicit uncertainty handling.

Generated drafts persist alongside legacy catalog drafts under a `template` discriminant. The explicit `catalog` source retains the original three templates. Both variants share quantity allocation, expiry filtering, ranking, and reviewed deductions. Package units stay native for stock operations. Any package-size assumptions used for estimated macros appear in recipe details. See [recipe setup](recipes-setup.md) for configuration and limits.

## Contracts and ownership

`src/contracts/cooking.ts` owns HTTP schemas and inferred types. Constraints contain one exact serving count, a maximum time, separate diets and allergies, exclusions, and equipment. Available recipes sort first by the earliest actual allocated expiration within four days: today, tomorrow, then successive days. The existing score (urgency 0.5, quantity-aware coverage 0.3, time fit 0.2) breaks ties within that priority. Units match exactly. Past-date stock is excluded from automatic matching. Unknown dates receive no urgency credit.

`src/server/modules/recipes/policy.ts` owns supported food metadata, draft validation, recipe construction, pantry allocation, and ranking. `src/server/modules/cooking/plan.ts` owns deterministic scheduling and cleanup placement. Recipe service owns AI generation and persistence. Cooking service owns sessions and review snapshots. SQL is the only writer for completion and changes stock, history, session status, and replay receipt in one transaction.

## Endpoint contract

| Endpoint | Behavior |
| --- | --- |
| GET and POST `/api/recipes` | List saved owned recipes with fresh projections, or generate with `{requestId,constraints}` |
| GET `/api/recipes/{id}` | Read an owned recipe with fresh projection |
| GET and POST `/api/cooking-sessions` | List sessions, or start with `{requestId,recipeId}` without stock changes |
| GET `/api/cooking-sessions/{id}` | Resume the persisted session |
| POST `/api/cooking-sessions/{id}/reviews` | Build and persist a fresh deduction review from current stock |
| POST `/api/cooking-sessions/{id}/confirm` | Confirm `{requestId,reviewId,deductions}` atomically and replay safely |

All mutations use existing JSON and origin checks. All operations verify identity and ownership. A client never submits authoritative units, stock versions, owner IDs, or recipe documents. Review snapshots freeze those values server-side. Confirmation can reduce, omit, or increase reviewed amounts within available stock. Stale rows require a new explicit review. Empty deductions require an explicit user confirmation in the UI.

## Verification

Pure tests verify unsupported foods, diet and allergy rejection, quantity coverage, exact ranking weights, batch allocation, graph dependencies, attention and equipment conflicts, cleanup waits, and time limits. Disposable PostgreSQL tests verify ownership, rollback, replay after later stock changes, duplicate completion, and conflicts. Provider tests inject HTTP responses and never spend provider credits. Local SQL success does not prove hosted migrations or real authenticated service access.
