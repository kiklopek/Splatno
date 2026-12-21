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
  insert into public.bank_payments(id,organization_id,external_id,booked_on,amount,currency,match_status,created_at,matched_at)
    values(payment_a,org_a,'api-split',current_date,300,'CZK','split','2026-11-14T10:00:00Z',now()),(payment_b,org_a,'api-open',current_date,20,'CZK','unmatched','2026-11-14T10:01:00Z',null);
  insert into public.bank_payments(organization_id,external_id,booked_on,amount,currency,match_status)
    values(org_b,'api-foreign',current_date,50,'CZK','unmatched');
  insert into public.bank_payment_allocations(organization_id,bank_payment_id,invoice_id,amount,is_committed,created_by)
    values(org_a,payment_a,invoice_a,100,true,actor),(org_a,payment_a,invoice_b,200,true,actor),(org_a,payment_a,invoice_a,1,false,actor);
  set local role service_role;
  insert into public.bank_payments(organization_id,external_id,booked_on,amount,currency,match_status)
    select org_a,'test-'||n,current_date-n,10,'CZK','ambiguous' from generate_series(1,149) n;
  update public.bank_payments set counterparty_name='Alpha' where id=payment_a;
  update public.bank_payments set counterparty_name='Beta' where id=payment_b;
  if public.payment_archive(org_a,'','all','default',1)->'ids'->>0 is distinct from payment_b::text
    or public.payment_archive(org_a,'','all','amount_desc',1)->'ids'->>0 is distinct from payment_a::text
    or public.payment_archive(org_a,'api-','all','amount_asc',1)->'ids'->>0 is distinct from payment_b::text
    or public.payment_archive(org_a,'api-','all','name_asc',1)->'ids'->>0 is distinct from payment_a::text
    or public.payment_archive(org_a,'api-','all','name_desc',1)->'ids'->>0 is distinct from payment_b::text
    then raise exception 'incorrect archive ordering'; end if;
  result:=public.payment_archive(org_a,'','review','default',2);
  if (result->>'total')::int<>150 or jsonb_array_length(result->'ids')<>50 then raise exception 'missing second page %',result; end if;
  result:=public.payment_archive(org_a,'test-149','review','default',1);
  if (result->>'total')::int<>1 then raise exception 'oldest missing'; end if;
  result:=public.payment_archive(org_a,'API-P2','all','default',1);
  if (result->'ids'->>0) is distinct from payment_a::text then raise exception 'split invoice missing'; end if;
  result:=public.payment_archive(org_a,'api-foreign','all','default',1);
  if (result->>'total')::int<>0 then raise exception 'cross-company entry'; end if;
  insert into public.invoices(organization_id,invoice_number,counterparty_name,counterparty_email,amount_without_vat,vat_rate,amount,currency,issue_date,due_date,created_by)
    select org_a,'INV-'||n,'Buyer','buyer@example.com',100,21,121,'CZK',current_date,current_date+n,actor from generate_series(1,501) n;
  result:=public.list_open_invoice_candidates(org_a,actor,'INV-501',1,25);
  if (result->'invoices'->0->>'invoice_number') is distinct from 'INV-501' then raise exception 'missing invoice'; end if;
end $$;
rollback;
