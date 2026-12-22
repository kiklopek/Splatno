-- One read-only history of a customer: issued documents, payments, messages and
-- agreements. Service-only, called after the workspace membership check. Every
-- branch filters the organization itself, so a foreign id returns nothing.
create function public.customer_timeline(target_org uuid, target_customer uuid, currency_filter text, page_number integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with docs as materialized (
    select i.id, i.invoice_number, i.currency, i.amount, i.issue_date, i.created_at
    from public.invoices i
    join public.customers c on c.id = i.customer_id and c.organization_id = target_org
    where i.organization_id = target_org and i.customer_id = target_customer
  ), scoped as materialized (
    select * from docs where currency_filter = '' or currency = currency_filter
  ), events as materialized (
    select 'invoice' as kind, d.id::text as key, d.issue_date as day, d.created_at as at, d.id as invoice_id,
      d.invoice_number as number, d.currency, d.amount, null::text as detail, null::text as state, null::date as follow_on
    from scoped d
    union all
    select 'cancelled', e.id::text, (e.created_at at time zone 'Europe/Prague')::date, e.created_at, d.id,
      d.invoice_number, d.currency, d.amount, null, null, null
    from scoped d join public.invoice_events e on e.invoice_id = d.id and e.organization_id = target_org
    where e.event_type = 'cancelled'
    union all
    -- The allocation, not the whole payment: a split payment shows only this invoice's part.
    select 'payment', a.id::text, p.booked_on, coalesce(a.committed_at, a.created_at), d.id,
      d.invoice_number, d.currency, a.amount, null, p.source, null
    from scoped d join public.bank_payment_allocations a on a.invoice_id = d.id and a.organization_id = target_org and a.is_committed
    join public.bank_payments p on p.id = a.bank_payment_id and p.organization_id = target_org
    union all
    select 'reminder', r.id::text, (coalesce(r.sent_at, r.updated_at) at time zone 'Europe/Prague')::date, coalesce(r.sent_at, r.updated_at), d.id,
      d.invoice_number, d.currency, null, r.stage,
      case when r.status = 'failed' then 'failed' else coalesce(r.delivery_status, 'accepted') end, null
    from scoped d join public.reminder_log r on r.invoice_id = d.id and r.organization_id = target_org
    where r.status in ('sent', 'failed')
    union all
    select 'email', m.id::text, (m.created_at at time zone 'Europe/Prague')::date, m.created_at, d.id,
      d.invoice_number, d.currency, null, m.recipient, m.status, null
    from scoped d join public.invoice_email_deliveries m on m.invoice_id = d.id and m.organization_id = target_org
    where m.status in ('accepted', 'failed')
    union all
    select 'followup', d.id::text || '/' || f.revision, (f.created_at at time zone 'Europe/Prague')::date, f.created_at, d.id,
      d.invoice_number, d.currency, null, f.note, f.kind, f.follow_on
    from scoped d join public.pilot_followups f on f.invoice_id = d.id and f.organization_id = target_org
  ), paged as (
    select * from events order by day desc, at desc, kind, key limit 50 offset (page_number - 1) * 50
  )
  select jsonb_build_object(
    'total', (select count(*) from events),
    'currencies', coalesce((select jsonb_agg(currency order by currency) from (select distinct currency from docs) c), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(to_jsonb(p) order by p.day desc, p.at desc, p.kind, p.key) from paged p), '[]'::jsonb));
$$;
revoke all on function public.customer_timeline(uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.customer_timeline(uuid, uuid, text, integer) to service_role;
