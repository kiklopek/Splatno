alter table public.pilot_bills add column variable_symbol text
  check (variable_symbol ~ '^[0-9]{1,10}$');
alter table public.pilot_bill_events add column outgoing_key text,
  add column outgoing_entry uuid references public.bank_statement_entries(id) on delete restrict;
-- Undo reopens the bill but keeps the bank evidence consumed to prevent replay.
create unique index pilot_outgoing_once on public.pilot_bill_events(organization_id,outgoing_key)
  where outgoing_key is not null;
create index pilot_debit_rows on public.bank_statement_entries(organization_id,variable_symbol,currency)
  where disposition='ignored' and amount<0;

create function public.save_received_bill(target_org uuid,actor_user uuid,bill uuid,expected_revision integer,
  next_state text,vendor text,document text,due date,minor bigint,code text,symbol text)
returns integer language plpgsql security definer set search_path='' as $$
declare rev integer;
begin
  if not ((expected_revision=0 and next_state='open') or (expected_revision>0 and next_state='edit'))
    then raise invalid_parameter_value; end if;
  rev:=public.record_pilot_bill(target_org,actor_user,bill,expected_revision,next_state,vendor,document,due,minor,code);
  update public.pilot_bills set variable_symbol=nullif(symbol,'') where organization_id=target_org and id=bill;
  update public.pilot_bill_events set snapshot=snapshot||jsonb_build_object('variable_symbol',nullif(symbol,''))
    where organization_id=target_org and bill_id=bill and revision=rev;
  return rev;
end $$;

create function public.outgoing_matches(target_org uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  with debits as (
    select e.*,count(*) over(partition by e.external_id) copies
    from public.bank_statement_entries e join public.bank_statement_imports i
      on i.id=e.import_id and i.organization_id=e.organization_id
    where e.organization_id=target_org and i.status='committed' and not i.account_mismatch
      and i.statement_account is not null and i.error_count=0 and e.disposition='ignored'
      and e.external_id like 'out:%' and e.amount<0 and e.booked_on<=(now() at time zone 'Europe/Prague')::date
      and e.variable_symbol ~ '^[0-9]{1,10}$' and ltrim(e.variable_symbol,'0')<>''
      and not coalesce(e.overlap_warning,false)
  ), candidates as (
    select b.id,b.revision,b.document_number,b.supplier,b.amount_minor,b.currency,b.state,b.paid_minor,
      d.id entry_id,d.external_id,d.booked_on,d.variable_symbol,d.copies,
      count(*) over(partition by b.id) transactions,count(*) over(partition by d.id) bills
    from debits d join public.pilot_bills b on b.organization_id=d.organization_id
      and b.currency=d.currency and b.amount_minor=-d.amount*100
      and lower(btrim(b.supplier))=lower(btrim(d.counterparty_name))
      and ltrim(coalesce(b.variable_symbol,b.document_number),'0')=ltrim(d.variable_symbol,'0')
  ), matches as (
    select id,revision,document_number,supplier,amount_minor,currency,entry_id,booked_on,variable_symbol
    from candidates c where transactions=1 and bills=1 and copies=1 and state='open' and paid_minor=0
      and not exists(select from public.pilot_bill_events ev where ev.organization_id=target_org
        and ev.outgoing_key=c.external_id)
    order by booked_on,id limit 50
  )
  select coalesce(jsonb_agg(to_jsonb(m) order by booked_on,id),'[]') from matches m;
$$;

create function public.confirm_outgoing(target_org uuid,actor_user uuid,bill uuid,expected_revision integer,entry uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare rev integer; movement public.bank_statement_entries;
begin
  select * into movement from public.bank_statement_entries
    where organization_id=target_org and id=entry for update;
  if not found or not exists(select from jsonb_array_elements(public.outgoing_matches(target_org)) m
    where m->>'entry_id'=entry::text and m->>'id'=bill::text and (m->>'revision')::int=expected_revision)
    then raise serialization_failure; end if;
  rev:=public.record_pilot_bill(target_org,actor_user,bill,expected_revision,'settled');
  update public.pilot_bill_events set action='bank', outgoing_key=movement.external_id,outgoing_entry=entry,
    snapshot=snapshot||jsonb_build_object('bank_date',movement.booked_on,'bank_vs',movement.variable_symbol,'bank_entry',entry)
    where organization_id=target_org and bill_id=bill and revision=rev;
  return rev;
end $$;
revoke all on function public.save_received_bill(uuid,uuid,uuid,int,text,text,text,date,bigint,text,text),
  public.outgoing_matches(uuid),public.confirm_outgoing(uuid,uuid,uuid,int,uuid) from public,anon,authenticated;
grant execute on function public.save_received_bill(uuid,uuid,uuid,int,text,text,text,date,bigint,text,text),
  public.outgoing_matches(uuid),public.confirm_outgoing(uuid,uuid,uuid,int,uuid) to service_role;
create index pilot_event_entry on public.pilot_bill_events(outgoing_entry);
