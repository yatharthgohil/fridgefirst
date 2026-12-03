# MVP completion audit

Recipe generation changed on December 3, 2026. The catalog-default and three-template limits recorded below are historical. See [current recipe setup](recipes-setup.md) for pantry-based generated dishes and estimated macros.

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
- The shell runs Node 22.16.0, below the declared 22.18.0 minimum. `npm test` cannot load TypeScript directly on this runtime. All 159 baseline tests pass with `node --experimental-strip-types --test tests/*.test.mjs`.
- The PDF design copy has no extractable text. Requirements were read from the source DOCX XML.

The baseline `PROJECT_CONTEXT.md` and README contained stale claims that pantry UI integration and storage remained pending. Their current summaries have been reconciled against the implementation.

## Completion scope after the MVP clarification

The user requested presentation-focused tradeoffs while keeping the interface polished. Recipe variety is limited to reviewed chickpea salads, rice bowls, and vegetable pasta. The built-in catalog works without model credentials. Configured AI drafts remain optional and pass the same constraints, matching, and scheduling rules. This is a recorded simplification of the original AI-driven generation plan.

Timers, per-step progress, nutrition claims, notification delivery, broad ingredient coverage, and cross-device preference synchronization are deferred. The nonfunctional notification and default-storage controls were removed. Ownership, allergy filtering, current pantry quantities, explicit confirmation, and atomic deductions remain enforced.

| Requirement group | Current implementation | Verification boundary |
| --- | --- | --- |
| FR1 | Email and Google accounts, password recovery, cookie sessions, logout | Local action, callback, and signed-out HTTP checks; hosted email and OAuth still need configuration checks |
| FR2 through FR6 | Existing private scan review, persisted pantry operations, sourced expiration and overrides | Existing behavior and database suites retained |
| FR7 and FR8 | Exact servings, time, diet, allergies, exclusions, equipment, quantity matching, weighted ranking | Pure policy tests plus catalog and real route-to-SQL journey |
| FR9 and FR10 | Server-authored numbered instructions, deterministic attention and equipment scheduling, cleanup inside refrigerated waits | DAG and pairwise interval tests across varied plans |
| FR11 | Persistent sessions, fresh deduction reviews, edited actual amounts, atomic completion and durable replay | Disposable PostgreSQL rollback, concurrency, ownership, stale stock, replay, and route-to-SQL journey |
| FR12 | Live pantry, urgency, history, and a route to the live recipe journey | Existing AppShell regressions and live client tests; authenticated overview no longer claims a fixed pantry match |
| FR13 | Protected sourced reference CRUD, deactivation, restoration, and optimistic concurrency | Database role tests and independent scoped review |
| NFR4 | Owned upload history and deletion plus explicitly confirmed account cleanup | Local owner, cascade, and failure-boundary tests; hosted Storage and Auth cleanup still need a disposable-account check |

Hosted migrations, recovery email templates, the service key for account deletion, real provider responses, cross-browser checks, and production latency remain deployment or external verification. They are not claimed complete by local tests.

## Final local verification

The full regression run passed 238 tests with zero failures after replacing an outdated reference-write assertion with checks for zero changed rows and an unchanged reference. The final first-login refinement then passed all 10 focused AppShell and cooking UI checks. The first-login test was first observed failing against mandatory onboarding. Setup is now optional from Settings.

The final production build and TypeScript check pass. ESLint reports zero errors and seven existing image warnings. Browser visual inspection and hosted verification have not run. A final focused run passed all 12 account action, privacy, and profile tests.

The independent account and privacy review passed on Sol at medium effort. It found no concrete blocking defect in recovery proof, verified ownership, cleanup ordering, or upload race guards. It read the passing test log without rerunning tests. The earlier unfinished Beam review was canceled. One redundant service comment was removed, and the browser-storage exception explanation was retained. Hosted service boundaries and the unavailable parent transcript remain outside that verdict. No Astra model was used for this continuation.

The independent cooking reviewer reported no additional SQL, policy, or ownership defect. Its UI test finding referred to a saved log from before the test harness correction; the refreshed log confirms both retry and conflict tests pass. The review could compare source, Git, and logs, but no parent transcript file was provided. The earlier cross-family design judge was unavailable. These limits are retained in the decision trail.

The hosted migration check below supersedes the earlier pending-migration notes. The user confirmed that Google login works and excluded password recovery setup from this deployment. Account deletion still requires the server-only deletion key. Recipe suggestions work from the catalog without AI credentials. A concrete two-item demonstration is documented in [cooking setup](cooking-setup.md).

## Hosted migration verification on December 1, 2026

The Supabase MCP applied the three missing repository migrations to FridgeFirst (`valnsnmulmzikmpqljfh`). The pantry and scan migrations were already present.

- `20261125211442_reference_administration.sql`
- `20261125211700_account_privacy.sql`
- `20261125212257_cooking_persistence.sql`

Hosted migration history now matches all ten repository filenames. MCP assigned execution-time versions first, which were reconciled to the repository versions without rerunning the migrations.

The [hosted SQL smoke test](hosted-mvp-smoke.sql) passed through the `authenticated` database role with transaction-local user claims. It verified recipe persistence, cooking reviews, confirmed deductions, replay without a second deduction, cross-account ownership, scan history, account-deletion upload guards and cascades, and reference administrator writes. Generated users and all test data were rolled back. Existing data counts remained 13 pantry items, 47 inventory transactions, four shelf-life references, and zero scans.

All application tables have RLS enabled. The eight new public RPCs deny anonymous execution and use the restricted `pantry_executor` owner. Private tables remain inaccessible to client roles. Temporary schema creation and role-switch privileges were removed, and the `grocery-scans` bucket remains private. No real administrator assignment was added.

Supabase's security, performance, and health checks completed. The remaining warnings concern [intentional authenticated SECURITY DEFINER RPCs](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable) and [disabled leaked-password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection). Auth settings were unchanged.

This verifies hosted SQL behavior, not the browser or signed-in HTTP journey. Real recognition, Storage uploads, Auth account deletion, and production deployment remain separate checks.

## Live recognition check on December 1, 2026

The local server started at `http://localhost:3000` with the saved `gpt-5.4-mini` configuration. An older inherited `OPENAI_API_KEY` initially overrode `.env.local` and caused a 401 response. Clearing that inherited variable for the server process resolved the failure. Global environment settings were unchanged.

Two live OpenAI requests passed through the application's `createVisionAnalyzer` and output validation. A synthetic receipt returned three bananas and 200 g of spinach while excluding dish soap, tax, and totals. A synthetic grocery illustration returned two tomatoes and one banana. These fixtures verify provider integration, not recognition accuracy on real photographs. `GET /api/health` returned HTTP 200 with `{"status":"ok"}`. The preview browser had no signed-in session, and browser automation timed out, so signed-in upload, review, and confirmation remain unverified. No pantry items were added by these recognition checks.

## PR 16 integration verification

The frontend polish from [PR 16](https://github.com/yatharthgohil/fridgefirst/pull/16) was reviewed against the newer account and cooking implementation. Its standalone login layout conflicted with the shared `AuthFrame`. The resolution retains the shared layout, Google and email forms, session redirects, and error handling. The PR's login copy, landing-page logo alignment, and removal of the duplicate dashboard attention header are integrated. The dedicated attention panel remains available.

The combined tree passed all 239 tests on Node 22.22.0 against the production server. The production build and TypeScript check passed. ESLint reported zero errors and the same seven image warnings. Additional HTTP checks verified both sign-in options, the merged login heading, the OAuth error alert, and the signed-out dashboard redirect. `.audit/` is now ignored in the shared `.gitignore`; log files and `.env.local` remain excluded.
