-- Run through a trusted SQL connection after all repository migrations are applied.
-- Assertions use generated test users. The transaction rolls back all test data.
begin;
set local statement_timeout='30s';
set local lock_timeout='5s';
select set_config('fridgefirst.verify_owner',gen_random_uuid()::text,true);
select set_config('fridgefirst.verify_other',gen_random_uuid()::text,true);
insert into auth.users(id,aud,role) values
(current_setting('fridgefirst.verify_owner')::uuid,'authenticated','authenticated'),
(current_setting('fridgefirst.verify_other')::uuid,'authenticated','authenticated');
set local role authenticated;
do $$
declare
 owner_id text:=current_setting('fridgefirst.verify_owner');
 other_id text:=current_setting('fridgefirst.verify_other');
 req_id uuid:=gen_random_uuid(); recipe_id uuid:=gen_random_uuid(); review_id uuid:=gen_random_uuid();
 constraints jsonb:='{"servings":1,"maxMinutes":30,"diets":[],"allergies":[],"excludedFoods":[],"equipment":["bowl"]}';
 document jsonb; result jsonb; claim jsonb; food jsonb; session_id uuid; review jsonb; confirmation jsonb; receipt jsonb; scan jsonb;
 rows_changed integer; denied boolean;
begin
 perform set_config('request.jwt.claim.sub',owner_id,true);
 result:=public.pantry_create(jsonb_build_object('name','Migration smoke test food','quantity',2,'unit','g','storageLocation','Fridge','addedOn',current_date::text,'expiration',jsonb_build_object('kind','unknown')));
 if result ? 'error' then raise exception 'Pantry create failed: %',result; end if;
 food:=result->'item';
 document:=jsonb_build_object('id',recipe_id,'schemaVersion',1,'title','Migration smoke test recipe','constraints',constraints);
 claim:=public.recipe_generation('claim',jsonb_build_object('requestId',req_id,'constraints',constraints));
 if claim->>'status' is distinct from 'claimed' then raise exception 'Generation claim failed: %',claim; end if;
 result:=public.recipe_generation('finish',jsonb_build_object('requestId',req_id,'claimToken',claim->'claimToken','documents',jsonb_build_array(document)));
 if result->'documents' is distinct from jsonb_build_array(document) then raise exception 'Generation save failed: %',result; end if;
 result:=public.recipe_read(recipe_id,20);
 if result->'document' is distinct from document then raise exception 'Recipe read failed: %',result; end if;
 result:=public.cooking_start(jsonb_build_object('requestId',gen_random_uuid(),'recipeId',recipe_id));
 if result ? 'error' then raise exception 'Cooking start failed: %',result; end if;
 session_id:=(result->'session'->>'id')::uuid;
 review:=jsonb_build_object('id',review_id,'sessionId',session_id,'lines',jsonb_build_array(jsonb_build_object('item',jsonb_build_object('id',food->'id','name',food->'name','quantity',food->'quantity','unit',food->'unit','version',food->'version'),'suggestedAmount',1)),'missing','[]'::jsonb);
 result:=public.cooking_review(session_id,review);
 if result->'review' is distinct from review then raise exception 'Deduction review failed: %',result; end if;
 select quantity into rows_changed from public.pantry_items where item_id=(food->>'id')::uuid;
 if rows_changed<>2 then raise exception 'Stock changed before confirmation'; end if;
 denied:=false;
 begin insert into public.reference_administrators(user_id) values(owner_id::uuid); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'User provisioned themselves as admin'; end if;
 with changed as (update public.shelf_life_references set shelf_life_days=shelf_life_days returning 1) select count(*) into rows_changed from changed;
 if rows_changed<>0 then raise exception 'Nonadmin updated shared references'; end if;
 perform set_config('request.jwt.claim.sub',other_id,true);
 result:=public.recipe_read(recipe_id,20);
 if result->'error'->>'code' is distinct from 'not_found' then raise exception 'Recipe ownership failed: %',result; end if;
 result:=public.cooking_read(session_id,20);
 if result->'error'->>'code' is distinct from 'not_found' then raise exception 'Session ownership failed: %',result; end if;
 if exists(select 1 from public.pantry_items where item_id=(food->>'id')::uuid) then raise exception 'Pantry ownership failed'; end if;
 perform set_config('request.jwt.claim.sub',owner_id,true);
 confirmation:=jsonb_build_object('requestId',gen_random_uuid(),'reviewId',review_id,'deductions',jsonb_build_array(jsonb_build_object('itemId',food->'id','amount',1)));
 receipt:=public.cooking_confirm(session_id,confirmation);
 if receipt->'session'->>'status' is distinct from 'completed' or jsonb_array_length(receipt->'entries')<>1 then raise exception 'Confirmation failed: %',receipt; end if;
 result:=public.cooking_confirm(session_id,confirmation);
 if result is distinct from (receipt || '{"replayed":true}'::jsonb) then raise exception 'Completion replay failed: %',result; end if;
 select quantity into rows_changed from public.pantry_items where item_id=(food->>'id')::uuid;
 if rows_changed<>1 then raise exception 'Stock was not deducted exactly once'; end if;
 result:=public.scan_create('{"kind":"grocery_photo","images":[{"contentType":"image/png","size":10}]}'::jsonb);
 if result ? 'error' then raise exception 'Scan create failed: %',result; end if;
 scan:=result->'scan';
 result:=public.account_scans();
 if jsonb_array_length(result->'scans')<>1 or result->'scans'->0->>'id' is distinct from scan->>'id' then raise exception 'Account history failed: %',result; end if;
 perform set_config('request.jwt.claim.sub',other_id,true);
 result:=public.account_scans();
 if result is distinct from '{"scans":[]}'::jsonb then raise exception 'Account history ownership failed: %',result; end if;
 perform set_config('request.jwt.claim.sub',owner_id,true);
 result:=public.account_prepare_delete();
 if result ? 'error' or result->'scans'->0->>'status' is distinct from 'failed' then raise exception 'Deletion preparation failed: %',result; end if;
 result:=public.scan_create('{"kind":"grocery_photo","images":[{"contentType":"image/png","size":10}]}'::jsonb);
 if result->'error'->>'code' is distinct from 'conflict' then raise exception 'Deletion upload guard failed: %',result; end if;
end $$;
reset role;
insert into public.reference_administrators(user_id) values(current_setting('fridgefirst.verify_owner')::uuid);
set local role authenticated;
do $$
declare ref_id uuid; affected integer;
begin
 perform set_config('request.jwt.claim.sub',current_setting('fridgefirst.verify_owner'),true);
 insert into public.shelf_life_references(food_name,storage_location,shelf_life_days,source_name,source_url,source_accessed_on,assumptions)
 values('Migration smoke test reference '||gen_random_uuid()::text,'Fridge',3,'Migration verification','https://supabase.com/docs',current_date,'Temporary transaction only') returning reference_id into ref_id;
 update public.shelf_life_references set active=false,version=2 where reference_id=ref_id and version=1;
 get diagnostics affected=row_count;
 if affected<>1 then raise exception 'Admin deactivation failed'; end if;
 update public.shelf_life_references set active=true,version=3 where reference_id=ref_id and version=2;
 get diagnostics affected=row_count;
 if affected<>1 then raise exception 'Admin restoration failed'; end if;
end $$;
reset role;
do $$
declare uid uuid:=current_setting('fridgefirst.verify_owner')::uuid;
begin
 delete from auth.users where id=uid;
 if exists(select 1 from private.recipe_generations where user_id=uid)
 or exists(select 1 from private.recipe_documents where user_id=uid)
 or exists(select 1 from private.cooking_sessions where user_id=uid)
 or exists(select 1 from private.cooking_reviews where user_id=uid)
 or exists(select 1 from private.account_deletions where user_id=uid)
 or exists(select 1 from private.scan_sessions where user_id=uid)
 or exists(select 1 from public.pantry_items where user_id=uid)
 or exists(select 1 from public.inventory_transactions where user_id=uid)
 or exists(select 1 from public.reference_administrators where user_id=uid)
 then raise exception 'Account cascade left owned rows'; end if;
 if not exists(select 1 from auth.users where id=current_setting('fridgefirst.verify_other')::uuid) then raise exception 'Cascade affected another account'; end if;
end $$;
rollback;
select 'passed: recipe persistence, cooking review, atomic deduction and replay, ownership, scan history, deletion guard and cascades, reference admin access; all test data rolled back' as verification;
