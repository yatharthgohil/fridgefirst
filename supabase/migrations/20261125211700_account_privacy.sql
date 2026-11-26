begin;
grant pantry_writer, pantry_executor to postgres with set true;
grant create on schema private to pantry_writer;
grant create on schema public to pantry_executor;

create table private.account_deletions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  requested_at timestamptz not null default now()
);
alter table private.account_deletions enable row level security;
create policy account_deletion_owner on private.account_deletions to pantry_writer
using (user_id=private.request_user_id()) with check (user_id=private.request_user_id());
grant select,insert on private.account_deletions to pantry_writer;

alter function private.scan_create_command(jsonb) rename to scan_create_before_account_deletion;
create function private.scan_create_command(p_request jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=private.request_user_id();
begin
 if uid is null then return private.command_error('unauthorized','Authentication required'); end if;
 perform pg_advisory_xact_lock(hashtextextended(uid::text,1729));
 if exists(select 1 from private.account_deletions where user_id=uid) then
  return private.command_error('conflict','Account deletion is pending. Finish deleting your account before uploading.');
 end if;
 return private.scan_create_before_account_deletion(p_request);
end;
$$;
alter function private.scan_create_command(jsonb) owner to pantry_writer;
revoke all on function private.scan_create_command(jsonb) from public,anon,authenticated;
grant execute on function private.scan_create_command(jsonb) to pantry_executor;
revoke all on function private.scan_create_before_account_deletion(jsonb) from pantry_executor;

create function private.account_scans_command() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('scans',coalesce(jsonb_agg(private.scan_json(s) order by s.created_at desc),'[]'))
 from private.scan_sessions s where s.user_id=private.request_user_id();
$$;
alter function private.account_scans_command() owner to pantry_writer;
revoke all on function private.account_scans_command() from public,anon,authenticated;
grant execute on function private.account_scans_command() to pantry_executor;

create function private.account_prepare_delete_command() returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=private.request_user_id();
begin
 if uid is null then return private.command_error('unauthorized','Authentication required'); end if;
 perform pg_advisory_xact_lock(hashtextextended(uid::text,1729));
 perform 1 from private.scan_sessions where user_id=uid for update;
 if exists(select 1 from private.scan_sessions where user_id=uid and status='analyzing' and lease_until>now()) then
  return private.command_error('conflict','Wait for photo analysis to finish before deleting your account.');
 end if;
 insert into private.account_deletions(user_id) values(uid) on conflict do nothing;
 update private.scan_sessions set deletion_requested=true,status='failed',message='Account deletion pending.',version=version+1
 where user_id=uid and not deletion_requested;
 return private.account_scans_command();
end;
$$;
alter function private.account_prepare_delete_command() owner to pantry_writer;
revoke all on function private.account_prepare_delete_command() from public,anon,authenticated;
grant execute on function private.account_prepare_delete_command() to pantry_executor;

create function public.account_scans() returns jsonb language sql security definer set search_path='' as $$ select private.account_scans_command(); $$;
alter function public.account_scans() owner to pantry_executor;
revoke all on function public.account_scans() from public,anon;
grant execute on function public.account_scans() to authenticated;
create function public.account_prepare_delete() returns jsonb language sql security definer set search_path='' as $$ select private.account_prepare_delete_command(); $$;
alter function public.account_prepare_delete() owner to pantry_executor;
revoke all on function public.account_prepare_delete() from public,anon;
grant execute on function public.account_prepare_delete() to authenticated;

revoke create on schema private from pantry_writer;
revoke create on schema public from pantry_executor;
revoke pantry_writer,pantry_executor from postgres granted by postgres;
commit;
