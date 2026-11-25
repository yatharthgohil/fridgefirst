begin;

grant pantry_writer, pantry_executor to postgres with set true;
grant create on schema private to pantry_writer;
grant create on schema public to pantry_executor;

create table private.recipe_generations (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  constraints jsonb not null check (jsonb_typeof(constraints) = 'object'),
  claim_token uuid not null default gen_random_uuid(),
  status text not null default 'pending' check (status in ('pending','ready','failed')),
  documents jsonb,
  created_at timestamptz not null default now(),
  primary key(user_id,request_id),
  check ((status='ready' and jsonb_typeof(documents)='array') or (status<>'ready' and documents is null))
);
create table private.recipe_documents (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  document jsonb not null check (jsonb_typeof(document)='object' and document->>'id'=id::text),
  created_at timestamptz not null default now()
);
create index recipe_documents_owner on private.recipe_documents(user_id,created_at desc,id);
create table private.cooking_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  recipe_id uuid not null,
  recipe jsonb not null,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  completion_request jsonb,
  receipt jsonb,
  unique(user_id,request_id),
  check ((completed_at is null and completion_request is null and receipt is null)
    or (completed_at is not null and completion_request is not null and receipt is not null))
);
create index cooking_sessions_owner on private.cooking_sessions(user_id,started_at desc,id);
create unique index cooking_completion_request on private.cooking_sessions(user_id,(completion_request->>'requestId')) where completed_at is not null;
create table private.cooking_reviews (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null references private.cooking_sessions(id) on delete cascade,
  review jsonb not null,
  created_at timestamptz not null default now()
);
create index cooking_reviews_owner on private.cooking_reviews(user_id,session_id);

do $$
declare t text;
begin
  foreach t in array array['recipe_generations','recipe_documents','cooking_sessions','cooking_reviews'] loop
    execute format('alter table private.%I enable row level security',t);
    execute format('create policy owner on private.%I to pantry_writer using (user_id=(select private.request_user_id())) with check (user_id=(select private.request_user_id()))',t);
    execute format('revoke all on private.%I from public,anon,authenticated,pantry_executor',t);
  end loop;
end $$;
grant select,insert,update on private.recipe_generations,private.cooking_sessions to pantry_writer;
grant select,insert on private.recipe_documents,private.cooking_reviews to pantry_writer;

create function private.cooking_session_json(s private.cooking_sessions) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('id',s.id,'recipe',s.recipe,'startedAt',s.started_at,
    'status',case when s.completed_at is null then 'cooking' else 'completed' end)
    || case when s.completed_at is null then '{}'::jsonb else jsonb_build_object('completedAt',s.completed_at) end;
$$;
revoke all on function private.cooking_session_json(private.cooking_sessions) from public,anon,authenticated,pantry_executor;
grant execute on function private.cooking_session_json(private.cooking_sessions) to pantry_writer;

create function private.recipe_generation_command(p_action text,p_request jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=private.request_user_id(); g private.recipe_generations; d jsonb; requested_id uuid;
begin
  if uid is null then return private.command_error('unauthorized','Authentication required'); end if;
  if jsonb_typeof(p_request) is distinct from 'object' or not coalesce(pg_input_is_valid(p_request->>'requestId','uuid'),false) then
    return private.command_error('validation','Invalid generation request');
  end if;
  requested_id:=(p_request->>'requestId')::uuid;
  perform pg_advisory_xact_lock(hashtextextended('recipe-generation:'||uid::text,0));
  select * into g from private.recipe_generations where user_id=uid and request_id=requested_id for update;
  if p_action='claim' then
    if p_request - array['requestId','constraints'] <> '{}' or jsonb_typeof(p_request->'constraints') is distinct from 'object' then
      return private.command_error('validation','Invalid generation request');
    end if;
    if found then
      if g.constraints <> p_request->'constraints' then return private.command_error('validation','Request ID was already used'); end if;
      if g.status='ready' then return jsonb_build_object('status','ready','documents',g.documents); end if;
      return private.command_error('conflict','Generation is unavailable for this request. Use a new request.');
    end if;
    insert into private.recipe_generations(user_id,request_id,constraints) values(uid,requested_id,p_request->'constraints') returning * into g;
    return jsonb_build_object('status','claimed','claimToken',g.claim_token);
  end if;
  if not found or g.claim_token::text is distinct from p_request->>'claimToken' or g.status<>'pending' then
    return private.command_error('conflict','Generation is unavailable for this request. Use a new request.');
  end if;
  if p_action='fail' then
    update private.recipe_generations set status='failed' where user_id=uid and recipe_generations.request_id=g.request_id;
    return jsonb_build_object('failed',true);
  end if;
  if p_action<>'finish' or jsonb_typeof(p_request->'documents') is distinct from 'array' or jsonb_array_length(p_request->'documents')>3 then
    return private.command_error('validation','Invalid recipe documents');
  end if;
  for d in select value from jsonb_array_elements(p_request->'documents') loop
    if jsonb_typeof(d) is distinct from 'object' or not coalesce(pg_input_is_valid(d->>'id','uuid'),false)
      or d->'constraints' is distinct from g.constraints or d->'schemaVersion' is distinct from '1'::jsonb then
      return private.command_error('validation','Invalid recipe document');
    end if;
  end loop;
  for d in select value from jsonb_array_elements(p_request->'documents') loop
    insert into private.recipe_documents(id,user_id,document) values((d->>'id')::uuid,uid,d);
  end loop;
  update private.recipe_generations set status='ready',documents=p_request->'documents' where user_id=uid and recipe_generations.request_id=g.request_id;
  return jsonb_build_object('documents',p_request->'documents');
exception when others then return private.command_error('server','Recipe operation unavailable');
end $$;

create function private.recipe_read_command(p_id uuid,p_limit integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d jsonb; uid uuid:=private.request_user_id();
begin
  if uid is null then return private.command_error('unauthorized','Authentication required'); end if;
  if p_id is not null then
    select document into d from private.recipe_documents where id=p_id and user_id=uid;
    if not found then return private.command_error('not_found','Recipe not found'); end if;
    return jsonb_build_object('document',d);
  end if;
  if p_limit is null or p_limit not between 1 and 100 then return private.command_error('validation','Invalid limit'); end if;
  return jsonb_build_object('documents',coalesce((select jsonb_agg(document order by created_at desc,id) from
    (select * from private.recipe_documents where user_id=uid order by created_at desc,id limit p_limit) d),'[]'::jsonb));
exception when others then return private.command_error('server','Recipe read unavailable');
end $$;

create function private.cooking_start_command(p_request jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=private.request_user_id(); s private.cooking_sessions; d jsonb;
begin
  if uid is null then return private.command_error('unauthorized','Authentication required'); end if;
  if jsonb_typeof(p_request) is distinct from 'object' or p_request - array['requestId','recipeId'] <> '{}'
    or not coalesce(pg_input_is_valid(p_request->>'requestId','uuid'),false) or not coalesce(pg_input_is_valid(p_request->>'recipeId','uuid'),false) then
    return private.command_error('validation','Invalid cooking request');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('cooking-start:'||uid::text||':'||(p_request->>'requestId'),0));
  select * into s from private.cooking_sessions where user_id=uid and request_id=(p_request->>'requestId')::uuid;
  if found then
    if s.recipe_id::text<>p_request->>'recipeId' then return private.command_error('validation','Request ID was already used'); end if;
    return jsonb_build_object('session',private.cooking_session_json(s),'replayed',true);
  end if;
  select document into d from private.recipe_documents where id=(p_request->>'recipeId')::uuid and user_id=uid;
  if not found then return private.command_error('not_found','Recipe not found'); end if;
  insert into private.cooking_sessions(user_id,request_id,recipe_id,recipe)
    values(uid,(p_request->>'requestId')::uuid,(p_request->>'recipeId')::uuid,d) returning * into s;
  return jsonb_build_object('session',private.cooking_session_json(s),'replayed',false);
exception when others then return private.command_error('server','Cooking session unavailable');
end $$;

create function private.cooking_read_command(p_id uuid,p_limit integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=private.request_user_id(); s private.cooking_sessions;
begin
  if uid is null then return private.command_error('unauthorized','Authentication required'); end if;
  if p_id is not null then
    select * into s from private.cooking_sessions where id=p_id and user_id=uid;
    if not found then return private.command_error('not_found','Cooking session not found'); end if;
    return jsonb_build_object('session',private.cooking_session_json(s),'replayed',false);
  end if;
  if p_limit is null or p_limit not between 1 and 100 then return private.command_error('validation','Invalid limit'); end if;
  return jsonb_build_object('sessions',coalesce((select jsonb_agg(private.cooking_session_json(saved) order by saved.started_at desc,saved.id)
    from (select * from private.cooking_sessions where user_id=uid order by started_at desc,id limit p_limit) saved),'[]'::jsonb));
exception when others then return private.command_error('server','Cooking read unavailable');
end $$;

create function private.cooking_review_command(p_id uuid,p_review jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=private.request_user_id(); s private.cooking_sessions; line jsonb; p public.pantry_items;
begin
  if uid is null then return private.command_error('unauthorized','Authentication required'); end if;
  select * into s from private.cooking_sessions where id=p_id and user_id=uid for update;
  if not found then return private.command_error('not_found','Cooking session not found'); end if;
  if s.completed_at is not null then return private.command_error('conflict','Cooking session is already completed'); end if;
  if jsonb_typeof(p_review) is distinct from 'object' or p_review - array['id','sessionId','lines','missing'] <> '{}'
    or p_review->>'sessionId' is distinct from p_id::text or not coalesce(pg_input_is_valid(p_review->>'id','uuid'),false)
    or jsonb_typeof(p_review->'lines') is distinct from 'array' or jsonb_typeof(p_review->'missing') is distinct from 'array'
    or jsonb_array_length(p_review->'lines')>100 or jsonb_array_length(p_review->'missing')>20 then
    return private.command_error('validation','Invalid deduction review');
  end if;
  if (select count(distinct value->'item'->>'id') from jsonb_array_elements(p_review->'lines'))<>jsonb_array_length(p_review->'lines') then
    return private.command_error('validation','Duplicate review items');
  end if;
  for line in select value from jsonb_array_elements(p_review->'lines') order by value->'item'->>'id' loop
    if not coalesce(pg_input_is_valid(line->'item'->>'id','uuid'),false)
      or not private.valid_quantity(line->'suggestedAmount') or (line->>'suggestedAmount')::numeric<=0 then
      return private.command_error('validation','Invalid review item');
    end if;
    select * into p from public.pantry_items where item_id=(line->'item'->>'id')::uuid and user_id=uid for update;
    if not found then return private.command_error('conflict','Pantry changed. Review deductions again.'); end if;
    if p.status<>'active' or line->'item' is distinct from jsonb_build_object('id',p.item_id,'name',p.name,'quantity',p.quantity,'unit',p.unit,'version',p.version)
      or (line->>'suggestedAmount')::numeric>p.quantity then
      return private.command_error('conflict','Pantry changed. Review deductions again.');
    end if;
  end loop;
  insert into private.cooking_reviews(id,user_id,session_id,review) values((p_review->>'id')::uuid,uid,p_id,p_review);
  return jsonb_build_object('review',p_review);
exception when others then return private.command_error('server','Review unavailable');
end $$;

create function private.cooking_confirm_command(p_id uuid,p_request jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=private.request_user_id(); s private.cooking_sessions; r private.cooking_reviews;
  d jsonb; line jsonb; p public.pantry_items; t public.inventory_transactions;
  amount numeric; canonical jsonb; items jsonb:='[]'; entries jsonb:='[]'; response jsonb;
begin
  if uid is null then return private.command_error('unauthorized','Authentication required'); end if;
  if jsonb_typeof(p_request) is distinct from 'object' or p_request - array['requestId','reviewId','deductions'] <> '{}'
    or not coalesce(pg_input_is_valid(p_request->>'requestId','uuid'),false) or not coalesce(pg_input_is_valid(p_request->>'reviewId','uuid'),false)
    or jsonb_typeof(p_request->'deductions') is distinct from 'array' or jsonb_array_length(p_request->'deductions')>100 then
    return private.command_error('validation','Invalid completion request');
  end if;
  for d in select value from jsonb_array_elements(p_request->'deductions') loop
    if jsonb_typeof(d) is distinct from 'object' or d - array['itemId','amount'] <> '{}'
      or not coalesce(pg_input_is_valid(d->>'itemId','uuid'),false) or not private.valid_quantity(d->'amount') then
      return private.command_error('validation','Invalid deduction');
    end if;
  end loop;
  if (select count(distinct value->>'itemId') from jsonb_array_elements(p_request->'deductions'))<>jsonb_array_length(p_request->'deductions') then
    return private.command_error('validation','Duplicate deduction items');
  end if;
  canonical:=p_request || jsonb_build_object('deductions',coalesce((select jsonb_agg(value order by value->>'itemId') from jsonb_array_elements(p_request->'deductions')),'[]'::jsonb));
  perform pg_advisory_xact_lock(hashtextextended('cooking-confirm:'||uid::text||':'||(p_request->>'requestId'),0));
  if exists(select 1 from private.cooking_sessions where user_id=uid and id<>p_id and completion_request->>'requestId'=p_request->>'requestId') then
    return private.command_error('validation','Request ID was already used for a different completion');
  end if;
  select * into s from private.cooking_sessions where id=p_id and user_id=uid for update;
  if not found then return private.command_error('not_found','Cooking session not found'); end if;
  if s.completed_at is not null then
    if s.completion_request=canonical then return s.receipt || '{"replayed":true}'::jsonb; end if;
    if s.completion_request->>'requestId'=p_request->>'requestId' then return private.command_error('validation','Request ID was already used for a different completion'); end if;
    return private.command_error('conflict','Cooking session is already completed');
  end if;
  select * into r from private.cooking_reviews where id=(p_request->>'reviewId')::uuid and session_id=p_id and user_id=uid;
  if not found then return private.command_error('not_found','Deduction review not found'); end if;
  for d in select value from jsonb_array_elements(canonical->'deductions') loop
    select value into line from jsonb_array_elements(r.review->'lines') where value->'item'->>'id'=d->>'itemId';
    if not found then return private.command_error('validation','Deduction is outside the review'); end if;
    select * into p from public.pantry_items where item_id=(d->>'itemId')::uuid and user_id=uid for update;
    if not found then return private.command_error('conflict','Pantry changed. Review deductions again.'); end if;
    if p.status<>'active' or p.version::text<>line->'item'->>'version' or to_jsonb(p.quantity)<>line->'item'->'quantity' or p.unit<>line->'item'->>'unit' then
      return private.command_error('conflict','Pantry changed. Review deductions again.');
    end if;
    if (d->>'amount')::numeric>p.quantity or p.version=9007199254740991 then return private.command_error('validation','Deduction exceeds available stock or version limit'); end if;
  end loop;
  for d in select value from jsonb_array_elements(canonical->'deductions') loop
    amount:=(d->>'amount')::numeric;
    if amount=0 then continue; end if;
    update public.pantry_items set quantity=quantity-amount,version=version+1,updated_at=clock_timestamp(),
      status=case when quantity=amount then 'consumed' else 'active' end
      where item_id=(d->>'itemId')::uuid and user_id=uid returning * into p;
    insert into public.inventory_transactions(user_id,item_id,item_name,operation,quantity_delta,unit)
      values(uid,p.item_id,p.name,'recipe_deduction',-amount,p.unit) returning * into t;
    items:=items || jsonb_build_array(private.pantry_item_json(p));
    entries:=entries || jsonb_build_array(private.inventory_history_json(t));
  end loop;
  s.completed_at:=clock_timestamp();
  response:=jsonb_build_object('session',private.cooking_session_json(s),'items',items,'entries',entries,'replayed',false);
  update private.cooking_sessions set completed_at=s.completed_at,completion_request=canonical,receipt=response where id=s.id and user_id=uid;
  return response;
exception when others then return private.command_error('server','Completion unavailable');
end $$;

create function public.recipe_generation(p_action text,p_request jsonb) returns jsonb
language sql security definer set search_path='' as $$ select private.recipe_generation_command(p_action,p_request); $$;
create function public.recipe_read(p_id uuid default null,p_limit integer default 20) returns jsonb
language sql stable security definer set search_path='' as $$ select private.recipe_read_command(p_id,p_limit); $$;
create function public.cooking_start(p_request jsonb) returns jsonb
language sql security definer set search_path='' as $$ select private.cooking_start_command(p_request); $$;
create function public.cooking_read(p_id uuid default null,p_limit integer default 20) returns jsonb
language sql stable security definer set search_path='' as $$ select private.cooking_read_command(p_id,p_limit); $$;
create function public.cooking_review(p_id uuid,p_review jsonb) returns jsonb
language sql security definer set search_path='' as $$ select private.cooking_review_command(p_id,p_review); $$;
create function public.cooking_confirm(p_id uuid,p_request jsonb) returns jsonb
language sql security definer set search_path='' as $$ select private.cooking_confirm_command(p_id,p_request); $$;

do $$
declare signature text;
begin
  foreach signature in array array['recipe_generation(text,jsonb)','recipe_read(uuid,integer)','cooking_start(jsonb)','cooking_read(uuid,integer)','cooking_review(uuid,jsonb)','cooking_confirm(uuid,jsonb)'] loop
    execute 'alter function public.'||signature||' owner to pantry_executor';
    execute 'revoke all on function public.'||signature||' from public,anon';
    execute 'grant execute on function public.'||signature||' to authenticated';
    signature:=replace(signature,'(','_command(');
    execute 'alter function private.'||signature||' owner to pantry_writer';
    execute 'revoke all on function private.'||signature||' from public,anon,authenticated';
    execute 'grant execute on function private.'||signature||' to pantry_executor';
  end loop;
end $$;
revoke create on schema private from pantry_writer;
revoke create on schema public from pantry_executor;
revoke pantry_writer,pantry_executor from postgres granted by postgres;
commit;
