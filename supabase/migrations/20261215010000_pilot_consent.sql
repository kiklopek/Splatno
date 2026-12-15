-- Existing auto_booking defaults do not constitute consent to the pilot.
alter table public.organizations
  add column pilot_approved_by uuid,
  add column pilot_approved_at timestamptz,
  add constraint pilot_consent_pair check (
    (pilot_approved_by is null and pilot_approved_at is null)
    or (pilot_approved_by is not null and pilot_approved_at is not null and auto_booking = 'vs')
  );
revoke update (pilot_approved_by, pilot_approved_at), insert (pilot_approved_by, pilot_approved_at)
  on public.organizations from authenticated, anon;

alter table public.bank_statement_imports add column pilot_metered boolean not null default false;
revoke update (pilot_metered), insert (pilot_metered) on public.bank_statement_imports from authenticated, anon;

-- Read-only recomputation. Reversed allocations no longer count in the original month.
-- Never use this snapshot as a Stripe meter.
create function public.pilot_usage(target_org uuid, month_start date)
returns table(issued bigint, closed bigint, late bigint)
language sql stable security invoker set search_path = '' as $$
  with receipts as (
    select i.id, i.due_date, max(p.booked_on) as booked,
      max(a.committed_at) at time zone 'Europe/Prague' as completed
    from public.invoices i
    join public.bank_payment_allocations a on a.organization_id=i.organization_id
      and a.invoice_id=i.id and a.is_committed
    left join public.bank_payments p on p.organization_id=i.organization_id and p.id=a.bank_payment_id
    left join public.bank_statement_entries e on e.organization_id=i.organization_id
      and e.id=a.statement_entry_id and e.bank_payment_id=p.id
    left join public.bank_statement_imports s on s.organization_id=i.organization_id and s.id=e.import_id
    where i.organization_id=target_org and i.status='paid' and i.amount=i.paid_amount and i.amount>0
      and i.issue_date is not null
    group by i.id,i.due_date,i.amount
    having sum(a.amount)=i.amount and bool_and(coalesce(
      a.amount>0 and not a.is_manual_partial and a.committed_at is not null
      and p.source='bank_import' and p.match_reason is not null and p.match_status in ('matched','split')
      and p.unmatched_at is null and p.currency=i.currency and p.booked_on>=i.issue_date
      and e.proposal_confidence='safe' and s.pilot_metered and s.bank_code='0100' and s.format_dialect='km'
      and not s.account_mismatch and s.error_count=0, false))
  )
  select (select count(*) from public.invoices i where i.organization_id=target_org
    and i.issue_date>=month_start and i.issue_date<month_start+interval '1 month'),
    count(*), count(*) filter(where booked>due_date)
  from receipts where completed>=month_start and completed<month_start+interval '1 month'
$$;
revoke all on function public.pilot_usage(uuid,date) from public, anon, authenticated;
grant execute on function public.pilot_usage(uuid,date) to service_role;
