-- Reversal evidence needs the money unit next to the amount. The allocation row
-- itself has no currency: it lives on bank_payments, which release_statement_entry
-- deletes along with the payment. Capture it in the DELETE snapshot while the
-- payment is still readable, instead of joining after the fact.
--
-- 20260918111705_robust_reconciliation.sql holds the current body of
-- audit_payment_allocation(); replace it in place so the existing
-- payment_allocation_audit trigger and the REVOKEs on the function stay as they
-- are. Behaviour is otherwise unchanged: same rows, same operations, same
-- return values. Historic payment_allocation_events rows are not touched - an
-- absent currency key means "recorded before this migration", not "unknown".
create or replace function public.audit_payment_allocation() returns trigger
language plpgsql security definer set search_path='' as $$
declare snap jsonb;
begin
  if tg_op='DELETE' then
    snap:=to_jsonb(old);
    if old.is_committed then
      -- No FOR UPDATE: this is a read for evidence, not a claim on the payment.
      -- Missing or already-deleted payment yields a null currency by design.
      snap:=snap||jsonb_build_object('currency',
        (select p.currency from public.bank_payments p
          where p.organization_id=old.organization_id and p.id=old.bank_payment_id));
    end if;
    insert into public.payment_allocation_events(organization_id,allocation_id,operation,snapshot)
    values(old.organization_id,old.id,tg_op,snap); return old;
  end if;
  insert into public.payment_allocation_events(organization_id,allocation_id,operation,snapshot)
  values(new.organization_id,new.id,tg_op,to_jsonb(new)); return new;
end $$;
revoke all on function public.audit_payment_allocation() from public,anon,authenticated;

-- Reversal reviews read only committed removals, newest first, per tenant.
create index payment_allocation_events_org_committed_deletes
  on public.payment_allocation_events(organization_id,id desc)
  where operation='DELETE' and snapshot->>'is_committed'='true';
