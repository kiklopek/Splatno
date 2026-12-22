alter table public.pilot_bills add column supplier_ico text check (supplier_ico ~ '^[0-9]{8}$');
-- Keep name-based protection for legacy bills without a known supplier ID.
create unique index pilot_bill_ico_document on public.pilot_bills
  (organization_id,supplier_ico,lower(regexp_replace(document_number,'[[:space:]]+','','g')))
  where supplier_ico is not null and state <> 'cancelled';

create function public.save_received_bill(target_org uuid,actor_user uuid,bill uuid,expected_revision integer,
  next_state text,vendor text,document text,due date,minor bigint,code text,symbol text,vendor_ico text)
returns integer language plpgsql security definer set search_path='' as $$
declare rev integer;
begin
  rev:=public.save_received_bill(target_org,actor_user,bill,expected_revision,next_state,vendor,document,due,minor,code,symbol);
  update public.pilot_bills set supplier_ico=nullif(vendor_ico,'') where organization_id=target_org and id=bill;
  update public.pilot_bill_events set snapshot=snapshot||jsonb_build_object('supplier_ico',nullif(vendor_ico,''))
    where organization_id=target_org and bill_id=bill and revision=rev;
  return rev;
end $$;

-- Manual allocation also accepts a missing VS. Never accept uncertain or repeated bank evidence.
create function public.available_debits(target_org uuid, page_number int, target_entry uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
  with debits as (
    select e.id,e.external_id,e.counterparty_name,e.variable_symbol,e.currency,e.booked_on,
      (-e.amount*100)::bigint as minor,count(*) over(partition by e.external_id) copies
    from public.bank_statement_entries e join public.bank_statement_imports i
      on i.id=e.import_id and i.organization_id=e.organization_id
    where e.organization_id=target_org and i.status='committed' and not i.account_mismatch
      and i.statement_account is not null and i.error_count=0 and e.disposition='ignored'
      and e.external_id like 'out:%' and e.amount<0 and e.amount*100=trunc(e.amount*100)
      and e.amount > -1000000000000 and e.booked_on<=(now() at time zone 'Europe/Prague')::date
      and not coalesce(e.overlap_warning,false)
  ), available as (
    select d.id,d.counterparty_name,d.variable_symbol,d.currency,d.booked_on,d.minor from debits d
    where copies=1 and (target_entry is null or d.id=target_entry)
      and not exists(select from public.pilot_bill_events ev where ev.organization_id=target_org and ev.outgoing_key=d.external_id)
    order by booked_on desc,id limit 21 offset (page_number-1)*20
  )
  select coalesce(jsonb_agg(to_jsonb(a) order by booked_on desc,id),'[]') from available a;
$$;

create function public.allocate_debit(target_org uuid,actor_user uuid,entry uuid,parts jsonb)
returns int language plpgsql security definer set search_path='' as $$
declare movement public.bank_statement_entries; part record; rev int; used bigint:=0; n int:=0;
begin
  if not exists(select from public.organization_members where organization_id=target_org and user_id=actor_user
      and role in ('admin','accounting')) then raise insufficient_privilege; end if;
  if parts is null or jsonb_typeof(parts)<>'array' or jsonb_array_length(parts) not between 1 and 50
    then raise invalid_parameter_value; end if;
  select * into movement from public.bank_statement_entries where organization_id=target_org and id=entry for update;
  if not found or public.available_debits(target_org,1,entry)='[]'::jsonb then raise serialization_failure; end if;
  if (select count(distinct (p->>'id')::uuid) from jsonb_array_elements(parts) p)<>jsonb_array_length(parts)
    then raise invalid_parameter_value; end if;
  -- Stable lock order across competing payments. The existing unique bank key is consumed
  -- once per group. Every part carries the original entry and amount in its audit trail.
  for part in select * from jsonb_to_recordset(parts) as p(id uuid,revision int,minor bigint) order by id loop
    if part.minor is null or part.minor not between 1 and 99999999999999 or
      not exists(select from public.pilot_bills where id=part.id and organization_id=target_org
        and currency=movement.currency and state='open' for update) then raise invalid_parameter_value; end if;
    rev:=public.record_pilot_bill(target_org,actor_user,part.id,part.revision,'payment',minor=>part.minor);
    update public.pilot_bill_events set action='bank', outgoing_key=case when n=0 then movement.external_id end,
      outgoing_entry=entry,snapshot=snapshot||jsonb_build_object('bank_date',movement.booked_on,
        'bank_vs',movement.variable_symbol,'bank_entry',entry,'bank_minor',part.minor)
      where organization_id=target_org and bill_id=part.id and revision=rev;
    used:=used+part.minor;
    n:=n+1;
  end loop;
  if used<>-movement.amount*100 then raise invalid_parameter_value; end if;
  return n;
end $$;

-- Final authorization after rendering the attachment and checking suppression.
-- Lock in invoice-first order so an in-flight payment is visible before authorizing.
create function public.authorize_reminder_dispatch(target_org uuid,target_invoice uuid,target_log uuid,
  worker uuid,expected_update timestamptz,expected_paid numeric,recipient text)
returns boolean language plpgsql security definer set search_path='' as $$
declare i public.invoices;
begin
  select * into i from public.invoices where organization_id=target_org and id=target_invoice for update;
  if not found or i.status not in ('pending','overdue') or i.paid_at is not null or i.paid_amount>=i.amount
    or i.paid_amount is distinct from expected_paid or i.updated_at is distinct from expected_update
    or i.reminders_paused or i.counterparty_email is distinct from recipient
    or (i.reminder_policy_id is not null and not exists(select from public.reminder_policies
      where organization_id=target_org and id=i.reminder_policy_id and is_active))
    then return false; end if;
  perform 1 from public.reminder_log where id=target_log and organization_id=target_org and invoice_id=target_invoice
    and status='queued' and lease_token=worker and lease_expires_at>clock_timestamp() and sent_to=recipient for update;
  return found;
end $$;

revoke all on function public.save_received_bill(uuid,uuid,uuid,int,text,text,text,date,bigint,text,text,text),
  public.available_debits(uuid,int,uuid),public.allocate_debit(uuid,uuid,uuid,jsonb),
  public.authorize_reminder_dispatch(uuid,uuid,uuid,uuid,timestamptz,numeric,text) from public,anon,authenticated;
grant execute on function public.save_received_bill(uuid,uuid,uuid,int,text,text,text,date,bigint,text,text,text),
  public.available_debits(uuid,int,uuid),public.allocate_debit(uuid,uuid,uuid,jsonb),
  public.authorize_reminder_dispatch(uuid,uuid,uuid,uuid,timestamptz,numeric,text) to service_role;
