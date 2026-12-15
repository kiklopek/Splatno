begin;
do $$
declare
 org uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); bill uuid; preview jsonb; outcome jsonb;
 imp uuid; entry uuid; pay uuid; allocation uuid; k int; symbol text;
begin
 insert into auth.users(id,email) values(actor,'corrections@example.invalid');
 insert into public.organizations(id,name,ico) values(org,'Test','27082440');
 insert into public.subscriptions(organization_id,status,plan,period,billing_exempt) values(org,'active','business','yearly',true);
 insert into public.organization_members(organization_id,user_id,email,role) values(org,actor,'corrections@example.invalid','admin');
 if has_table_privilege('authenticated','public.pilot_corrections','SELECT')
   or has_table_privilege('anon','public.pilot_corrections','SELECT')
   or has_table_privilege('service_role','public.pilot_corrections','INSERT,UPDATE,DELETE,TRUNCATE')
   or not has_table_privilege('service_role','public.pilot_corrections','SELECT')
 then raise exception 'incorrect pilot audit permissions'; end if;

 for k in 1..4 loop
   -- 1 regular automatic, 2 metered but manual, 3 release, 4 unassign.
   bill:=gen_random_uuid(); symbol:=(600+k)::text;
   insert into public.invoices(id,organization_id,invoice_number,counterparty_name,counterparty_email,
     amount_without_vat,vat_rate,amount,currency,issue_date,due_date,variable_symbol,created_by)
     values(bill,org,'INV-'||symbol,'Test','buyer@example.invalid',600+k,0,600+k,'CZK',current_date-1,current_date,symbol,actor);
   preview:=public.create_bank_statement_preview(org,actor,
     jsonb_build_object('source_format','gpc','original_filename','test.gpc','accepted_count',1,
       'file_hash',repeat(k::text,64),'automation_mode','automatic'),
     jsonb_build_array(jsonb_build_object('line_number',1,'record_type','075','disposition','accepted',
       'external_id','id-'||symbol,'booked_on',current_date,'amount',600+k,'currency','CZK','variable_symbol',symbol,
       'fingerprint',repeat(k::text,64),'proposal_kind','exact','proposal_reason','VS','proposal_confidence','safe',
       'proposed_invoice_ids',jsonb_build_array(bill))));
   imp:=(preview->>'id')::uuid; entry:=(preview#>>'{entries,0,id}')::uuid;
   update public.bank_statement_imports set pilot_metered=k<>1,bank_code='0100',format_dialect='km' where id=imp;
   if k=3 then
     begin
       perform public.reconcile_bank_statement(org,actor,imp,1,true,false);
       if not exists(select 1 from public.pilot_corrections where organization_id=org and invoice_id=bill) then
         raise exception 'assignment not captured';
       end if;
       raise exception 'rollback_probe';
     exception when raise_exception then if sqlerrm<>'rollback_probe' then raise; end if;
     end;
     if exists(select 1 from public.pilot_corrections where organization_id=org) then raise exception 'rollback left audit'; end if;
   end if;
   outcome:=public.reconcile_bank_statement(org,actor,imp,1,k<>2,false);
   if outcome->>'imported' is distinct from '1' then raise exception 'import failed %',outcome; end if;
   -- The assignment has to be on record from the first successful reconcile, not
   -- only once the idempotent repeat below has run over the same entry.
   if k>=3 and not exists(select 1 from public.pilot_corrections
     where organization_id=org and invoice_id=bill and event_type='allocated')
   then raise exception 'assignment not captured on first reconcile %',k; end if;
   perform public.reconcile_bank_statement(org,actor,imp,1,k<>2,false);
   select id,bank_payment_id into strict allocation,pay from public.bank_payment_allocations
     where statement_entry_id=entry and is_committed;
   update public.bank_payment_allocations set amount=amount where id=allocation;
   if k=3 then perform public.release_statement_entry(org,actor,entry);
   else perform public.unassign_bank_payment_allocations(org,pay,actor); end if;
   -- The allocation is removed before the payment, even on release.
   if (select array_agg(snapshot->>'currency') from public.payment_allocation_events
         where organization_id=org and allocation_id=allocation and operation='DELETE'
           and snapshot->>'is_committed'='true') is distinct from array['CZK']
   then raise exception 'missing or repeated reversal currency %',k; end if;
   if k<=2 then
     if exists(select 1 from public.pilot_corrections where organization_id=org) then raise exception 'non-pilot event'; end if;
   elsif (select array_agg(event_type order by id) from public.pilot_corrections where organization_id=org
      and invoice_id=bill and allocation_id=allocation and payment_id=pay and statement_entry_id=entry
      and amount=600+k and currency='CZK') is distinct from array['allocated','reversed']
     then raise exception 'incorrect pilot history %',k;
   end if;
 end loop;
 begin
   delete from public.pilot_corrections where organization_id=org;
   raise exception 'mutable audit';
 exception when raise_exception then if sqlerrm<>'audit_events_immutable' then raise; end if;
 end;
end $$;
rollback;
