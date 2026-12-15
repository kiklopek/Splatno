-- A prospective audit of allocation transitions, NOT a billing ledger. One
-- payment can have several allocations. pilot_usage remains the source of
-- the simulated invoice count. No backfill inferred from mutable state.
-- Like audit_events, keep immutable UUID references rather than live FKs:
-- release_statement_entry removes both allocation and payment.
create table public.pilot_corrections (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  allocation_id uuid not null,
  invoice_id uuid not null,
  payment_id uuid not null,
  statement_entry_id uuid not null,
  event_type text not null check(event_type in ('allocated','reversed')),
  amount numeric(14,2) not null check(amount>0),
  currency text not null,
  committed_at timestamptz not null,
  recorded_at timestamptz not null default clock_timestamp()
);
create index pilot_corrections_org_recent on public.pilot_corrections(organization_id,id desc);
create index pilot_corrections_org_allocation on public.pilot_corrections(organization_id,allocation_id,id desc);
alter table public.pilot_corrections enable row level security;
revoke all on public.pilot_corrections from public,anon,authenticated,service_role;
revoke all on sequence public.pilot_corrections_id_seq from public,anon,authenticated,service_role;
grant select on public.pilot_corrections to service_role;
create trigger pilot_corrections_immutable before update or delete on public.pilot_corrections
  for each row execute function private.audit_events_immutable();
create trigger pilot_corrections_no_truncate before truncate on public.pilot_corrections
  for each statement execute function private.audit_events_immutable();

-- The shared audit_events and payment_allocation_events tables allow service
-- inserts. Observe the source mutations directly so a synthetic audit event
-- cannot generate a pilot correction. Never store free text or bank details.
create function private.record_pilot_correction() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' and
    (old.organization_id,old.id,old.is_committed,old.invoice_id,old.statement_entry_id,
     old.bank_payment_id,old.amount,old.is_manual_partial,old.committed_at)
    is not distinct from
    (new.organization_id,new.id,new.is_committed,new.invoice_id,new.statement_entry_id,
     new.bank_payment_id,new.amount,new.is_manual_partial,new.committed_at)
  then return null; end if;

  if tg_op<>'INSERT' and old.is_committed then
    -- Reverse only a previously recorded assignment. The statement might
    -- already have been reset or deleted by the time the allocation is gone.
    insert into public.pilot_corrections
      (organization_id,allocation_id,invoice_id,payment_id,statement_entry_id,event_type,amount,currency,committed_at)
    select c.organization_id,c.allocation_id,c.invoice_id,c.payment_id,c.statement_entry_id,
           'reversed',c.amount,c.currency,c.committed_at
    from (
      select * from public.pilot_corrections
      where organization_id=old.organization_id and allocation_id=old.id order by id desc limit 1
    ) c where c.event_type='allocated';
  end if;

  if tg_op<>'DELETE' and new.is_committed and not new.is_manual_partial
     and new.committed_at is not null and new.statement_entry_id is not null and new.amount>0 then
    -- reconcile_bank_statement sets e.bank_payment_id immediately AFTER
    -- committing the allocation. Resolve the entry by its own tenant and ID.
    insert into public.pilot_corrections
      (organization_id,allocation_id,invoice_id,payment_id,statement_entry_id,event_type,amount,currency,committed_at)
    select new.organization_id,new.id,new.invoice_id,p.id,e.id,'allocated',new.amount,p.currency,new.committed_at
    from public.bank_payments p
    join public.invoices i on i.organization_id=p.organization_id and i.id=new.invoice_id
    join public.bank_statement_entries e on e.organization_id=p.organization_id and e.id=new.statement_entry_id
    join public.bank_statement_imports s on s.organization_id=e.organization_id and s.id=e.import_id
    where p.organization_id=new.organization_id and p.id=new.bank_payment_id
      and p.source='bank_import' and p.match_reason is not null and p.match_status in ('matched','split')
      and p.unmatched_at is null and p.currency=i.currency and p.booked_on>=i.issue_date
      and e.external_id=p.external_id and e.proposal_confidence='safe' and s.pilot_metered
      and s.bank_code='0100' and s.format_dialect='km' and not s.account_mismatch and s.error_count=0;
  end if;
  return null;
end $$;
revoke all on function private.record_pilot_correction() from public,anon,authenticated,service_role;
create trigger record_pilot_correction after insert or update or delete on public.bank_payment_allocations
  for each row execute function private.record_pilot_correction();
