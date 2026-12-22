begin;
do $$
declare
  org_a uuid:=gen_random_uuid(); org_b uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid();
  invoice_a uuid:=gen_random_uuid(); invoice_b uuid:=gen_random_uuid(); payment_a uuid:=gen_random_uuid(); result jsonb;
begin
  insert into auth.users(id,email) values(actor,'api-payments@example.com');
  insert into public.organizations(id,name,ico) values(org_a,'Payments A','12345678'),(org_b,'Payments B','87654321');
  insert into public.organization_members(organization_id,user_id,email,role) values(org_a,actor,'api-payments@example.com','admin');
  insert into public.subscriptions(organization_id,status,billing_exempt) values(org_a,'active',true);
  insert into public.invoices(id,organization_id,invoice_number,counterparty_name,counterparty_email,amount_without_vat,vat_rate,amount,currency,issue_date,due_date,created_by)
    values(invoice_a,org_a,'API-P1','Buyer','buyer@example.com',100,21,121,'CZK',current_date,current_date,actor),
      (invoice_b,org_a,'API-P2','Buyer','buyer@example.com',200,21,242,'CZK',current_date,current_date,actor);
  set local role service_role;
  perform public.record_pilot_bill(org_a,actor,payment_a,0,'open','Supplier','AP001',current_date,5035,'CZK');
  perform public.record_pilot_bill(org_a,actor,payment_a,1,'payment',minor=>1005);
  if (select amount_minor from public.pilot_cash_items(org_a) where id=payment_a) is distinct from 4030 then raise exception 'partial'; end if;
  begin
    perform public.record_pilot_bill(org_a,actor,payment_a,2,'payment',minor=>4031);
    raise exception 'overpayment';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.record_pilot_bill(org_a,actor,payment_a,1,'payment',minor=>1005);
    raise exception 'stale revision';
  exception when serialization_failure then null; end;
  perform public.record_pilot_bill(org_a,actor,payment_a,2,'settled');
  perform public.record_pilot_bill(org_a,actor,payment_a,3,'open');
  if (select amount_minor from public.pilot_cash_items(org_a) where id=payment_a) is distinct from 4030 then raise exception 'reopen lost previous payment'; end if;
  perform public.record_pilot_bill(org_a,actor,payment_a,4,'reverse');
  perform public.record_pilot_bill(org_a,actor,payment_a,5,'edit','New Supplier','AP002',current_date+3,9000,'EUR');
  if not exists(select from public.pilot_cash_items(org_a) where id=payment_a and amount_minor=9000 and currency='EUR' and due=current_date+3) then raise exception 'edit'; end if;
  perform public.record_pilot_bill(org_a,actor,payment_a,6,'payment',minor=>9000);
  if exists(select from public.pilot_cash_items(org_a) where id=payment_a) then raise exception 'paid still open'; end if;
  if (select count(*) from public.pilot_bill_events where bill_id=payment_a)<>7 then raise exception 'history'; end if;
  if public.list_pilot_bills(org_a,'settled','supplier',1)->>'total' is distinct from '1' then raise exception 'archive'; end if;
  if public.list_pilot_bills(org_b,'all','',1)->>'total' is distinct from '0' then raise exception 'tenant'; end if;
  result:=public.pilot_bill_history(org_a,payment_a,1);
  if result#>>'{0,action}' is distinct from 'payment' or result#>>'{5,snapshot,paid_minor}' is distinct from '1005' or
    result#>>'{5,snapshot,document_number}' is distinct from 'AP001' then raise exception 'incorrect snapshot'; end if;
  if public.pilot_bill_history(org_b,payment_a,1) is distinct from '[]'::jsonb then raise exception 'cross-tenant history'; end if;
  if has_function_privilege('authenticated','public.list_pilot_bills(uuid,text,text,integer)','execute') then raise exception 'exposed'; end if;
end $$;
rollback;
