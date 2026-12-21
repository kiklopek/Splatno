begin;
do $$
declare
  org_a uuid:=gen_random_uuid(); org_b uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid();
  invoice_a uuid:=gen_random_uuid(); invoice_b uuid:=gen_random_uuid(); payment_a uuid:=gen_random_uuid(); payment_b uuid:=gen_random_uuid(); result jsonb;
begin
  insert into auth.users(id,email) values(actor,'api-payments@example.com');
  insert into public.organizations(id,name,ico) values(org_a,'Payments A','12345678'),(org_b,'Payments B','87654321');
  insert into public.organization_members(organization_id,user_id,email,role) values(org_a,actor,'api-payments@example.com','admin');
  insert into public.subscriptions(organization_id,status,billing_exempt) values(org_a,'active',true);
  insert into public.invoices(id,organization_id,invoice_number,counterparty_name,counterparty_email,amount_without_vat,vat_rate,amount,currency,issue_date,due_date,created_by)
    values(invoice_a,org_a,'API-P1','Buyer','buyer@example.com',100,21,121,'CZK',current_date,current_date,actor),
      (invoice_b,org_a,'API-P2','Buyer','buyer@example.com',200,21,242,'CZK',current_date,current_date,actor);
  set local role service_role;
  if has_table_privilege('authenticated','public.pilot_bills','select') then raise exception 'bill exposed'; end if;
  perform public.record_pilot_bill(org_a,actor,payment_a,0,'open','Supplier','AP001',current_date,5035,'CZK');
  if (select count(*) from public.pilot_cash_items(org_a)) <> 3 then raise exception 'cash items incomplete'; end if;
  if exists(select from public.pilot_cash_items(org_b)) then raise exception 'wrong firm'; end if;
  begin
    perform public.record_pilot_bill(org_b,actor,payment_b,0,'open','Supplier','AP002',current_date,44,'CZK');
    raise exception 'foreign user';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.record_pilot_bill(org_a,actor,payment_b,0,'open','supplier','ap001',current_date,5035,'CZK');
    raise exception 'duplicate';
  exception when unique_violation then null;
  end;
  perform public.record_pilot_bill(org_a,actor,payment_a,1,'settled');
  if exists(select from public.pilot_cash_items(org_a) where id=payment_a) then raise exception 'settled included'; end if;
  begin
    perform public.record_pilot_bill(org_a,actor,payment_a,1,'cancelled');
    raise exception 'lost update';
  exception when serialization_failure then null;
  end;
  perform public.record_pilot_bill(org_a,actor,payment_a,2,'open');
  if (select count(*) from public.pilot_bill_events where bill_id=payment_a) <> 3 then raise exception 'lost history'; end if;
end $$;
rollback;
