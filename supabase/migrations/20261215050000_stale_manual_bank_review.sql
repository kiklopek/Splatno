-- A CSV preview may predate a competing GPC commit. The user could not
-- have reviewed a warning which did not yet exist when they opened it.
create index bank_statement_pending_reference on public.bank_statement_entries
  (organization_id, external_id) where disposition='accepted' and bank_payment_id is null;

create function private.guard_manual_bank_overlap()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists (
    select 1 from public.bank_payments p
    where p.organization_id=new.organization_id and p.booked_on=new.booked_on
      and p.currency=new.currency and p.amount=new.amount
      and regexp_replace(coalesce(p.variable_symbol,''),'^0+(?=[0-9])','') =
          regexp_replace(coalesce(new.variable_symbol,''),'^0+(?=[0-9])','')
  ) and exists (
    select 1 from public.bank_statement_entries e
    join public.bank_statement_imports s on s.id=e.import_id and s.organization_id=e.organization_id
    where e.organization_id=new.organization_id and e.external_id=new.external_id
      and e.disposition='accepted' and e.bank_payment_id is null and e.unrelated_at is null
      and s.status='review' and e.overlap_acknowledged_by is null
  ) then raise exception 'possible_duplicate'; end if;
  return new;
end $$;

-- reconcile_bank_statement rolls its failed insert back before recording
-- processing_error. Persist the warning at that point so the existing review
-- action can resolve different references. An identical ID remains blocked.
create function private.flag_bank_overlap_for_review()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if not exists (
    select 1 from public.bank_payments p
    where p.organization_id=new.organization_id and p.external_id=new.external_id
  ) then new.overlap_warning:=true; end if;
  return new;
end $$;

revoke all on function private.guard_manual_bank_overlap() from public,anon,authenticated;
revoke all on function private.flag_bank_overlap_for_review() from public,anon,authenticated;
create trigger guard_manual_bank_overlap before insert on public.bank_payments
  for each row when (new.source='bank_import' and new.match_reason is null)
  execute function private.guard_manual_bank_overlap();
create trigger flag_bank_overlap_for_review before update of processing_error on public.bank_statement_entries
  for each row when (new.processing_error='possible_duplicate' and new.bank_payment_id is null)
  execute function private.flag_bank_overlap_for_review();
