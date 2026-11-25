# MVP completion audit

This audit compares commit `5b90e6556f379e565b90c7281f8a795c646a0c17` with the original `../FridgeFirst_Design_Doc.docx` functional requirements and current team decisions in `PROJECT_CONTEXT.md`.

## Required behavior

| Requirement | Baseline status | Evidence |
| --- | --- | --- |
| FR1 accounts and recovery | Partial. Google signup, login, sessions, and logout exist. Password recovery is absent. | `src/features/auth`, `src/app/auth/callback` |
| FR2 photo uploads | Implemented with an explicit scope change. One JPEG, PNG, or WebP photo or receipt. HEIC conversion and multiple images remain outside the current capstone scope. | `docs/scans-setup.md`, `src/contracts/scans.ts` |
| FR3 recognition and review | Implemented. Private uploads, analysis, correction, and confirmed atomic import exist. | `src/server/modules/scans`, `src/features/scans` |
| FR4 pantry operations | Implemented. Persisted add, edit, delete, consume, and discard exist. | `src/server/modules/pantry`, `src/server/modules/inventory` |
| FR5 pantry fields | Implemented in shared validated contracts and SQL. | `src/contracts/pantry.ts` |
| FR6 expiration | Implemented. Sourced estimates, overrides, urgency, and filters exist. | `src/server/modules/expiration` |
| FR7 recipe constraints | Missing server behavior. Preferences UI exists. | `src/features/recipes/recipe-preferences-modal.tsx` |
| FR8 recommendation ranking | Missing. Recipe cards use static examples. | `src/features/recipes/mock-data.ts` |
| FR9 recipe and parallel timeline | Missing live behavior. Details and timeline are static examples. | `src/features/recipes/recipe-detail-modal.tsx` |
| FR10 cleanup scheduling | Missing. Cleanup entries are static. | `src/features/cooking/mock-data.ts` |
| FR11 confirmed recipe deductions | Missing persisted operation. The existing modal does not call a transactional cooking API. | `src/components/AppShell.tsx` |
| FR12 dashboard | Pantry quantities, expiration, and history are integrated. Recipe-related displays still use examples. | `src/components/AppShell.tsx` |
| FR13 reference administration | Missing. Shared reference reads exist, but admin writes and UI do not. | `supabase/migrations`, `src/app/api/references` |
| NFR4 privacy deletion | Image deletion exists. Account-data deletion is missing. | `src/server/modules/scans/service.ts`, `src/features/account/account-settings-modal.tsx` |

Profile and preference persistence will support the live journey. The source requires constraints before generation but does not explicitly require cross-device preference persistence.

## Execution and verification

The completion predicate is a connected authenticated journey from confirmed pantry through constrained recommendations, a safe timeline, reviewed deductions, and persistent history, plus working recovery, reference administration, and privacy controls. Each required capability needs implementation and behavioral verification. Hosted configuration, real identity-provider emails, real AI responses, browser compatibility, and production latency require separate evidence and must not be inferred from local tests.

The implementation sequence is account flows, recipe contracts and deterministic rules, persistence and atomic cooking commands, live recipe and cooking UI, reference administration and privacy, then integrated verification and updated setup documentation. Independent work uses isolated tool-managed worktrees. Integrations are reviewed and committed in verified units.

At each batch checkpoint, record completed requirements, failed checks, remaining dependencies, and the next independently verifiable unit. Do not expand the MVP into barcode scanning, shared pantries, shopping automation, nutrition, push notifications, or native applications.

## Baseline evidence

- `npm run typecheck` passes.
- `npm run build` passes.
- `npm run lint` reports zero errors and seven existing image warnings.
- The shell runs Node 22.16.0, below the declared 22.18.0 minimum. `npm test` cannot load TypeScript directly on this runtime. The baseline is being rerun with `node --experimental-strip-types --test tests/*.test.mjs`.
- The PDF design copy has no extractable text. Requirements were read from the source DOCX XML.

The current `PROJECT_CONTEXT.md` and README contain stale claims that pantry UI integration and storage remain pending. Their feature-status summaries will be reconciled against the final implementation.
