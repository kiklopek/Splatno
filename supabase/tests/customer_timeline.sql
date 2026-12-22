begin;
do $$
declare
  org uuid := 'ae000000-0000-4000-8000-000000000001';
  other uuid := 'ae000000-0000-4000-8000-000000000002';
  actor uuid := 'ae000000-0000-4000-8000-000000000003';
  customer uuid := 'ae000000-0000-4000-8000-000000000010';
  czk uuid := 'ae000000-0000-4000-8000-000000000021';
  eur uuid := 'ae000000-0000-4000-8000-000000000022';
  result jsonb; stamp timestamptz; seen text[]; ids text[] := '{}'; n integer;
begin
  insert into auth.users(id, email) values (actor, 'timeline@example.com');
  insert into public.organizations(id, name, ico) values (org, 'Timeline A', '27082440'), (other, 'Timeline B', '25596641');
  insert into public.organization_members(organization_id, user_id, email, role) values (org, actor, 'timeline@example.com', 'admin');
  insert into public.subscriptions(organization_id, status, billing_exempt) values (org, 'active', true);
  insert into public.customers(id, organization_id, name, ico) values (customer, org, 'Buyer', '25596641');
  if public.customer_timeline(org, customer, '', 1) <> '{"total":0,"currencies":[],"rows":[]}'::jsonb then raise exception 'empty state'; end if;
  insert into public.invoices(id, organization_id, customer_id, invoice_number, counterparty_name, counterparty_ico, counterparty_email, amount_without_vat, vat_rate, amount, currency, issue_date, due_date, created_by)
    values (czk, org, customer, 'T-1', 'Buyer', '25596641', 'buyer@example.com', 100, 21, 121, 'CZK', current_date - 5, current_date + 7, actor),
           (eur, org, customer, 'T-2', 'Buyer', '25596641', 'buyer@example.com', 10, 21, 12.10, 'EUR', current_date - 4, current_date + 7, actor);
  perform public.confirm_manual_payment(org, czk, actor, 21, current_date - 1);
  insert into public.reminder_log(organization_id, invoice_id, stage, scheduled_for, sent_to, status, sent_at)
    values (org, czk, 'before_due', current_date, 'buyer@example.com', 'sent', now()), (org, czk, 'on_due', current_date + 7, 'buyer@example.com', 'queued', null);
  select updated_at into stamp from public.invoices where id = eur;
  perform public.save_pilot_followup(org, eur, actor, 0, stamp, 'promise', current_date + 3, 'Zavolat');
  result := public.customer_timeline(org, customer, '', 1);
  select array_agg(distinct value->>'kind' order by value->>'kind') into seen from jsonb_array_elements(result->'rows');
  if (result->>'total')::int <> 5 or seen <> array['followup', 'invoice', 'payment', 'reminder'] or result->'currencies' <> '["CZK","EUR"]'
    then raise exception 'timeline %', result; end if;
  if (select (value->>'amount')::numeric from jsonb_array_elements(result->'rows') where value->>'kind' = 'payment') <> 21 then raise exception 'payment amount'; end if;
  result := public.customer_timeline(org, customer, 'EUR', 1);
  if (result->>'total')::int <> 2 or exists (select 1 from jsonb_array_elements(result->'rows') where value->>'currency' <> 'EUR') then raise exception 'currency mix'; end if;
  if (public.customer_timeline(other, customer, '', 1)->>'total')::int <> 0 then raise exception 'cross-company read'; end if;
  -- Pages neither repeat nor lose an event.
  insert into public.invoices(organization_id, customer_id, invoice_number, counterparty_name, counterparty_ico, counterparty_email, amount_without_vat, vat_rate, amount, currency, issue_date, due_date, created_by)
    select org, customer, 'P-' || g, 'Buyer', '25596641', 'buyer@example.com', 100, 21, 121, 'CZK', current_date, current_date + 7, actor from generate_series(1, 120) g;
  for n in 1..4 loop
    select ids || coalesce(array_agg(value->>'kind' || (value->>'key')), '{}') into ids from jsonb_array_elements(public.customer_timeline(org, customer, '', n)->'rows');
  end loop;
  if cardinality(ids) <> 125 or (select count(distinct x) from unnest(ids) x) <> 125 then raise exception 'pagination %', cardinality(ids); end if;
end $$;
do $$ begin
  if has_function_privilege('authenticated', 'public.customer_timeline(uuid,uuid,text,integer)', 'execute') then raise exception 'unexpected grant'; end if;
end $$;
rollback;
