begin;

grant pantry_writer to postgres with set true;

create function private.valid_expiration_suggestion(p_value jsonb) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
begin
  if jsonb_typeof(p_value) is distinct from 'object' or p_value - array['days','model'] <> '{}'
    or not p_value ?& array['days','model'] then return false; end if;
  if jsonb_typeof(p_value->'days') is distinct from 'number'
    or jsonb_typeof(p_value->'model') is distinct from 'string' then return false; end if;
  return (p_value->>'days')::numeric between 1 and 3650
    and (p_value->>'days')::numeric = trunc((p_value->>'days')::numeric)
    and length(btrim(p_value->>'model')) between 1 and 100;
end;
$$;
revoke all on function private.valid_expiration_suggestion(jsonb) from public,anon,authenticated;
grant execute on function private.valid_expiration_suggestion(jsonb) to pantry_writer;

alter table public.pantry_items drop constraint pantry_expiration_state;
alter table public.pantry_items add constraint pantry_expiration_state check (
  ((
    (expiration_mode = 'unknown' and expiration_date is null and expiration_reason is not null and shelf_life_id is null and expiration_provenance is null)
    or (expiration_mode = 'override' and expiration_date is not null and expiration_reason is null and shelf_life_id is null and expiration_provenance is null)
    or (expiration_mode = 'estimate' and expiration_date is not null and expiration_reason is null and shelf_life_id is not null
      and jsonb_typeof(expiration_provenance) = 'object' and expiration_provenance is not null
      and expiration_provenance ?& array['referenceId','foodName','storageLocation','days','sourceName','sourceUrl','sourceAccessedOn','assumptions']
      and expiration_provenance->>'referenceId' = shelf_life_id::text
      and jsonb_typeof(expiration_provenance->'days') = 'number'
      and (expiration_provenance->>'days')::numeric between 1 and 36500
      and (expiration_provenance->>'days')::numeric = trunc((expiration_provenance->>'days')::numeric)
      and expiration_provenance->>'storageLocation' = storage_location
      and length(expiration_provenance->>'foodName') > 0
      and length(expiration_provenance->>'sourceName') > 0
      and expiration_provenance->>'sourceUrl' ~ '^https?://[^[:space:]]+$'
      and expiration_provenance->>'sourceAccessedOn' ~ '^\d{4}-\d{2}-\d{2}$'
      and length(expiration_provenance->>'assumptions') > 0)
  ) is true) or (
    expiration_mode='estimate' and expiration_date is not null and expiration_reason is null
    and shelf_life_id is null and jsonb_typeof(expiration_provenance)='object'
    and expiration_provenance->>'method'='ai'
    and expiration_provenance - array['method','foodName','storageLocation','days','model']='{}'::jsonb
    and expiration_provenance ?& array['method','foodName','storageLocation','days','model']
    and jsonb_typeof(expiration_provenance->'foodName')='string'
    and length(expiration_provenance->>'foodName') between 1 and 200
    and expiration_provenance->>'storageLocation'=storage_location
    and jsonb_typeof(expiration_provenance->'days')='number'
    and (expiration_provenance->>'days')::numeric between 1 and 3650
    and (expiration_provenance->>'days')::numeric=trunc((expiration_provenance->>'days')::numeric)
    and jsonb_typeof(expiration_provenance->'model')='string'
    and length(btrim(expiration_provenance->>'model')) between 1 and 100
    and expiration_date=added_on+(expiration_provenance->>'days')::integer
  ) is true
);

create or replace function private.valid_pantry_fields(p_fields jsonb, p_partial boolean) returns boolean
language plpgsql immutable set search_path = '' as $$
declare e jsonb;
begin
  if jsonb_typeof(p_fields) is distinct from 'object' then return false; end if;
  if p_fields = '{}' or p_fields - array['name','quantity','unit','storageLocation','addedOn','expiration','notes'] <> '{}' then return false; end if;
  if not p_partial and not p_fields ?& array['name','quantity','unit','storageLocation','addedOn','expiration'] then return false; end if;
  if p_partial and p_fields ? 'unit' and not p_fields ? 'quantity' then return false; end if;
  if p_fields ? 'name' and (jsonb_typeof(p_fields->'name') is distinct from 'string' or length(btrim(p_fields->>'name')) not between 1 and 200) then return false; end if;
  if p_fields ? 'quantity' and not private.valid_quantity(p_fields->'quantity') then return false; end if;
  if p_fields ? 'unit' and (jsonb_typeof(p_fields->'unit') is distinct from 'string' or p_fields->>'unit' not in ('item','portion','bag','tub','head','can','bunch','cup','tsp','tbsp','g','kg','mL','L')) then return false; end if;
  if p_fields ? 'storageLocation' and (jsonb_typeof(p_fields->'storageLocation') is distinct from 'string' or p_fields->>'storageLocation' not in ('Fridge','Freezer','Pantry','Counter')) then return false; end if;
  if p_fields ? 'addedOn' and not private.valid_calendar_date(p_fields->'addedOn') then return false; end if;
  if p_fields ? 'notes' and p_fields->'notes' <> 'null' and (jsonb_typeof(p_fields->'notes') is distinct from 'string' or length(p_fields->>'notes') > 2000) then return false; end if;
  if p_fields ? 'expiration' then
    e := p_fields->'expiration';
    if e not in ('{"kind":"estimate"}'::jsonb,'{"kind":"unknown"}'::jsonb) then
      if jsonb_typeof(e) is distinct from 'object' then return false; end if;
      if e - 'suggestion' = '{"kind":"estimate"}'::jsonb then
        if not private.valid_expiration_suggestion(e->'suggestion') then return false; end if;
      elsif e - 'date' <> '{"kind":"override"}'::jsonb or not private.valid_calendar_date(e->'date') then return false; end if;
    end if;
  end if;
  return true;
end;
$$;

create or replace function private.resolve_expiration(
  p_name text, p_storage public.pantry_storage, p_added_on date,
  p_intent jsonb, p_previous jsonb default null, p_rematch boolean default false
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  r public.shelf_life_references;
  intent jsonb := p_intent;
  override_date date;
  suggestion jsonb;
begin
  if intent is null then
    if p_previous is not null and (not p_rematch or p_previous->>'kind' = 'override'
      or p_previous->>'reason' = 'user_cleared') then return p_previous; end if;
    intent := '{"kind":"estimate"}'::jsonb;
    if p_previous->'provenance'->>'method'='ai'
      and lower(btrim(p_previous->'provenance'->>'foodName'))=lower(btrim(p_name))
      and p_previous->'provenance'->>'storageLocation'=p_storage then
      suggestion := (p_previous->'provenance') - array['method','foodName','storageLocation'];
    end if;
  end if;
  if intent ? 'suggestion' then
    if intent - 'suggestion' <> '{"kind":"estimate"}'::jsonb
      or not private.valid_expiration_suggestion(intent->'suggestion') then
      raise exception 'Invalid expiration suggestion' using errcode='22023';
    end if;
    suggestion := intent->'suggestion';
    intent := '{"kind":"estimate"}'::jsonb;
  end if;
  if jsonb_typeof(intent) is distinct from 'object' or intent->>'kind' is null then
    raise exception 'Invalid expiration intent' using errcode = '22023';
  end if;
  if intent->>'kind' = 'unknown' and intent = '{"kind":"unknown"}'::jsonb then
    return jsonb_build_object('kind','unknown','date',null,'reason','user_cleared');
  elsif intent->>'kind' = 'override' and intent - 'date' = '{"kind":"override"}'::jsonb
    and jsonb_typeof(intent->'date') = 'string' and intent->>'date' ~ '^\d{4}-\d{2}-\d{2}$' then
    override_date := (intent->>'date')::date;
    if override_date not between date '0001-01-01' and date '9999-12-31' then
      raise exception 'Invalid expiration date' using errcode = '22023';
    end if;
    return jsonb_build_object('kind','override','date',override_date);
  elsif intent is distinct from '{"kind":"estimate"}'::jsonb then
    raise exception 'Invalid expiration intent' using errcode = '22023';
  end if;
  select * into r from public.shelf_life_references
    where active and normalized_food_name = lower(btrim(regexp_replace(p_name, '\s+', ' ', 'g')))
      and storage_location = p_storage;
  if not found then
    if suggestion is not null then
      if p_added_on + (suggestion->>'days')::integer > date '9999-12-31' then
        raise exception 'Estimated date exceeds supported range' using errcode='22023';
      end if;
      return jsonb_build_object('kind','estimate','date',p_added_on+(suggestion->>'days')::integer,
        'provenance',suggestion || jsonb_build_object('method','ai','foodName',btrim(p_name),'storageLocation',p_storage));
    end if;
    return jsonb_build_object('kind','unknown','date',null,'reason','no_match');
  end if;
  if p_added_on + r.shelf_life_days > date '9999-12-31' then
    raise exception 'Estimated date exceeds supported range' using errcode = '22023';
  end if;
  return jsonb_build_object('kind','estimate','date',p_added_on + r.shelf_life_days,
    'provenance',jsonb_build_object('referenceId',r.reference_id,'foodName',r.food_name,
      'storageLocation',r.storage_location,'days',r.shelf_life_days,'sourceName',r.source_name,
      'sourceUrl',r.source_url,'sourceAccessedOn',r.source_accessed_on,'assumptions',r.assumptions));
end;
$$;

create or replace function private.scan_finish_command(p_scan_id uuid,p_token uuid,p_proposals jsonb,p_message text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s private.scan_sessions; p jsonb;
begin
 if private.request_user_id() is null then return private.command_error('unauthorized','Authentication required'); end if;
 select * into s from private.scan_sessions where id=p_scan_id and user_id=private.request_user_id() for update;
 if not found then return private.command_error('not_found','Scan not found'); end if;
 if s.status<>'analyzing' or s.claim_token is distinct from p_token or s.lease_until<now() then return private.command_error('conflict','Analysis has expired'); end if;
 if p_message is null then
  if jsonb_typeof(p_proposals) is distinct from 'array' then return private.command_error('validation','Invalid proposals'); end if;
  if jsonb_array_length(p_proposals)>50 then return private.command_error('validation','Too many proposals'); end if;
  for p in select value from jsonb_array_elements(p_proposals) loop
   if jsonb_typeof(p) is distinct from 'object' or not p ?& array['id','name','quantity','unit','storageLocation','confidence','imageIndex','warnings'] or p-array['id','name','quantity','unit','storageLocation','confidence','imageIndex','warnings','sourceText','expirationEstimate']<>'{}' then return private.command_error('validation','Invalid proposal'); end if;
   if p ? 'sourceText' then
    if s.kind<>'receipt' or jsonb_typeof(p->'sourceText') is distinct from 'string' or length(btrim(p->>'sourceText')) not between 1 and 200 then return private.command_error('validation','Invalid receipt evidence'); end if;
   end if;
   if p ? 'expirationEstimate' and not private.valid_expiration_suggestion(p->'expirationEstimate') then return private.command_error('validation','Invalid expiration estimate'); end if;
   if jsonb_typeof(p->'id') is distinct from 'string' or jsonb_typeof(p->'confidence') is distinct from 'string' or jsonb_typeof(p->'storageLocation') is distinct from 'string' or p->>'id' !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' or jsonb_typeof(p->'name') is distinct from 'string' or length(btrim(p->>'name')) not between 1 and 200 or p->>'confidence' not in ('low','medium','high') or p->>'storageLocation' not in ('Fridge','Freezer','Pantry','Counter') or jsonb_typeof(p->'imageIndex') is distinct from 'number' then return private.command_error('validation','Invalid proposal'); end if;
   if (p->>'imageIndex')::numeric<>trunc((p->>'imageIndex')::numeric) or (p->>'imageIndex')::numeric not between 0 and jsonb_array_length(s.images)-1 then return private.command_error('validation','Invalid image reference'); end if;
   if p->'quantity'<>'null' and (not private.valid_quantity(p->'quantity') or (p->>'quantity')::numeric<=0) then return private.command_error('validation','Invalid quantity'); end if;
   if p->'unit'<>'null' and p->>'unit' not in ('item','portion','bag','tub','head','can','bunch','cup','tsp','tbsp','g','kg','mL','L') then return private.command_error('validation','Invalid unit'); end if;
   if jsonb_typeof(p->'warnings') is distinct from 'array' then return private.command_error('validation','Invalid warnings'); end if;
   if jsonb_array_length(p->'warnings')>5 or exists(select 1 from jsonb_array_elements(p->'warnings') w where jsonb_typeof(w)<>'string' or length(w#>>'{}')>200) then return private.command_error('validation','Invalid warnings'); end if;
  end loop;
  if (select count(distinct value->>'id') from jsonb_array_elements(p_proposals))<>jsonb_array_length(p_proposals) then return private.command_error('validation','Duplicate proposals'); end if;
 elsif length(p_message)>300 then return private.command_error('validation','Invalid failure message'); end if;
 update private.scan_sessions set status=case when p_message is null then 'review' else 'failed' end,proposals=coalesce(p_proposals,'[]'),message=coalesce(p_message,''),claim_token=null,lease_until=null,version=version+1 where id=s.id returning * into s;
 return jsonb_build_object('scan',private.scan_json(s));
end;
$$;

create or replace function private.scan_confirm_command(p_scan_id uuid,p_request jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s private.scan_sessions; selection jsonb; result jsonb; items jsonb:='[]'; fields jsonb; proposal jsonb;
begin
 if private.request_user_id() is null then return private.command_error('unauthorized','Authentication required'); end if;
 select * into s from private.scan_sessions where id=p_scan_id and user_id=private.request_user_id() for update;
 if not found then return private.command_error('not_found','Scan not found'); end if;
 if s.deletion_requested then return private.command_error('conflict','Scan deletion is pending'); end if;
 if s.status='confirmed' then
  if s.confirmation_request=p_request then return s.confirmation_response; end if;
  return private.command_error('conflict','Scan was already confirmed with different items');
 end if;
 if jsonb_typeof(p_request) is distinct from 'object' or p_request-array['expectedVersion','items']<>'{}' or not private.valid_version(p_request->'expectedVersion') or jsonb_typeof(p_request->'items') is distinct from 'array' then return private.command_error('validation','Invalid confirmation'); end if;
 if s.status<>'review' or s.version<>(p_request->>'expectedVersion')::bigint then return private.command_error('conflict','Scan changed. Reload before confirming.'); end if;
 if jsonb_array_length(p_request->'items') not between 1 and 50 or (select count(distinct value->>'proposalId') from jsonb_array_elements(p_request->'items'))<>jsonb_array_length(p_request->'items') then return private.command_error('validation','Select each proposal once'); end if;
 begin
  for selection in select value from jsonb_array_elements(p_request->'items') loop
   if jsonb_typeof(selection) is distinct from 'object' or selection-array['proposalId','fields']<>'{}' or not exists(select 1 from jsonb_array_elements(s.proposals) p where p->>'id'=selection->>'proposalId') then
    result:=private.command_error('validation','Unknown proposal'); raise exception using errcode='P0002';
   end if;
   fields:=selection->'fields';
   select value into proposal from jsonb_array_elements(s.proposals) where value->>'id'=selection->>'proposalId';
   if fields->'expiration'='{"kind":"estimate"}'::jsonb and proposal ? 'expirationEstimate'
     and lower(btrim(regexp_replace(fields->>'name','\s+',' ','g')))=lower(btrim(regexp_replace(proposal->>'name','\s+',' ','g')))
     and fields->>'storageLocation'=proposal->>'storageLocation' then
     fields:=jsonb_set(fields,'{expiration}',jsonb_build_object('kind','estimate','suggestion',proposal->'expirationEstimate'));
   end if;
   result:=private.pantry_create_command(fields);
   if result ? 'error' then raise exception using errcode='P0002'; end if;
   items:=items||jsonb_build_array(result->'item');
  end loop;
 exception when no_data_found then return result;
 end;
 result:=jsonb_build_object('items',items);
 update private.scan_sessions set status='confirmed',version=version+1,confirmation_request=p_request,confirmation_response=result where id=s.id;
 return result;
end;
$$;

revoke pantry_writer from postgres granted by postgres;
commit;
