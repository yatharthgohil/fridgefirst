# Recipe and cooking implementation

The user needs the confirmed pantry to lead to a suitable meal, a safe parallel plan, and reviewed persistent deductions. The initial implementation uses immutable recipe documents, current pantry projections, persistent cooking sessions, fresh review snapshots, and one atomic SQL completion command.

Two independent designs were examined. Candidate A specified review ownership, stale stock checks, replay ordering, exact ranking weights, and conservative ingredient and action validation. Candidate B proposed a session aggregate but changed the source ranking weights and left review/version semantics unspecified. A is the base. B's compact document storage is retained. Normalized per-step tables and client-owned deductions are rejected.

The configured cross-family judges were unavailable. GLM was explicitly rejected by T3 as not advertised; the live MiniMax search returned no model. The parent selected the design. This is a review gap, not an independent approval.

## Supported initial repertoire

Generation uses the reviewed built-in catalog by default, or optional AI selection of chickpea salad, cooked-rice bowl, and vegetable pasta templates. Both supply explicit ingredient quantities. The server owns ingredient metadata, numbered instructions, attention requirements, equipment, and dependencies. It rejects unsupported foods and incompatible diets or allergies. No model-provided allergy label or arbitrary cooking instruction becomes authoritative.

This deliberately limits variety while providing a complete journey. The interface must explain the supported repertoire. Expanding it requires reviewed ingredient and action metadata. It must not silently accept unknown foods, infer package weights, or suggest unrestricted raw-protein cooking.

## Contracts and ownership

`src/contracts/cooking.ts` owns HTTP schemas and inferred types. Constraints contain one exact serving count, a maximum time, separate diets and allergies, exclusions, and equipment. Ranking uses urgency 0.5, quantity-aware coverage 0.3, and time fit 0.2. Units match exactly. Past-date stock is excluded from automatic matching. Unknown dates receive no urgency credit.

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
