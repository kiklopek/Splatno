\set ON_ERROR_STOP on
begin;
do $$
declare org uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); result jsonb; statement uuid; entry uuid; response jsonb; rows jsonb; bill uuid:=gen_random_uuid();
begin
  insert into auth.users(id,email) values(actor,'camt-test@hlavica.cz');
  insert into public.organizations(id,name,ico) values(org,'CAMT test','12345678');
  -- Fixture: firmy mají trvalý přístup (bez řádku předplatného se nefakturuje).
  insert into public.subscriptions(organization_id, status, plan, period, billing_exempt)
    select o.id, 'active', 'business', 'yearly', true from public.organizations o
    where not exists (select 1 from public.subscriptions s where s.organization_id = o.id);
  insert into public.organization_members(organization_id,user_id,email,role) values(org,actor,'camt-test@hlavica.cz','admin');
  set local role service_role;
  perform public.save_received_bill(org,actor,bill,0,'open','Supplier','FP01',current_date,10000,'CZK','00123');
  rows:=jsonb_build_array(jsonb_build_object('line_number',1,'record_type','075','fingerprint',repeat('d',64),'disposition','ignored','external_id','out:bank1',
    'booked_on',current_date,'amount',-100,'currency','CZK','variable_symbol','123','counterparty_name','Supplier'));
  result:=public.create_bank_statement_preview(org,actor,jsonb_build_object('source_format','gpc','original_filename','original.gpc','file_hash',repeat('d',64),
    'statement_account','19-2000145399/0800','ignored_count',1),rows);
  statement:=(result->>'id')::uuid;
  if public.outgoing_matches(org)<>'[]'::jsonb then raise exception 'uncommitted';end if;
  perform public.reconcile_bank_statement(org,actor,statement,1,false,false);
  result:=public.outgoing_matches(org);
  if jsonb_array_length(result)<>1 then raise exception 'missing match';end if;
  entry:=(result->0->>'entry_id')::uuid;
  if public.outgoing_matches(gen_random_uuid())<>'[]'::jsonb then raise exception 'other tenant';end if;
  if has_function_privilege('authenticated','public.confirm_outgoing(uuid,uuid,uuid,int,uuid)','execute') then raise exception 'public write';end if;
  begin
    perform public.save_received_bill(org,actor,gen_random_uuid(),0,'open','Supplier','FP02',current_date,10000,'CZK','123');
    if public.outgoing_matches(org)<>'[]'::jsonb then raise exception 'ambiguous';end if;
    raise sqlstate 'P0099';
  exception when sqlstate 'P0099' then null;end;
  -- A failed batch must not consume the movement or update any bill.
  declare other uuid:=gen_random_uuid(); parts jsonb;
  begin
    perform public.save_received_bill(org,actor,other,0,'open','Supplier','FP02',current_date,6000,'CZK','','01234567');
    begin
      perform public.save_received_bill(org,actor,gen_random_uuid(),0,'open','Another spelling','fp 02',current_date,500,'CZK','','01234567');
      raise exception 'duplicate ico';
    exception when unique_violation then null;end;
    if public.available_debits(org,1)->0->>'id' is distinct from entry::text then raise exception 'missing debit';end if;
    parts:=jsonb_build_array(jsonb_build_object('id',bill,'revision',1,'minor',4000),
      jsonb_build_object('id',other,'revision',1,'minor',6000));
    begin
      perform public.allocate_debit(org,actor,entry,jsonb_set(parts,'{0,minor}','3999'));
      raise exception 'incorrect sum';
    exception when invalid_parameter_value then null;end;
    begin
      perform public.allocate_debit(org,actor,entry,jsonb_set(parts,'{1,revision}','2'));
      raise exception 'stale split';
    exception when serialization_failure then null;end;
    begin
      perform public.allocate_debit(org,actor,entry,jsonb_set(parts,'{1,id}',to_jsonb(bill)));
      raise exception 'duplicate bill';
    exception when invalid_parameter_value then null;end;
    if public.allocate_debit(org,actor,entry,parts)<>2 then raise exception 'count';end if;
    if
      (select paid_minor from public.pilot_bills where id=bill)<>4000 or
      (select state from public.pilot_bills where id=other)<>'settled' or
      (select count(*) from public.pilot_bill_events where outgoing_entry=entry)<>2 then raise exception 'split';end if;
    if public.available_debits(org,1)<>'[]'::jsonb then raise exception 'consumed';end if;
    begin
      perform public.allocate_debit(org,actor,entry,parts);
      raise exception 'replay';
    exception when serialization_failure then null;end;
    raise sqlstate 'P0099';
  exception when sqlstate 'P0099' then null;end;
  -- Some real KB debits carry a zero-filled VS. Never use it to settle a bill.
  begin
    perform public.save_received_bill(org,actor,bill,1,'edit','Supplier','FP01',current_date,10000,'CZK','0000');
    reset role;
    update public.bank_statement_entries set variable_symbol='0' where id=entry and organization_id=org;
    set local role service_role;
    if public.outgoing_matches(org)<>'[]'::jsonb then raise exception 'zero VS';end if;
    raise sqlstate 'P0099';
  exception when sqlstate 'P0099' then null;end;
  perform public.record_pilot_bill(org,actor,bill,1,'payment',minor=>100);
  if public.outgoing_matches(org)<>'[]'::jsonb then raise exception 'partial';end if;
  begin
    perform public.confirm_outgoing(org,actor,bill,1,entry);
    raise exception 'stale';
  exception when serialization_failure then null;end;
  perform public.record_pilot_bill(org,actor,bill,2,'reverse');
  perform public.confirm_outgoing(org,actor,bill,3,entry);
  if public.outgoing_matches(org)<>'[]'::jsonb or exists(select from public.pilot_cash_items(org) where id=bill) then raise exception 'not settled';end if;
  perform public.record_pilot_bill(org,actor,bill,4,'open');
  if public.outgoing_matches(org)<>'[]'::jsonb then raise exception 'replay';end if;
end $$;
rollback;
