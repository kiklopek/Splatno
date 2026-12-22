-- Deposits. A deposit is an ordinary receivable row whose snapshot says
-- kind = 'deposit', so payments, matching and reminders work unchanged. The final
-- invoice stores only the remaining amount and lists the deducted deposits, so
-- turnover, balances and VAT never count the same money twice.

-- Zero is valid only for a final invoice fully covered by deposits, and such a
-- document can never become an open receivable.
alter table public.invoices drop constraint if exists invoices_amount_check;
alter table public.invoices drop constraint if exists invoices_amount_without_vat_check;
alter table public.invoices add constraint invoices_amount_check check (
  (amount > 0 and amount_without_vat > 0)
  or (amount = 0 and amount_without_vat = 0 and status in ('paid', 'cancelled')
    and coalesce(money_evidence#>>'{issued_document,deposits,0,id}', '') <> '')
);

-- The primary key is the guarantee: one deposit is deducted at most once.
create table public.invoice_deposit_uses (
  deposit_id uuid primary key references public.invoices(id),
  settlement_id uuid not null references public.invoices(id),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp()
);
create index invoice_deposit_uses_settlement on public.invoice_deposit_uses(settlement_id);
create index invoice_deposit_uses_org on public.invoice_deposit_uses(organization_id);

-- Tax document for a received payment (VAT payers only), one per deposit.
create table public.invoice_deposit_taxes (
  deposit_id uuid primary key references public.invoices(id),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  document_number text not null,
  tax_date date not null,
  issue_date date not null,
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  unique (organization_id, document_number)
);
alter table public.invoice_deposit_uses enable row level security;
alter table public.invoice_deposit_taxes enable row level security;
revoke all on public.invoice_deposit_uses, public.invoice_deposit_taxes from public, anon, authenticated, service_role;
grant select on public.invoice_deposit_uses, public.invoice_deposit_taxes to service_role;

-- Runs in the transaction that stores the final invoice.
create function private.claim_invoice_deposits() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  snapshot jsonb := new.money_evidence->'issued_document';
  part jsonb;
  deposit public.invoices;
  deducted numeric := 0;
  lines numeric;
begin
  if jsonb_typeof(snapshot->'deposits') is distinct from 'array' then return new; end if;
  if tg_op = 'UPDATE' then
    if new.status = 'cancelled' and old.status <> 'cancelled' then
      delete from public.invoice_deposit_uses where settlement_id = new.id;
      return new;
    end if;
    if not (old.status = 'cancelled' and new.status <> 'cancelled') then return new; end if;
  elsif new.status = 'cancelled' then
    return new;
  end if;
  if snapshot->>'kind' = 'deposit' or jsonb_array_length(snapshot->'deposits') not between 1 and 20
    then raise exception 'deposit_unavailable'; end if;
  -- Stable lock order for two final invoices sharing deposits.
  for part in select value from jsonb_array_elements(snapshot->'deposits') order by value->>'id' loop
    select * into deposit from public.invoices
      where id = (part->>'id')::uuid and organization_id = new.organization_id for update;
    if not found
      or deposit.money_evidence#>>'{issued_document,kind}' is distinct from 'deposit'
      or deposit.status <> 'paid' or deposit.paid_amount <> deposit.amount
      or deposit.currency <> new.currency
      or new.customer_id is null or deposit.customer_id is distinct from new.customer_id
      or part->>'number' is distinct from deposit.invoice_number
      or (part->>'gross')::numeric is distinct from deposit.amount
      or (part->>'net')::numeric is distinct from deposit.amount_without_vat
      or part->'breakdown' is distinct from deposit.money_evidence#>'{issued_document,totals,breakdown}'
      or snapshot#>'{supplier,vat_payer}' is distinct from deposit.money_evidence#>'{issued_document,supplier,vat_payer}'
    then raise exception 'deposit_unavailable'; end if;
    if snapshot#>>'{supplier,vat_payer}' = 'true' and not exists (
      select 1 from public.invoice_deposit_taxes t where t.deposit_id = deposit.id and t.document_number = part->>'tax_number'
    ) then raise exception 'deposit_tax_missing'; end if;
    insert into public.invoice_deposit_uses(deposit_id, settlement_id, organization_id)
      values (deposit.id, new.id, new.organization_id) on conflict do nothing;
    if not found then raise exception 'deposit_unavailable'; end if;
    deducted := deducted + deposit.amount;
  end loop;
  select sum((value->>'gross')::numeric) into lines from jsonb_array_elements(snapshot#>'{totals,lines}');
  if lines - deducted is distinct from new.amount then raise exception 'deposit_total_mismatch'; end if;
  return new;
end $$;
revoke all on function private.claim_invoice_deposits() from public, anon, authenticated;
create trigger claim_invoice_deposits after insert or update of status on public.invoices
  for each row execute function private.claim_invoice_deposits();

-- A deducted or taxed deposit must stay fully paid until that step is reverted.
create function private.guard_used_deposit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.invoice_deposit_uses where deposit_id = old.id) then
    raise exception 'deposit_settled';
  end if;
  if exists (select 1 from public.invoice_deposit_taxes where deposit_id = old.id) then
    raise exception 'deposit_taxed';
  end if;
  return new;
end $$;
revoke all on function private.guard_used_deposit() from public, anon, authenticated;
create trigger guard_used_deposit before update of status, paid_amount on public.invoices
  for each row when (old.status = 'paid' and (new.status <> 'paid' or new.paid_amount < old.paid_amount))
  execute function private.guard_used_deposit();

create function public.available_deposits(target_org uuid, target_customer uuid, target_currency text)
returns table(id uuid, number text, issue_date date, net numeric, tax numeric, gross numeric,
  breakdown jsonb, vat_payer boolean, tax_number text, tax_date date)
language sql stable security invoker set search_path = '' as $$
  select i.id, i.invoice_number, i.issue_date, i.amount_without_vat, i.amount - i.amount_without_vat, i.amount,
    i.money_evidence#>'{issued_document,totals,breakdown}',
    (i.money_evidence#>>'{issued_document,supplier,vat_payer}')::boolean, t.document_number, t.tax_date
  from public.invoices i left join public.invoice_deposit_taxes t on t.deposit_id = i.id
  where i.organization_id = target_org and i.customer_id = target_customer and i.currency = target_currency
    and i.status = 'paid' and i.paid_amount = i.amount
    and i.money_evidence#>>'{issued_document,kind}' = 'deposit'
    and not exists (select 1 from public.invoice_deposit_uses u where u.deposit_id = i.id)
  order by i.issue_date, i.id limit 100;
$$;

create function public.issue_deposit_tax(target_org uuid, actor_user uuid, target_deposit uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare deposit public.invoices; first_day date; last_day date; existing text;
begin
  perform 1 from public.organization_members m where m.organization_id = target_org and m.user_id = actor_user
    and m.role in ('admin', 'accounting') and m.support_expires_at is null for share;
  if not found then raise insufficient_privilege using message = 'forbidden'; end if;
  select * into deposit from public.invoices where id = target_deposit and organization_id = target_org for update;
  if not found or deposit.money_evidence#>>'{issued_document,kind}' is distinct from 'deposit'
    or deposit.money_evidence#>>'{issued_document,supplier,vat_payer}' is distinct from 'true'
    then raise exception 'deposit_unavailable'; end if;
  select document_number into existing from public.invoice_deposit_taxes where deposit_id = deposit.id;
  if found then return existing; end if;
  if deposit.status <> 'paid' or deposit.paid_amount <> deposit.amount then raise exception 'deposit_unpaid'; end if;
  select min(p.booked_on), max(p.booked_on) into first_day, last_day
    from public.bank_payment_allocations a join public.bank_payments p on p.id = a.bank_payment_id
    where a.invoice_id = deposit.id and a.organization_id = target_org and a.is_committed;
  if last_day is null then raise exception 'deposit_unpaid'; end if;
  -- VAT is due for the month of each receipt. One document cannot cover two months.
  if date_trunc('month', first_day) <> date_trunc('month', last_day) then raise exception 'deposit_tax_periods'; end if;
  insert into public.invoice_deposit_taxes(deposit_id, organization_id, document_number, tax_date, issue_date, created_by)
    values (deposit.id, target_org, 'DP-' || deposit.invoice_number, last_day, (now() at time zone 'Europe/Prague')::date, actor_user);
  insert into public.audit_events(organization_id, entity_type, entity_id, action, actor_user_id, actor_kind, details, source_table, source_id)
    values (target_org, 'invoice', deposit.id, 'deposit_tax_issued', actor_user, 'user',
      jsonb_build_object('number', 'DP-' || deposit.invoice_number, 'tax_date', last_day), 'invoice_deposit_taxes', gen_random_uuid()::text);
  return 'DP-' || deposit.invoice_number;
end $$;

create function public.withdraw_deposit_tax(target_org uuid, actor_user uuid, target_deposit uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare removed public.invoice_deposit_taxes;
begin
  perform 1 from public.organization_members m where m.organization_id = target_org and m.user_id = actor_user
    and m.role in ('admin', 'accounting') and m.support_expires_at is null for share;
  if not found then raise insufficient_privilege using message = 'forbidden'; end if;
  perform 1 from public.invoices where id = target_deposit and organization_id = target_org for update;
  if exists (select 1 from public.invoice_deposit_uses where deposit_id = target_deposit and organization_id = target_org)
    then raise exception 'deposit_settled'; end if;
  delete from public.invoice_deposit_taxes where deposit_id = target_deposit and organization_id = target_org returning * into removed;
  if not found then return false; end if;
  insert into public.audit_events(organization_id, entity_type, entity_id, action, actor_user_id, actor_kind, before, source_table, source_id)
    values (target_org, 'invoice', target_deposit, 'deposit_tax_withdrawn', actor_user, 'user', to_jsonb(removed), 'invoice_deposit_taxes', gen_random_uuid()::text);
  return true;
end $$;
revoke all on function public.available_deposits(uuid, uuid, text), public.issue_deposit_tax(uuid, uuid, uuid),
  public.withdraw_deposit_tax(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.available_deposits(uuid, uuid, text), public.issue_deposit_tax(uuid, uuid, uuid),
  public.withdraw_deposit_tax(uuid, uuid, uuid) to service_role;

-- Same body as 20261025194356 with one added condition in vat_lines.
create or replace function invoice_report_summary(
  target_org uuid, actor_user uuid, report_from date, report_to date,
  date_basis text, currency_filter text, status_filter text default null,
  customer_filter text default null, as_of_date date default current_date
) returns jsonb language plpgsql security definer set search_path = public
as $$
declare result jsonb;
begin
  if not exists (select 1 from organization_members where organization_id = target_org and user_id = actor_user) then raise exception 'insufficient_permission'; end if;
  if report_from > report_to then raise exception 'invalid_period'; end if;
  if date_basis not in ('issue_date', 'due_date', 'paid_at') then raise exception 'invalid_date_basis'; end if;
  if currency_filter !~ '^[A-Z]{3}$' then raise exception 'invalid_currency'; end if;
  if status_filter is not null and status_filter not in ('pending', 'overdue', 'paid', 'cancelled') then raise exception 'invalid_status'; end if;

  with filtered as materialized (
    select i.* from invoices i where i.organization_id = target_org
      and i.currency = currency_filter
      and (status_filter is null or i.status = status_filter)
      and (customer_filter is null or i.counterparty_name = customer_filter)
      and ((date_basis = 'issue_date' and i.issue_date between report_from and report_to)
        or (date_basis = 'due_date' and i.due_date between report_from and report_to)
        or (date_basis = 'paid_at' and (i.paid_at at time zone 'Europe/Prague')::date between report_from and report_to))
  ), aging_values as (
    select case when as_of_date - due_date <= 0 then 0 when as_of_date - due_date <= 7 then 1 when as_of_date - due_date <= 14 then 2 when as_of_date - due_date <= 30 then 3 else 4 end as bucket,
      sum(amount - paid_amount) as amount, count(*) as count
    from filtered where status in ('pending', 'overdue') group by 1
  ), monthly_values as (
    select to_char(issue_date, 'YYYY-MM') as month_key, sum(amount) as issued,
      coalesce(sum(paid_amount), 0) as paid, count(*) as count
    from filtered group by 1
  ), debtor_values as (
    select counterparty_name as name, sum(amount - paid_amount) as open,
      coalesce(sum(amount - paid_amount) filter (where status = 'overdue'), 0) as overdue,
      count(*) as count, sum(reminders_sent) as reminders
    from filtered where status in ('pending', 'overdue') group by counterparty_name
  ), vat_lines as (
    select coalesce((part->>'rate')::numeric, 0) as vat_rate,
      (part->>'net')::numeric as base, (part->>'tax')::numeric as tax, (part->>'gross')::numeric as gross
    from filtered f cross join lateral jsonb_array_elements(
      case when jsonb_typeof(f.money_evidence#>'{issued_document,totals,breakdown}') = 'array'
        then f.money_evidence#>'{issued_document,totals,breakdown}'
        else jsonb_build_array(jsonb_build_object('rate', f.vat_rate, 'net', f.amount_without_vat,
          'tax', f.amount-f.amount_without_vat, 'gross', f.amount)) end) part
    -- A deposit request is not a tax document. A VAT payer's deposit carries tax
    -- only once the document for the received payment exists.
    where f.money_evidence#>>'{issued_document,kind}' is distinct from 'deposit'
      or f.money_evidence#>>'{issued_document,supplier,vat_payer}' = 'false'
      or exists (select 1 from invoice_deposit_taxes t where t.deposit_id = f.id)
  ), vat_values as (
    select vat_rate, sum(base) as base, sum(tax) as tax, sum(gross) as gross, count(*) as count
    from vat_lines group by vat_rate
  ), paid_settled as (
    -- DSO only counts invoices actually settled in full (status = 'paid'),
    -- not partial payments -- paid_at is only ever set once an invoice
    -- reaches full payoff elsewhere in this codebase, so this is the
    -- standard "days to full settlement" reading of the metric, not an
    -- invented weighting scheme for partial payments.
    select issue_date, (paid_at at time zone 'Europe/Prague')::date as paid_date
    from filtered where status = 'paid' and paid_at is not null
  ), dso_monthly_values as (
    select to_char(paid_date, 'YYYY-MM') as month_key,
      avg(paid_date - issue_date) as avg_days, count(*) as count
    from paid_settled group by 1
  ), customer_revenue as (
    select counterparty_name as name, sum(amount) as revenue, count(*) as count
    from filtered group by counterparty_name
  ), customer_revenue_ranked as (
    select *, row_number() over (order by revenue desc) as rank from customer_revenue
  ), yoy_current as (
    select to_char(i.issue_date, 'MM') as month_num, sum(i.amount) as total
    from invoices i where i.organization_id = target_org and i.currency = currency_filter
      and (status_filter is null or i.status = status_filter)
      and (customer_filter is null or i.counterparty_name = customer_filter)
      and i.issue_date between report_from and report_to
    group by 1
  ), yoy_prior as (
    select to_char(i.issue_date, 'MM') as month_num, sum(i.amount) as total
    from invoices i where i.organization_id = target_org and i.currency = currency_filter
      and (status_filter is null or i.status = status_filter)
      and (customer_filter is null or i.counterparty_name = customer_filter)
      and i.issue_date between (report_from - interval '1 year')::date and (report_to - interval '1 year')::date
    group by 1
  )
  select jsonb_build_object(
    'invoice_count', (select count(*) from filtered),
    'total', coalesce((select sum(amount) from filtered), 0),
    'paid', coalesce((select sum(paid_amount) from filtered where status <> 'cancelled'), 0),
    'overdue', coalesce((select sum(amount - paid_amount) from filtered where status = 'overdue'), 0),
    'open', coalesce((select sum(amount - paid_amount) from filtered where status in ('pending', 'overdue')), 0),
    'paid_rate', coalesce((select round(100 * coalesce(sum(paid_amount) filter (where status <> 'cancelled'), 0) / nullif(coalesce(sum(amount) filter (where status <> 'cancelled'), 0), 0)) from filtered), 0)::integer,
    'counts', jsonb_build_object(
      'pending', (select count(*) from filtered where status = 'pending'),
      'overdue', (select count(*) from filtered where status = 'overdue'),
      'paid', (select count(*) from filtered where status = 'paid'),
      'cancelled', (select count(*) from filtered where status = 'cancelled'),
      'cancelled_amount', coalesce((select sum(amount) from filtered where status = 'cancelled'), 0)
    ),
    'aging', coalesce((select jsonb_agg(jsonb_build_object(
      'label', case g.bucket
        when 0 then U&'P\0159ed splatnost\00ED'
        when 1 then U&'1\20137 dn\00ED'
        when 2 then U&'8\201314 dn\00ED'
        when 3 then U&'15\201330 dn\00ED'
        else U&'V\00EDce ne\017E 30 dn\00ED'
      end,
      'amount', coalesce(a.amount, 0), 'count', coalesce(a.count, 0)
    ) order by g.bucket) from generate_series(0, 4) g(bucket) left join aging_values a using (bucket)), '[]'::jsonb),
    'monthly', coalesce((select jsonb_agg(jsonb_build_object('key', month_key, 'issued', issued, 'paid', paid, 'count', count) order by month_key) from monthly_values), '[]'::jsonb),
    'debtors', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'open', open, 'overdue', overdue, 'count', count, 'reminders', reminders) order by open desc, name) from debtor_values), '[]'::jsonb),
    'currencies', coalesce((select jsonb_agg(currency order by currency) from (select distinct currency from invoices where organization_id = target_org) c), '[]'::jsonb),
    'customers', coalesce((select jsonb_agg(counterparty_name order by counterparty_name) from (select distinct counterparty_name from invoices where organization_id = target_org) n), '[]'::jsonb),
    'vat_breakdown', coalesce((select jsonb_agg(jsonb_build_object(
      'vat_rate', vat_rate, 'base', base, 'tax', tax, 'gross', gross, 'count', count
    ) order by vat_rate) from vat_values), '[]'::jsonb),
    'dso', jsonb_build_object(
      'avg_days', coalesce((select round(avg(paid_date - issue_date), 1) from paid_settled), 0),
      'paid_invoice_count', (select count(*) from paid_settled)
    ),
    'dso_monthly', coalesce((select jsonb_agg(jsonb_build_object(
      'key', month_key, 'avg_days', round(avg_days, 1), 'count', count
    ) order by month_key) from dso_monthly_values), '[]'::jsonb),
    'customer_concentration', coalesce((
      select jsonb_agg(row) from (
        select jsonb_build_object('name', name, 'revenue', revenue, 'count', count) as row
        from customer_revenue_ranked where rank <= 10
        union all
        select jsonb_build_object('name', U&'Ostatn\00ED', 'revenue', sum(revenue), 'count', sum(count))
        from customer_revenue_ranked where rank > 10 having sum(revenue) > 0
      ) rows
    ), '[]'::jsonb),
    -- Keyed by month-number ('MM') only, not year+month, because this
    -- compares the same calendar month across two different years -- the
    -- client labels each row using report_to's year / report_to's year
    -- minus 1 for display, not anything derived from the row itself.
    'yoy_monthly', coalesce((select jsonb_agg(jsonb_build_object(
      'month', coalesce(c.month_num, p.month_num),
      'current_year', coalesce(c.total, 0), 'prior_year', coalesce(p.total, 0)
    ) order by coalesce(c.month_num, p.month_num))
    from yoy_current c full outer join yoy_prior p using (month_num)), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;
