begin;

create table public.reference_administrators (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.reference_administrators enable row level security;
revoke all on public.reference_administrators from public, anon, authenticated;
grant select on public.reference_administrators to authenticated;
create policy own_reference_role on public.reference_administrators for select to authenticated
  using (user_id = (select auth.uid()));

alter table public.shelf_life_references add column version bigint not null default 1
  check (version between 1 and 9007199254740991);
grant insert, update on public.shelf_life_references to authenticated;
create policy reference_admin_insert on public.shelf_life_references for insert to authenticated
  with check (exists (select 1 from public.reference_administrators a where a.user_id = (select auth.uid())));
create policy reference_admin_update on public.shelf_life_references for update to authenticated
  using (exists (select 1 from public.reference_administrators a where a.user_id = (select auth.uid())))
  with check (exists (select 1 from public.reference_administrators a where a.user_id = (select auth.uid())));

commit;
