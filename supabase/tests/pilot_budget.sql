begin;
do $$
declare
  org uuid:=gen_random_uuid(); other_org uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid();
  m date:=date_trunc('month',now() at time zone 'Europe/Prague')::date;
begin
  insert into auth.users(id,email) values(actor,'pilot-budget@example.invalid');
  insert into public.organizations(id,name,ico) values(org,'Budget A','27082440'),(other_org,'Budget B','25596641');
  insert into public.organization_members(organization_id,user_id,email,role) values(org,actor,'pilot-budget@example.invalid','admin');
  if has_table_privilege('authenticated','public.pilot_budget_revisions','SELECT') or
     has_table_privilege('service_role','public.pilot_budget_revisions','UPDATE') or
     has_function_privilege('authenticated','public.save_pilot_budget(uuid,uuid,date,integer,integer)','EXECUTE') then
    raise exception 'Unexpected budget permissions';
  end if;
  set local role service_role;
  begin
    perform public.save_pilot_budget(other_org,actor,m,0,500);
    raise exception 'cross-company write';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.save_pilot_budget(org,actor,m-1,0,500);
    raise exception 'past month accepted';
  exception when raise_exception then if sqlerrm<>'month_changed' then raise; end if;
  end;
  if public.save_pilot_budget(org,actor,m,0,490) is distinct from 1 then raise exception 'missing first revision'; end if;
  begin
    perform public.save_pilot_budget(org,actor,m,0,500);
    raise exception 'stale edit accepted';
  exception when raise_exception then if sqlerrm<>'budget_changed' then raise; end if;
  end;
  begin
    perform public.save_pilot_budget(org,actor,m,1,-1);
    raise exception 'negative budget';
  exception when check_violation then null;
  end;
  perform public.save_pilot_budget(org,actor,m,1,null);
  if (select count(*) from public.pilot_budget_revisions where organization_id=org)<>2 or
     (select budget_czk from public.pilot_budget_revisions where organization_id=org and revision=1) is distinct from 490 or
     (select budget_czk from public.pilot_budget_revisions where organization_id=org and revision=2) is not null then
    raise exception 'history changed';
  end if;
end $$;
rollback;
