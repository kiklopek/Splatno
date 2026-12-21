\set ON_ERROR_STOP on
begin;
do $$
declare
  org uuid := gen_random_uuid(); other_org uuid := gen_random_uuid();
  actor uuid := gen_random_uuid(); other_actor uuid := gen_random_uuid(); viewer uuid := gen_random_uuid();
  customer uuid; open_invoice uuid := gen_random_uuid(); partial_invoice uuid := gen_random_uuid();
  paid_invoice uuid := gen_random_uuid(); cancelled_invoice uuid := gen_random_uuid();
  result jsonb;
begin
  insert into auth.users(id, email) values (actor, actor::text || '@hlavica.cz'), (other_actor, other_actor::text || '@hlavica.cz'), (viewer, viewer::text || '@hlavica.cz');
  insert into public.organizations(id, name, ico) values (org, 'Contact fixture', '12345678'), (other_org, 'Other fixture', '87654321');
  -- Fixture: firmy mají trvalý přístup (bez řádku předplatného se nefakturuje).
  insert into public.subscriptions(organization_id, status, plan, period, billing_exempt)
    select o.id, 'active', 'business', 'yearly', true from public.organizations o
    where not exists (select 1 from public.subscriptions s where s.organization_id = o.id);
  insert into public.organization_members(organization_id, user_id, email, role) values
    (org, actor, actor::text || '@hlavica.cz', 'accounting'),
    (other_org, other_actor, other_actor::text || '@hlavica.cz', 'admin'),
    (org, viewer, viewer::text || '@hlavica.cz', 'viewer');

  insert into public.invoices(id, organization_id, invoice_number, counterparty_name, counterparty_ico, counterparty_email,
    amount_without_vat, vat_rate, amount, currency, issue_date, due_date, created_by)
  values
    (open_invoice, org, 'CONTACT-1', 'Customer', '87654321', 'old@example.cz', 100, 0, 100, 'CZK', current_date, current_date, actor),
    (partial_invoice, org, 'CONTACT-2', 'Customer', '87654321', 'old@example.cz', 100, 0, 100, 'EUR', current_date - 10, current_date - 1, actor),
    (paid_invoice, org, 'CONTACT-3', 'Customer', '87654321', 'old@example.cz', 100, 0, 100, 'CZK', current_date, current_date, actor),
    (cancelled_invoice, org, 'CONTACT-4', 'Customer', '87654321', 'old@example.cz', 100, 0, 100, 'CZK', current_date, current_date, actor),
    (gen_random_uuid(), org, 'CONTACT-5', 'Another customer', '87654322', 'unrelated@example.cz', 100, 0, 100, 'CZK', current_date, current_date, actor),
    (gen_random_uuid(), other_org, 'CONTACT-1', 'Other org customer', '87654321', 'other@example.cz', 100, 0, 100, 'CZK', current_date, current_date, other_actor);
  select customer_id into customer from public.invoices where id = open_invoice;
  perform public.confirm_manual_payment(org, partial_invoice, actor, 40, current_date);
  perform public.confirm_manual_payment(org, paid_invoice, actor, 100, current_date);
  update public.invoices set status = 'cancelled' where id = cancelled_invoice;
  if has_function_privilege('authenticated','public.customer_balances(uuid)','execute')
    or has_function_privilege('anon','public.customer_balances(uuid)','execute') then raise exception 'Exposed function'; end if;
  set local role service_role;
  select balances into strict result from public.customer_balances(org) where id = customer;
  if jsonb_array_length(result) is distinct from 2 or not (result @> '[{"currency":"CZK","total_invoiced":200,"outstanding":100},{"currency":"EUR","total_invoiced":100,"outstanding":60}]'::jsonb) then
    raise exception 'Wrong balance %',result;
  end if;
  if exists (select from public.customer_balances(other_org) where id=customer) then raise exception 'Cross-company totals'; end if;
end $$;
rollback;
