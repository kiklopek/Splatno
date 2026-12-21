-- Only active, unprocessed rows can hold an import for a duplicate review.
-- A payment already booked retains its unique (organization_id,external_id).
create or replace function private.assistance_overlap_booking_guard()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(
    select 1 from public.bank_statement_entries e
    join public.bank_statement_imports s on s.id=e.import_id and s.organization_id=e.organization_id
    where e.organization_id=new.organization_id and e.external_id=new.external_id
      and e.disposition='accepted' and e.bank_payment_id is null and e.unrelated_at is null
      and e.overlap_warning and e.overlap_acknowledged_by is null and s.status='review'
  ) then raise exception 'possible_duplicate'; end if;
  return new;
end $$;
revoke all on function private.assistance_overlap_booking_guard() from public,anon,authenticated;

create index statement_open_overlap_lookup on public.bank_statement_entries
  (organization_id,booked_on,currency,amount)
  where disposition='accepted' and bank_payment_id is null and unrelated_at is null;

-- The caller supplies only the entry ID. Resolve the matching tuple and all
-- linked records inside the same tenant. Six results let the UI show five
-- and indicate truncation without exposing unrelated bank history.
create function public.statement_overlap_details(target_org uuid, actor_user uuid, target_entry uuid)
returns table (external_id text, booked_on date, amount numeric, currency text, variable_symbol text,
  counterparty_account text, match_status text, invoice_id uuid, invoice_number text)
language plpgsql stable security definer set search_path='' as $$
declare item public.bank_statement_entries%rowtype;
begin
  perform private.assistance_require_actor(target_org,actor_user);
  select e.* into item from public.bank_statement_entries e
    join public.bank_statement_imports s on s.id=e.import_id and s.organization_id=e.organization_id
    where e.id=target_entry and e.organization_id=target_org and e.disposition='accepted'
      and e.overlap_warning and e.bank_payment_id is null and e.unrelated_at is null and s.status='review';
  if not found then raise exception 'invalid_overlap_entry'; end if;
  return query
    with candidates as (
      select p.external_id, p.booked_on, p.amount, p.currency::text, p.variable_symbol,
        p.counterparty_account, p.match_status, i.id as invoice_id, i.invoice_number, p.id, 0 as priority
      from public.bank_payments p
      left join public.invoices i on i.organization_id=p.organization_id and i.id=p.invoice_id
      where p.organization_id=target_org and p.booked_on=item.booked_on and p.currency=item.currency and p.amount=item.amount
      union all
      select e.external_id,e.booked_on,e.amount,e.currency::text,e.variable_symbol,
        e.counterparty_account,'review'::text,null::uuid,null::text,e.id,1
      from public.bank_statement_entries e
      join public.bank_statement_imports s on s.id=e.import_id and s.organization_id=e.organization_id
      where e.organization_id=target_org and e.id<>item.id and e.disposition='accepted'
        and e.bank_payment_id is null and e.unrelated_at is null and s.status='review'
        and e.booked_on=item.booked_on and e.currency=item.currency and e.amount=item.amount
    )
    select c.external_id,c.booked_on,c.amount,c.currency,c.variable_symbol,c.counterparty_account,
      c.match_status,c.invoice_id,c.invoice_number
    from candidates c
    where c.external_id=item.external_id
       or regexp_replace(coalesce(c.variable_symbol,''),'^0+(?=[0-9])','')=regexp_replace(coalesce(item.variable_symbol,''),'^0+(?=[0-9])','')
       or (nullif(item.counterparty_account,'') is not null and
           private.assistance_normalize_account(item.counterparty_account)=private.assistance_normalize_account(c.counterparty_account))
    order by c.priority,(c.external_id=item.external_id) desc,c.id limit 6;
end $$;
revoke all on function public.statement_overlap_details(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.statement_overlap_details(uuid,uuid,uuid) to service_role;
