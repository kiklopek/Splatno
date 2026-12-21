\set ON_ERROR_STOP on
begin;
do $$
declare org uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); result jsonb;
begin
  insert into auth.users(id,email) values(actor,'dashboard-scroll@hlavica.cz');
  insert into public.organizations(id,name,ico) values(org,'Dashboard scroll test','27082440');
  -- Fixture: firmy mají trvalý přístup (bez řádku předplatného se nefakturuje).
  insert into public.subscriptions(organization_id, status, plan, period, billing_exempt)
    select o.id, 'active', 'business', 'yearly', true from public.organizations o
    where not exists (select 1 from public.subscriptions s where s.organization_id = o.id);
  insert into public.organization_members(organization_id,user_id,email,role)
    values(org,actor,'dashboard-scroll@hlavica.cz','admin');
  insert into public.invoices(organization_id,invoice_number,counterparty_name,counterparty_email,
    amount_without_vat,vat_rate,amount,currency,issue_date,due_date,status,next_reminder_at,created_by,created_at)
  select org,'SCROLL-'||n,'Test','test@example.cz',100,0,100,'CZK',current_date,current_date,
    'pending',now()+(n||' minutes')::interval,actor,now()+(n||' minutes')::interval
  from generate_series(1,60) n;
  result:=public.dashboard_summary(org,actor);
  if result->>'active_count' is distinct from '60' then raise exception 'Summary counters were truncated'; end if;
  -- The scrollable lists use the dated snapshot. The legacy summary only returns a short preview.
  result:=public.dashboard_snapshot(org,actor,null,current_date);
  if jsonb_array_length(result->'recent') is distinct from 50 then raise exception 'Recent limit is not 50'; end if;
  if jsonb_array_length(result->'upcoming') is distinct from 50 then raise exception 'Upcoming limit is not 50'; end if;
  if result->>'active_count' is distinct from '60' then raise exception 'Summary counters were truncated'; end if;
end $$;
rollback;
