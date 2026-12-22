alter table public.pilot_bills add column paid_minor bigint not null default 0;
update public.pilot_bills set paid_minor=amount_minor where state='settled';
alter table public.pilot_bills add constraint bill_balance check (
  paid_minor between 0 and amount_minor and (state='settled')=(paid_minor=amount_minor)
);
alter table public.pilot_bill_events add column action text, add column snapshot jsonb;
-- Prior versions supported only full settlement, cancellation and reopening.
update public.pilot_bill_events e set action=case when e.revision=1 then 'create' else e.state end,
  snapshot=to_jsonb(b)-'organization_id'-'id'||jsonb_build_object('state',e.state,'revision',e.revision,
  'paid_minor',case when e.state='settled' then b.amount_minor else 0 end)
from public.pilot_bills b where b.organization_id=e.organization_id and b.id=e.bill_id;
alter table public.pilot_bill_events alter column action set not null, alter column snapshot set not null;
create index pilot_bill_due on public.pilot_bills(organization_id,state,due_date,id);

create or replace function public.record_pilot_bill(target_org uuid, actor_user uuid, bill uuid, expected_revision int, next_state text,
  vendor text default null, document text default null, due date default null, minor bigint default null, code text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare b public.pilot_bills; previous bigint;
begin
  if not exists(select from public.organization_members where organization_id=target_org and user_id=actor_user and role in ('admin','accounting')) then
    raise insufficient_privilege;
  end if;
  if expected_revision=0 and next_state='open' then
    insert into public.pilot_bills(id,organization_id,supplier,document_number,due_date,amount_minor,currency,state,revision)
    values(bill,target_org,btrim(vendor),btrim(document),due,minor,code,'open',1) returning * into b;
  else
    select * into b from public.pilot_bills where organization_id=target_org and id=bill for update;
    if not found or b.revision is distinct from expected_revision then raise serialization_failure; end if;
    if next_state='open' and b.state in ('settled','cancelled') then
      select (snapshot->>'paid_minor')::bigint into b.paid_minor from public.pilot_bill_events
        where organization_id=target_org and bill_id=bill and revision=b.revision-1;
      b.state:='open';
    elsif b.state<>'open' then raise invalid_parameter_value;
    elsif next_state='edit' and b.paid_minor=0 then
      b.supplier:=btrim(vendor); b.document_number:=btrim(document); b.due_date:=due;
      b.amount_minor:=minor; b.currency:=code;
    elsif next_state='cancelled' and b.paid_minor=0 then b.state:='cancelled';
    elsif next_state='settled' then b.paid_minor:=b.amount_minor; b.state:='settled';
    elsif next_state='payment' and minor>0 and minor<=b.amount_minor-b.paid_minor then
      b.paid_minor:=b.paid_minor+minor;
      if b.paid_minor=b.amount_minor then b.state:='settled'; end if;
    elsif next_state='reverse' and b.paid_minor>0 then
      -- Find the last smaller cumulative balance, skipping previous undo events.
      select (snapshot->>'paid_minor')::bigint into previous from public.pilot_bill_events
        where organization_id=target_org and bill_id=bill and (snapshot->>'paid_minor')::bigint<b.paid_minor
        order by revision desc limit 1;
      if previous is null then raise invalid_parameter_value; end if;
      b.paid_minor:=previous;
    else raise invalid_parameter_value; end if;
    update public.pilot_bills set state=b.state,paid_minor=b.paid_minor,supplier=b.supplier,document_number=b.document_number,
      due_date=b.due_date,amount_minor=b.amount_minor,currency=b.currency,revision=b.revision+1
      where organization_id=target_org and id=bill returning * into b;
  end if;
  insert into public.pilot_bill_events(organization_id,bill_id,revision,actor,state,action,snapshot)
    values(target_org,bill,b.revision,actor_user,b.state,case when b.revision=1 then 'create' else next_state end,to_jsonb(b)-'organization_id'-'id');
  return b.revision;
end $$;

create function public.list_pilot_bills(target_org uuid, scope text, search_text text, page_number integer)
returns jsonb language sql stable security invoker set search_path='' as $$
  with filtered as materialized (
    select b.* from public.pilot_bills b where b.organization_id=target_org
      and (scope='all' or b.state=scope or (scope='overdue' and b.state='open' and b.due_date<(now() at time zone 'Europe/Prague')::date))
      and (search_text='' or strpos(lower(b.supplier||' '||b.document_number),lower(search_text))>0)
  ), paged as (
    select * from filtered order by due_date,id limit 25 offset (page_number-1)*25
  )
  select jsonb_build_object('total',(select count(*) from filtered),'rows',coalesce(
    (select jsonb_agg(to_jsonb(p)-'organization_id' order by p.due_date,p.id) from paged p),'[]'));
$$;
create function public.pilot_bill_history(target_org uuid,bill uuid,page_number integer)
returns jsonb language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(e) order by revision desc),'[]') from (
    select revision,action,recorded_at,snapshot from public.pilot_bill_events
    where organization_id=target_org and bill_id=bill order by revision desc limit 25 offset (page_number-1)*25
  ) e;
$$;
revoke all on function public.list_pilot_bills(uuid,text,text,integer),public.pilot_bill_history(uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.list_pilot_bills(uuid,text,text,integer),public.pilot_bill_history(uuid,uuid,integer) to service_role;
create or replace function public.pilot_cash_items(target_org uuid)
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
 select b.id,'out'::text,b.supplier,b.document_number,b.due_date,b.currency,b.amount_minor-b.paid_minor,null,null,b.revision
 from public.pilot_bills b where b.organization_id=target_org and b.state='open';
$$;
