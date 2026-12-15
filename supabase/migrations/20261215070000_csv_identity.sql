alter table public.bank_statement_entries add column csv_original_id text
  check (csv_original_id is null or (length(csv_original_id) between 1 and 120
    and csv_original_id=btrim(csv_original_id) and csv_original_id !~ '[[:cntrl:]]'
    and external_id is not null and external_id ~ '^csv1-[0-9a-f]{64}$'));
create index bank_statement_csv_original on public.bank_statement_entries
  (organization_id,csv_original_id,currency) where csv_original_id is not null;

-- Compare only across identity generations. Two scoped accounts may legitimately
-- use the same local transaction number. Never rely on dates to bridge generations.
create function private.csv_identity_conflicts(org uuid, ref text, raw_id text, ccy text)
returns setof uuid language sql stable set search_path='' as $$
  select p.id from public.bank_payments p
  where raw_id is not null and p.organization_id=org and p.external_id=raw_id and p.currency=ccy
  union all
  select p.id from public.bank_statement_entries e
  join public.bank_payments p on p.organization_id=e.organization_id and p.id=e.bank_payment_id
  where raw_id is null and e.organization_id=org and e.csv_original_id=ref
    and e.currency=ccy and p.currency=ccy
$$;
revoke all on function private.csv_identity_conflicts(uuid,text,text,text) from public,anon,authenticated;

create function public.create_csv_statement_preview(target_org uuid, actor_user uuid, import_data jsonb, entry_rows jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  result jsonb;
  saved uuid;
  scoped boolean;
  selected_account text:=nullif(btrim(import_data->>'statement_account'),'');
begin
  if import_data->>'source_format' is distinct from 'csv' then raise exception 'invalid_csv_format'; end if;
  scoped:=exists(select 1 from jsonb_array_elements(entry_rows) r where r->>'csv_original_id' is not null);
  if scoped and (selected_account is null or exists(select 1 from jsonb_array_elements(entry_rows) r
    where r->>'disposition'='accepted' and r->>'csv_original_id' is null)) then
    raise exception 'invalid_csv_identity';
  end if;
  result:=public.create_bank_statement_preview(target_org,actor_user,
    case when scoped then import_data||'{"automation_mode":"shadow"}'::jsonb else import_data end,entry_rows);
  saved:=(result->>'id')::uuid;
  if (result->>'duplicate')::boolean then
    if scoped is distinct from exists(select 1 from public.bank_statement_entries
       where organization_id=target_org and import_id=saved and csv_original_id is not null)
      or (scoped and exists(select 1 from public.bank_statement_imports
        where organization_id=target_org and id=saved and statement_account is distinct from selected_account))
      then raise exception 'csv_account_changed'; end if;
    return result;
  end if;

  update public.bank_statement_entries e set csv_original_id=r.csv_original_id,
    proposal_confidence=case when e.disposition='accepted' and e.proposal_confidence='safe' then 'review' else e.proposal_confidence end
    from jsonb_to_recordset(entry_rows) as r(line_number integer,csv_original_id text)
    where e.organization_id=target_org and e.import_id=saved and e.line_number=r.line_number and r.csv_original_id is not null;
  update public.bank_statement_entries e set overlap_warning=true, proposal_kind='ambiguous', proposal_confidence='review',
    proposal_reason='Stejné ID pohybu je evidované ve výpisu s jiným způsobem označení účtu. Ověřte původní platbu.'
    where e.organization_id=target_org and e.import_id=saved and e.disposition='accepted'
      and exists(select 1 from private.csv_identity_conflicts(target_org,e.external_id,e.csv_original_id,e.currency));
  delete from public.bank_payment_allocations a using public.bank_statement_entries e
    where a.statement_entry_id=e.id and e.organization_id=target_org and e.import_id=saved
      and (e.csv_original_id is not null or e.overlap_warning) and not a.is_committed;
  return result||jsonb_build_object('entries',(select coalesce(jsonb_agg(to_jsonb(e) order by e.line_number),'[]'::jsonb)
    from (select * from public.bank_statement_entries where organization_id=target_org and import_id=saved order by line_number limit 50) e));
end $$;
revoke all on function public.create_csv_statement_preview(uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.create_csv_statement_preview(uuid,uuid,jsonb,jsonb) to service_role;

-- The org lock in reconcile_bank_statement serializes confirmations. Recheck
-- under that lock because another preview may have been confirmed since upload.
create function private.guard_csv_identity() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from public.bank_statement_entries e
    join public.bank_statement_imports s on s.organization_id=e.organization_id and s.id=e.import_id
    where e.organization_id=new.organization_id and e.external_id=new.external_id and e.currency=new.currency
      and e.disposition='accepted' and e.bank_payment_id is null and e.unrelated_at is null
      and s.source_format='csv' and s.status='review'
      and ((new.match_reason is not null and e.csv_original_id is not null)
        or (e.overlap_acknowledged_by is null and exists(
          select 1 from private.csv_identity_conflicts(e.organization_id,e.external_id,e.csv_original_id,e.currency)))))
    then raise exception 'possible_duplicate'; end if;
  return new;
end $$;
revoke all on function private.guard_csv_identity() from public,anon,authenticated;
create trigger guard_csv_identity before insert on public.bank_payments for each row
  when (new.source='bank_import') execute function private.guard_csv_identity();

create or replace function public.statement_overlap_details(target_org uuid, actor_user uuid, target_entry uuid)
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
    with identity_matches as (
      select id from private.csv_identity_conflicts(target_org,item.external_id,item.csv_original_id,item.currency) as hits(id)
      where exists(select 1 from public.bank_statement_imports s where s.id=item.import_id and s.organization_id=target_org and s.source_format='csv')
    ), candidates as (
      select coalesce((select old.csv_original_id from public.bank_statement_entries old
          where old.organization_id=target_org and old.bank_payment_id=p.id and old.csv_original_id is not null limit 1),p.external_id) as external_id, p.booked_on, p.amount, p.currency::text, p.variable_symbol,
        p.counterparty_account, p.match_status, i.id as invoice_id, i.invoice_number, p.id, case when p.id in (select id from identity_matches) then -1 else 0 end as priority
      from public.bank_payments p
      left join public.invoices i on i.organization_id=p.organization_id and i.id=p.invoice_id
      where p.organization_id=target_org and ((p.booked_on=item.booked_on and p.currency=item.currency and p.amount=item.amount) or p.id in (select id from identity_matches))
      union all
      select coalesce(e.csv_original_id,e.external_id),e.booked_on,e.amount,e.currency::text,e.variable_symbol,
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
    where c.priority=-1 or c.external_id=item.external_id
       or regexp_replace(coalesce(c.variable_symbol,''),'^0+(?=[0-9])','')=regexp_replace(coalesce(item.variable_symbol,''),'^0+(?=[0-9])','')
       or (nullif(item.counterparty_account,'') is not null and
           private.assistance_normalize_account(item.counterparty_account)=private.assistance_normalize_account(c.counterparty_account))
    order by c.priority,(c.external_id=item.external_id) desc,c.id limit 6;
end $$;
revoke all on function public.statement_overlap_details(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.statement_overlap_details(uuid,uuid,uuid) to service_role;
