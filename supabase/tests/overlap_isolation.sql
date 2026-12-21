begin;
do $$
declare org uuid:=gen_random_uuid(); other_org uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid();
  imp uuid; item uuid; mode text; row_data jsonb; result jsonb;
begin
  insert into auth.users(id,email) values(actor,'review@example.invalid');
  insert into public.organizations(id,name,ico) values(org,'Review','27082440'),(other_org,'Second','25596641');
  insert into public.subscriptions(organization_id,status,plan,period,billing_exempt)
    values(org,'active','business','yearly',true),(other_org,'active','business','yearly',true);
  insert into public.organization_members(organization_id,user_id,email,role)
    values(org,actor,'review@example.invalid','accounting'),(other_org,actor,'review@example.invalid','accounting');
  foreach mode in array array['discarded','unrelated'] loop
    row_data:=jsonb_build_array(jsonb_build_object('line_number',1,'record_type','csv','fingerprint',repeat('a',64),
      'disposition','accepted','external_id',mode,'booked_on',current_date,'amount',123,'currency','CZK','variable_symbol','345'));
    result:=public.create_bank_statement_preview(org,actor,jsonb_build_object('source_format','csv','original_filename','a.csv',
      'file_hash',repeat(case when mode='discarded' then 'a' else 'b' end,64),'accepted_count',1),row_data);
    imp:=(result->>'id')::uuid;
    update public.bank_statement_entries set overlap_warning=true where import_id=imp returning id into item;
    insert into public.bank_payments(organization_id,external_id,booked_on,amount,currency,variable_symbol,imported_by)
      values(other_org,mode,current_date,123,'CZK','345',actor);
    if exists(select from public.statement_overlap_details(org,actor,item) where external_id=mode) then raise exception 'other tenant leaked'; end if;
    begin
      perform public.statement_overlap_details(other_org,actor,item);
      raise exception 'foreign entry accepted';
    exception when raise_exception then if sqlerrm<>'invalid_overlap_entry' then raise; end if;
    end;
    begin
      insert into public.bank_payments(organization_id,external_id,booked_on,amount,currency,variable_symbol,imported_by)
        values(org,mode,current_date,123,'CZK','345',actor);
      raise exception 'active warning ignored';
    exception when raise_exception then if sqlerrm<>'possible_duplicate' then raise; end if;
    end;
    if mode='discarded' then
      perform public.discard_bank_statement_import(org,actor,imp,(result->>'revision')::int,'test');
    else
      update public.bank_statement_entries set unrelated_at=now(),unrelated_by=actor where id=item;
    end if;
    begin
      perform public.statement_overlap_details(org,actor,item);
      raise exception 'inactive entry returned';
    exception when raise_exception then if sqlerrm<>'invalid_overlap_entry' then raise; end if;
    end;
    insert into public.bank_payments(organization_id,external_id,booked_on,amount,currency,variable_symbol,imported_by)
      values(org,mode,current_date,123,'CZK','345',actor);
  end loop;
end $$;
rollback;
