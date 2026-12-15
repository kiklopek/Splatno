-- Append-only history. The caller supplies the version seen in the UI.
create table public.pilot_followups (
  organization_id uuid not null,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  revision integer not null check (revision>0),
  actor uuid not null,
  kind text not null check(kind in ('promise','dispute','resolved')),
  follow_on date,
  note text not null check(char_length(note)<=500),
  created_at timestamptz not null default clock_timestamp(),
  primary key (organization_id,invoice_id,revision),
  check ((kind='resolved')=(follow_on is null))
);
alter table public.pilot_followups enable row level security;
revoke all on public.pilot_followups from public,anon,authenticated,service_role;
grant select,insert on public.pilot_followups to service_role;
create index pilot_followups_invoice_idx on public.pilot_followups(invoice_id);

create function public.save_pilot_followup(target_org uuid, target_invoice uuid, actor_user uuid,
  expected_revision integer, expected_update timestamptz, new_kind text, new_date date, new_note text)
returns integer language plpgsql security invoker set search_path='' as $$
declare
  current_bill public.invoices;
  last_event public.pilot_followups;
  today date := (now() at time zone 'Europe/Prague')::date;
begin
  perform 1 from public.organization_members m where m.organization_id=target_org and m.user_id=actor_user
    and m.role in ('admin','accounting') and m.support_expires_at is null for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  select * into current_bill from public.invoices where organization_id=target_org and id=target_invoice for update;
  if not found or current_bill.status not in ('pending','overdue') or current_bill.updated_at is distinct from expected_update
    then raise exception 'invoice_changed' using errcode='40001'; end if;
  select * into last_event from public.pilot_followups where organization_id=target_org and invoice_id=target_invoice order by revision desc limit 1;
  if coalesce(last_event.revision,0) is distinct from expected_revision then raise exception 'revision_changed' using errcode='40001'; end if;
  if new_kind is null or new_kind not in ('promise','dispute','resolved')
    or (new_kind='resolved' and (new_date is not null or last_event.kind is null or last_event.kind='resolved'))
    or (new_kind<>'resolved' and (new_date is null or new_date<today))
    or (new_kind='dispute' and coalesce(trim(new_note),'')='')
    or char_length(new_note)>500 then raise exception 'invalid_followup' using errcode='22023'; end if;
  if new_kind<>'resolved' then
    perform 1 from public.reminder_log where organization_id=target_org and invoice_id=target_invoice and status in ('queued','failed') for update nowait;
    if exists(select 1 from public.reminder_log where organization_id=target_org and invoice_id=target_invoice and status='queued' and lease_expires_at>now())
      then raise exception 'in_flight' using errcode='55000'; end if;
    update public.reminder_log set status='skipped',error_message=null,lease_token=null,lease_expires_at=null,updated_at=clock_timestamp()
      where organization_id=target_org and invoice_id=target_invoice and status in ('queued','failed');
    update public.invoices set reminders_paused=true,reminders_paused_at=coalesce(reminders_paused_at,clock_timestamp()),
      reminders_paused_by=coalesce(reminders_paused_by,actor_user),next_reminder_at=null,updated_by=actor_user,updated_at=clock_timestamp()
      where organization_id=target_org and id=target_invoice;
  end if;
  insert into public.pilot_followups(organization_id,invoice_id,revision,actor,kind,follow_on,note)
    values(target_org,target_invoice,expected_revision+1,actor_user,new_kind,new_date,coalesce(trim(new_note),''));
  return expected_revision+1;
end $$;
revoke all on function public.save_pilot_followup(uuid,uuid,uuid,integer,timestamptz,text,date,text) from public,anon,authenticated;
grant execute on function public.save_pilot_followup(uuid,uuid,uuid,integer,timestamptz,text,date,text) to service_role;

-- A manual override must first close the promise or dispute.
create function private.pilot_pause_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if (select kind from public.pilot_followups where organization_id=old.organization_id and invoice_id=old.id order by revision desc limit 1) in ('promise','dispute') then
    raise exception 'active_followup' using errcode='55000';
  end if;
  return new;
end $$;
revoke all on function private.pilot_pause_guard() from public,anon,authenticated;
create trigger pilot_pause_guard before update of reminders_paused on public.invoices
  for each row when (old.reminders_paused and not new.reminders_paused and new.status in ('pending','overdue'))
  execute function private.pilot_pause_guard();

create function public.pilot_followup_history(target_org uuid, targets uuid[])
returns table(invoice_id uuid,revision integer,kind text,follow_on date,note text,created_at timestamptz)
language sql stable security invoker set search_path='' as $$
  select h.invoice_id,h.revision,h.kind,h.follow_on,h.note,h.created_at from unnest(targets) t(id)
  cross join lateral (select * from public.pilot_followups f where f.organization_id=target_org and f.invoice_id=t.id order by f.revision desc limit 5) h
  order by h.invoice_id,h.revision desc
$$;
revoke all on function public.pilot_followup_history(uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.pilot_followup_history(uuid,uuid[]) to service_role;

-- A dispute can have opened since the statement preview. Re-check in the
-- transaction committing the allocation. A human assignment has no match_reason.
create function private.pilot_dispute_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from public.bank_payments p where p.organization_id=new.organization_id
    and p.id=new.bank_payment_id and p.source='bank_import' and p.match_reason is not null)
    and (select kind from public.pilot_followups where organization_id=new.organization_id
    and invoice_id=new.invoice_id order by revision desc limit 1)='dispute'
    then raise exception 'proposal_changed'; end if;
  return new;
end $$;
revoke all on function private.pilot_dispute_guard() from public,anon,authenticated;
create trigger pilot_dispute_guard before insert or update of is_committed,bank_payment_id,invoice_id
  on public.bank_payment_allocations for each row when (new.is_committed)
  execute function private.pilot_dispute_guard();
