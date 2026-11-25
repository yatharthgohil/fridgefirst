# Account setup and verification

## Required configuration

Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` as described in the existing auth setup. Enable Email and Google in Supabase Auth. Set `APP_ORIGIN` to the deployed HTTPS origin, without a path, query, or credentials. Local development defaults to `http://localhost:3000`.

Add only the exact app callback and recovery URLs to Supabase Auth's redirect allowlist. The app uses `/auth/callback` for Google and signup confirmation. That callback always goes to `/dashboard` or `/login?error=auth` and ignores callback redirect parameters.

Set the password recovery email template to use a token hash link:

```html
<a href="{{ .SiteURL }}/auth/recovery?token_hash={{ .TokenHash }}&amp;type=recovery">Reset password</a>
```

Set Supabase's Site URL to the same trusted `APP_ORIGIN`. The default recovery template that returns a code to a generic callback is not supported. The recovery page accepts only one token hash and the fixed `recovery` type. The submit action exchanges the token with `verifyOtp`, requires a session and matching `getUser` result, then calls `updateUser`. It never takes a redirect destination from the email link or form. Tokens are consumed on submit so email link scanners do not consume them by opening the page.

Set `SUPABASE_SERVICE_ROLE_KEY` only in the server environment to enable account deletion. Never prefix this key with `NEXT_PUBLIC_`. A missing key produces an explicit 503 response before preparing deletion. Apply `20261125211700_account_privacy.sql` before exposing the privacy UI. The migration was generated with the installed Supabase CLI `migration new account_privacy` command. No hosted schema or account data was changed during implementation.

## Design choices

Two recovery shapes were considered against the existing SSR cookie clients. A generic PKCE callback plus a recovery flag would need a trustworthy grant tied to the session and expiry. A dedicated token-hash page verifies a recovery OTP during the password update itself. The second shape keeps the recovery proof inside the same server action and needs no app signing secret or client-supplied session flag. Google retains its existing PKCE callback.

Two deletion shapes were considered against the existing scan commands. Deleting Auth first fails when the user owns storage objects and can lose the retry context. Removing storage first without recording intent allows new uploads to race cleanup. The selected shape records deletion intent under the existing per-user scan advisory lock, rejects live analysis, blocks new scans, and marks existing scans as pending deletion before storage cleanup. Existing scan deletion commands and locks remain in force. The marker is retained when cleanup fails, so retry reconciles the current storage state.

`DELETE /api/account` accepts only `{ "confirmation": "DELETE MY ACCOUNT" }`. It takes ownership only from server-verified Auth `user.id`. User metadata never grants authorization. The service removes the scan manifest objects and reconciles remaining objects under that immutable ID in the private `grocery-scans` bucket. It revokes all refresh sessions before hard-deleting the Auth user. Existing foreign keys cascade pantry items, history, scan sessions, usage, and deletion intent. Other users' rows and paths remain untouched.

Storage and Auth are separate services. Their changes are not atomic. If storage cleanup fails, the account remains and the review UI offers retry. If revocation fails after cleanup, photos may be gone but the account remains. If Auth deletion fails after revocation, sign in again and retry. A storage upload already in flight can make the final Auth delete fail safely; retry removes that object. Supabase access JWTs can remain valid until expiry after sign-out, so account APIs continue to use `getUser` and RLS. Adding more storage buckets requires extending this cleanup explicitly. A full folder page of 1000 objects stops deletion instead of silently skipping objects; current MVP scans are capped at 100 per user.

## Parent integration

`AccountSettingsModal` includes `PrivacyControls`, which loads owned scan history from `GET /api/account/scans` and deletes individual uploads through the existing `DELETE /api/scans/:id` endpoint. The existing root scan endpoint supports POST only, so the account history adapter uses the same persisted scan representation rather than changing that endpoint outside this slice.

`ProfileEditModal` now awaits Supabase Auth `updateUser` before invoking `onSave`. `onSave` accepts either a synchronous notification or a promise. It receives only name and the current confirmed email. An email change can require confirmation; the modal explains this and retains the confirmed email until Auth changes it. Passwords never enter `UserProfile`, React profile state, or app localStorage. Password reset uses native form submission and the recovery action.

Keep `authenticatedUserId` as `AppShell`'s immutable storage owner. Do not derive ownership from editable email or name. Continue passing `setUser` through the existing profile save callback. Initialize the displayed name from verified Auth `user_metadata.full_name` when available. The shell's existing cached display name can override it and should be reconciled by the parent. No AppShell file was changed here. General preferences remain in the shell's existing per-user local cache; cross-device preference persistence is optional and was deferred to avoid introducing competing initial-state owners during integration.

## Local checks and remaining service checks

Run `npm run typecheck`, focused ESLint, and `node --experimental-strip-types --test tests/account*.test.mjs tests/scans-database.test.mjs`. Node 22.16 needs the strip-types flag. Database tests use disposable PostgreSQL clusters and no hosted users. Auth and service tests replace only the external Supabase transport and execute the real actions, routes, schemas, and cleanup sequence. No real account deletion was executed.

Local results include 15 account tests, four existing scan database tests, and four existing auth HTTP tests. Six additional HTTP assertions checked rendered login, signup, forgot-password, invalid recovery links, and signed-out account endpoints against a separate production server on port 3107. The baseline server on port 3000 was untouched. Typecheck and focused ESLint passed. `next build --webpack` passed. The default Turbopack build could not follow this worktree's dependency junction outside its root; no package files changed. The temporary port 3107 server was stopped after the assertions. Scoped diff review replaced the unavailable deslop check.

The parent must verify signup confirmation delivery, recovery delivery and token expiry, Google login, confirmed email changes, session revocation, private bucket removal, and hard-delete cascades with a disposable hosted test account after configuration. Local checks do not prove email delivery or the hosted Storage/Auth transaction boundary.

Official references checked before implementation include [SSR authentication](https://supabase.com/docs/guides/auth/server-side/advanced-guide), [password recovery](https://supabase.com/docs/reference/javascript/auth-resetpasswordforemail), [user updates](https://supabase.com/docs/reference/javascript/auth-updateuser), and [user data and storage deletion](https://supabase.com/docs/guides/auth/managing-user-data). Supabase documents that storage objects must be removed before deleting their owner and that deleting a user does not by itself invalidate an issued JWT.

## Changed file inventory

```text
docs/account-setup.md
src/app/(auth)/forgot-password/page.tsx
src/app/(auth)/login/page.tsx
src/app/(auth)/signup/page.tsx
src/app/api/account/route.ts
src/app/api/account/scans/route.ts
src/app/auth/recovery/page.tsx
src/features/account/account-settings-modal.tsx
src/features/account/index.ts
src/features/account/privacy-controls.tsx
src/features/account/profile-edit-modal.tsx
src/features/account/profile.ts
src/features/account/types.ts
src/features/auth/contracts.ts
src/features/auth/email-actions.ts
src/features/auth/email-form.tsx
src/proxy.ts
src/server/modules/account/contracts.ts
src/server/modules/account/service.ts
supabase/migrations/20261125211700_account_privacy.sql
tests/account-auth.test.mjs
tests/account-database.test.mjs
tests/account-privacy.test.mjs
tests/account-profile.test.mjs
```
