-- A simulation setting only. No dependency from reconciliation, subscriptions or Stripe.
create table public.pilot_budget_revisions (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  month_start date not null check (extract(day from month_start) = 1),
  revision integer not null check (revision > 0),
  budget_czk integer check (budget_czk between 0 and 10000000),
  changed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (organization_id,month_start,revision)
);
create index pilot_budget_actor on public.pilot_budget_revisions(changed_by);
alter table public.pilot_budget_revisions enable row level security;
revoke all on public.pilot_budget_revisions from public,anon,authenticated,service_role;
grant select on public.pilot_budget_revisions to service_role;

create function public.save_pilot_budget(target_org uuid, actor_user uuid, target_month date, expected_revision integer, new_budget integer)
returns integer language plpgsql security definer set search_path='' as $$
declare current_revision integer;
begin
  if not exists (
    select 1 from public.organization_members where organization_id=target_org and user_id=actor_user and role='admin' for share
  ) then raise insufficient_privilege; end if;
  if target_month is distinct from date_trunc('month',now() at time zone 'Europe/Prague')::date then
    raise exception 'month_changed';
  end if;
  select coalesce(max(revision),0) into current_revision from public.pilot_budget_revisions
    where organization_id=target_org and month_start=target_month;
  if current_revision is distinct from expected_revision then raise exception 'budget_changed'; end if;
  -- The primary key also rejects racing writers that both observed the same revision.
  insert into public.pilot_budget_revisions(organization_id,month_start,revision,budget_czk,changed_by)
    values(target_org,target_month,current_revision+1,new_budget,actor_user);
  return current_revision+1;
end $$;
revoke all on function public.save_pilot_budget(uuid,uuid,date,integer,integer) from public,anon,authenticated;
grant execute on function public.save_pilot_budget(uuid,uuid,date,integer,integer) to service_role;
