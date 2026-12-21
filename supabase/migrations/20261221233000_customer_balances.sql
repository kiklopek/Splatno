-- Service-only, called after checking workspace access. Keep the currency in every subtotal.
create function public.customer_balances(target_org uuid)
returns table(id uuid, name text, ico text, dic text, address text, email text, phone text, notes text,
  invoice_count bigint, last_invoice_date date, reminder_policy_name text, balances jsonb)
language sql stable security invoker set search_path = '' as $$
  with sums as (
    select i.customer_id, i.currency, count(*) as n, max(i.issue_date) as last_date,
      coalesce(sum(i.amount) filter(where i.status <> 'cancelled'),0) as total_invoiced,
      coalesce(sum(i.amount - i.paid_amount) filter(where i.status in ('pending','overdue')),0) as outstanding,
      coalesce(sum(i.amount - i.paid_amount) filter(where i.status = 'overdue'),0) as overdue_amount
    from public.invoices i where i.organization_id = target_org and i.customer_id is not null
    group by i.customer_id, i.currency
  ), per_customer as (
    select customer_id, sum(n)::bigint as n, max(last_date) as last_date,
      jsonb_agg(jsonb_build_object('currency',currency,'total_invoiced',total_invoiced,
        'outstanding',outstanding,'overdue_amount',overdue_amount) order by currency) as balances
    from sums group by customer_id
  )
  select c.id, c.name, c.ico, c.dic, c.address, c.email, c.phone, c.notes,
    coalesce(s.n,0), s.last_date, r.name, coalesce(s.balances,'[]'::jsonb)
  from public.customers c
  left join per_customer s on s.customer_id=c.id
  left join public.counterparty_reminder_preferences p on p.organization_id=c.organization_id and p.counterparty_ico=c.ico
  left join public.reminder_policies r on r.organization_id=c.organization_id and r.id=p.reminder_policy_id
  where c.organization_id=target_org;
$$;
revoke all on function public.customer_balances(uuid) from public, anon, authenticated;
grant execute on function public.customer_balances(uuid) to service_role;
