-- Manual obligations in the pilot. They never instruct a bank, create a payment or send mail.
create table public.pilot_bills (
  id uuid primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  supplier text not null check(length(btrim(supplier)) between 1 and 150),
  document_number text not null check(length(btrim(document_number)) between 1 and 80),
  due_date date not null,
  amount_minor bigint not null check(amount_minor between 1 and 99999999999999),
  currency text not null check(currency ~ '^[A-Z]{3}$'),
  state text not null check(state in ('open','settled','cancelled')),
  revision integer not null check(revision>0),
  unique(organization_id,id)
);
create unique index pilot_bill_document on public.pilot_bills(organization_id,lower(supplier),lower(document_number)) where state<>'cancelled';
create table public.pilot_bill_events (
  organization_id uuid not null,
  bill_id uuid not null,
  revision integer not null,
  actor uuid not null,
  state text not null,
  recorded_at timestamptz not null default now(),
  primary key(bill_id,revision),
  foreign key(organization_id,bill_id) references public.pilot_bills(organization_id,id) on delete cascade
);
alter table public.pilot_bills enable row level security;
alter table public.pilot_bill_events enable row level security;
revoke all on public.pilot_bills, public.pilot_bill_events from public, anon, authenticated, service_role;
grant select on public.pilot_bills, public.pilot_bill_events to service_role;

create function public.record_pilot_bill(target_org uuid, actor_user uuid, bill uuid, expected_revision int, next_state text,
  vendor text default null, document text default null, due date default null, minor bigint default null, code text default null)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select from public.organization_members where organization_id=target_org and user_id=actor_user and role in ('admin','accounting')) then
    raise insufficient_privilege;
  end if;
  if expected_revision=0 and next_state='open' then
    insert into public.pilot_bills values(bill,target_org,btrim(vendor),btrim(document),due,minor,code,'open',1);
  else
    update public.pilot_bills set state=next_state, revision=revision+1
      where organization_id=target_org and id=bill and revision=expected_revision
        and ((state='open' and next_state in ('settled','cancelled')) or (state in ('settled','cancelled') and next_state='open'));
    if not found then raise serialization_failure; end if;
  end if;
  insert into public.pilot_bill_events(organization_id,bill_id,revision,actor,state) values(target_org,bill,expected_revision+1,actor_user,next_state);
  return expected_revision+1;
end $$;
revoke all on function public.record_pilot_bill(uuid,uuid,uuid,int,text,text,text,date,bigint,text) from public,anon,authenticated;
grant execute on function public.record_pilot_bill(uuid,uuid,uuid,int,text,text,text,date,bigint,text) to service_role;

create function public.pilot_cash_items(target_org uuid)
returns table(id uuid,direction text,name text,number text,due date,currency text,amount_minor bigint,kind text,follow_on date,revision integer)
language sql stable security invoker set search_path = '' as $$
 select i.id,'in'::text,i.counterparty_name,i.invoice_number,i.due_date,i.currency,round((i.amount-i.paid_amount)*100)::bigint,
   f.kind,f.follow_on,0
 from public.invoices i left join lateral (
   select h.kind,h.follow_on from public.pilot_followups h
   where h.organization_id=target_org and h.invoice_id=i.id order by h.revision desc limit 1
 ) f on true
 where i.organization_id=target_org and i.status in ('pending','overdue')
 union all
 select b.id,'out'::text,b.supplier,b.document_number,b.due_date,b.currency,b.amount_minor,null,null,b.revision
 from public.pilot_bills b where b.organization_id=target_org and b.state='open';
$$;
revoke all on function public.pilot_cash_items(uuid) from public,anon,authenticated;
grant execute on function public.pilot_cash_items(uuid) to service_role;
create index pilot_bill_event_owner on public.pilot_bill_events(organization_id,bill_id);
