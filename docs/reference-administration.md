# Shelf-life administration

`/admin/references` lets provisioned administrators add, edit, deactivate, and restore shared estimates. Every entry needs a source, access date, and storage assumptions. Existing pantry estimates keep their original provenance. New estimates use active entries only.

An administrator is an authenticated user with a row in `public.reference_administrators`. Database operators provision that row through a trusted SQL connection. The application cannot create administrator assignments. User-editable Auth metadata never determines this role.

```sql
insert into public.reference_administrators (user_id)
values ('REPLACE_WITH_EXISTING_AUTH_USER_UUID');
```

Remove that assignment through the same trusted connection to revoke access. No new token is needed for the change to take effect. The API reads the role for every request. RLS independently enforces writes to shared reference rows. The role grants no access to another user's pantry.

`GET /api/references` lists up to 1000 entries for administration. `POST /api/references` creates one. `PATCH /api/references/{id}` takes `expectedVersion` and the complete replacement `fields`. A stale version or duplicate active food and storage match returns a conflict. Reload before retrying. Deactivation uses `active: false`; restoration uses `active: true`. Permanent deletion is not exposed.

Two approaches were considered. JWT role claims would require token refresh for revocation. A protected assignment table keeps revocation immediate and requires no privileged key in application routes. The assignment-table approach is implemented.

Run `node --experimental-strip-types --test tests/references-database.test.mjs` to verify role boundaries, provisioning denial, deactivation, restoration, stale writes, and pantry isolation in disposable PostgreSQL.
