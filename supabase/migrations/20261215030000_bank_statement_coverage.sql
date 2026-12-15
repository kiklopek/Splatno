alter table public.bank_statement_imports
  add column statement_currency text,
  add column opening_minor bigint,
  add column closing_minor bigint,
  add column coverage_verified boolean not null default false,
  add constraint verified_balance_fields check (not coverage_verified or (
    statement_currency is not null and statement_account is not null
    and opening_minor is not null and closing_minor is not null
    and period_from is not null and period_to is not null and period_from < period_to
    and not account_mismatch and error_count=0
  ));
revoke insert, update on public.bank_statement_imports from anon, authenticated;

create index bank_payment_overlap_lookup on public.bank_payments
  (organization_id, booked_on, currency, amount);

-- A second file can reach reconciliation before the first transaction commits.
-- Never silently discard a distinct bank reference. Force review on contention.
create function private.guard_concurrent_bank_import()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  vs text := regexp_replace(regexp_replace(coalesce(new.variable_symbol,''),'[[:space:]]','','g'),'^0+(?=[0-9])','');
begin
  if not pg_try_advisory_xact_lock(hashtextextended(
    concat_ws('|',new.organization_id,new.booked_on - date '2000-01-01',
      new.currency,round(new.amount*100)::bigint,vs),0)) then
    raise exception 'possible_duplicate';
  end if;
  if new.match_reason is not null and exists (
    select 1 from public.bank_payments p
    where p.organization_id=new.organization_id and p.booked_on=new.booked_on
      and p.currency=new.currency and p.amount=new.amount
      and regexp_replace(regexp_replace(coalesce(p.variable_symbol,''),'[[:space:]]','','g'),'^0+(?=[0-9])','')=vs
  ) then raise exception 'possible_duplicate'; end if;
  return new;
end $$;
revoke all on function private.guard_concurrent_bank_import() from public, anon, authenticated;
create trigger guard_concurrent_bank_import before insert on public.bank_payments
for each row when (new.source='bank_import') execute function private.guard_concurrent_bank_import();
