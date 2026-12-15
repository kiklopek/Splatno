begin;
do $$
declare
 org uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); legacy jsonb; scoped jsonb; meta jsonb;
 stored jsonb; result jsonb; current_entry uuid; rev int; original jsonb; pending jsonb;
begin
 insert into auth.users(id,email) values(actor,'csv@example.invalid');
 insert into public.organizations(id,name,ico) values(org,'CSV','27082440');
 insert into public.subscriptions(organization_id,status,plan,period,billing_exempt) values(org,'active','business','yearly',true);
 insert into public.organization_members(organization_id,user_id,email,role) values(org,actor,'csv@example.invalid','admin');
 if has_function_privilege('authenticated','public.create_csv_statement_preview(uuid,uuid,jsonb,jsonb)','EXECUTE') then raise exception 'CSV preview public'; end if;
 set local role service_role;
 legacy:=jsonb_build_object('line_number',1,'record_type','csv','disposition','accepted','fingerprint',repeat('a',64),
    'external_id','raw-id','currency','CZK','amount',100,'booked_on',current_date-2);
 scoped:=legacy||jsonb_build_object('external_id','csv1-'||repeat('b',64),'csv_original_id','raw-id',
    'fingerprint',repeat('b',64),'booked_on',current_date);
 meta:=jsonb_build_object('source_format','csv','original_filename','test.csv','accepted_count',1,
    'statement_account','CZ6508000000192000145399','automation_mode','automatic','file_hash',repeat('a',64));
 original:=public.create_csv_statement_preview(org,actor,meta,jsonb_build_array(legacy));
 perform public.reconcile_bank_statement(org,actor,(original->>'id')::uuid,1,false,false);
 begin
   perform public.create_csv_statement_preview(org,actor,meta,jsonb_build_array(scoped));
   raise exception 'changed identity generation accepted';
 exception when raise_exception then if sqlerrm<>'csv_account_changed' then raise; end if;
 end;
 meta:=meta||jsonb_build_object('file_hash',repeat('b',64));
 stored:=public.create_csv_statement_preview(org,actor,meta,jsonb_build_array(scoped));
 if stored#>>'{entries,0,csv_original_id}' is distinct from 'raw-id' or stored#>>'{entries,0,overlap_warning}' is distinct from 'true'
   then raise exception 'missing legacy warning %',stored; end if;
 if (select automation_mode from public.bank_statement_imports where id=(stored->>'id')::uuid)<>'shadow' then raise exception 'automatic CSV'; end if;
 begin
   perform public.create_csv_statement_preview(org,actor,meta||'{"statement_account":"other"}'::jsonb,jsonb_build_array(scoped));
   raise exception 'changed account accepted';
 exception when raise_exception then if sqlerrm<>'csv_account_changed' then raise; end if;
 end;
 current_entry:=(stored#>>'{entries,0,id}')::uuid;
 if not exists(select 1 from public.statement_overlap_details(org,actor,current_entry) where external_id='raw-id' and booked_on=current_date-2)
   then raise exception 'legacy detail missing'; end if;
 result:=public.reconcile_bank_statement(org,actor,(stored->>'id')::uuid,1,false,false);
 if result#>>'{errors,0,code}' is distinct from 'possible_duplicate' then raise exception 'manual bypass %',result; end if;
 rev:=(result->>'revision')::int;
 perform public.acknowledge_statement_overlap(org,actor,current_entry,rev);
 result:=public.reconcile_bank_statement(org,actor,(stored->>'id')::uuid,rev+1,false,false);
 if result->>'imported' is distinct from '1' then raise exception 'review failed %',result; end if;
 -- Reverse order. An old preview opened before the scoped row was committed must be checked again.
 legacy:=legacy||jsonb_build_object('external_id','raw-2','fingerprint',repeat('c',64),'amount',101);
 pending:=public.create_csv_statement_preview(org,actor,meta||jsonb_build_object('file_hash',repeat('c',64)),jsonb_build_array(legacy));
 scoped:=scoped||jsonb_build_object('external_id','csv1-'||repeat('d',64),'csv_original_id','raw-2','amount',101,'fingerprint',repeat('d',64));
 stored:=public.create_csv_statement_preview(org,actor,meta||jsonb_build_object('file_hash',repeat('d',64)),jsonb_build_array(scoped));
 result:=public.reconcile_bank_statement(org,actor,(stored->>'id')::uuid,1,false,false);
 if result->>'imported' is distinct from '1' then raise exception 'scoped failed %',result; end if;
 result:=public.reconcile_bank_statement(org,actor,(pending->>'id')::uuid,1,false,false);
 if result#>>'{errors,0,code}' is distinct from 'possible_duplicate' then raise exception 'reverse bypass %',result; end if;
 if not exists(select 1 from public.statement_overlap_details(org,actor,(pending#>>'{entries,0,id}')::uuid)
    where external_id='raw-2' and booked_on=current_date) then raise exception 'scoped detail missing'; end if;
end $$;
rollback;
