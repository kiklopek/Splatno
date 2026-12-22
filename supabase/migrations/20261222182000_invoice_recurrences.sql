-- Repeated invoices. The table stores a template and the next period only. The
-- application derives the invoice id from (recurrence, period), so the invoices
-- primary key prevents a second document for the same period.
create table public.invoice_recurrences (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  source_invoice_id uuid not null references public.invoices(id),
  template jsonb not null check (jsonb_typeof(template) = 'object'),
  interval_months smallint not null check (interval_months in (1, 2, 3, 6, 12)),
  anchor_day smallint not null check (anchor_day between 1 and 31),
  next_on date not null,
  due_days smallint not null check (due_days between 0 and 365),
  active boolean not null default true,
  last_invoice_id uuid references public.invoices(id),
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp()
);
-- A double click or a second tab cannot repeat the same invoice twice.
create unique index invoice_recurrences_source on public.invoice_recurrences(source_invoice_id);
create index invoice_recurrences_due on public.invoice_recurrences(organization_id, next_on) where active;
create index invoice_recurrences_last on public.invoice_recurrences(last_invoice_id);
alter table public.invoice_recurrences enable row level security;
revoke all on public.invoice_recurrences from public, anon, authenticated, service_role;
grant select, insert, update on public.invoice_recurrences to service_role;
