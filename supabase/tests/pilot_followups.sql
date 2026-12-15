begin;
do $$
declare
  org_a uuid := 'ab000000-0000-4000-8000-000000000001';
  org_b uuid := 'ab000000-0000-4000-8000-000000000002';
  actor uuid := 'ab000000-0000-4000-8000-000000000003';
  invoice_a uuid := 'ab000000-0000-4000-8000-000000000004';
  policy_a uuid := 'ab000000-0000-4000-8000-000000000005';
  job uuid := 'ab000000-0000-4000-8000-000000000006';
  stamp timestamptz;
begin
  insert into auth.users(id,email) values(actor,'reminder-api@example.com');
  insert into public.organizations(id,name,ico) values(org_a,'Reminders A','27082440'),(org_b,'Reminders B','25596641');
  insert into public.organization_members(organization_id,user_id,email,role) values(org_a,actor,'reminder-api@example.com','admin');
  insert into public.subscriptions(organization_id,status,billing_exempt) values(org_a,'active',true);
  insert into public.reminder_policies(id,organization_id,name,is_default,days_from_due) values(policy_a,org_a,'Default',true,array[-3,0,7,14]);
  insert into public.invoices(id,organization_id,invoice_number,counterparty_name,counterparty_email,amount_without_vat,vat_rate,amount,currency,issue_date,due_date,created_by,reminder_policy_id,reminder_days_snapshot)
    values(invoice_a,org_a,'FV-R-001','Buyer','buyer@example.com',100,21,121,'CZK',current_date,current_date+7,actor,policy_a,array[-3,0,7,14]);
  insert into public.reminder_log(id,organization_id,invoice_id,stage,scheduled_for,sent_to,status)
    values(job,org_a,invoice_a,'before_due',current_date+4,'buyer@example.com','queued');
  set local role service_role;
  select updated_at into stamp from public.invoices where id=invoice_a;
  begin
    perform public.save_pilot_followup(org_b,invoice_a,actor,0,stamp,'promise',current_date+10,'');
    raise exception 'cross-company write';
  exception when insufficient_privilege then null;
  end;
  perform public.save_pilot_followup(org_a,invoice_a,actor,0,stamp,'promise',current_date+10,'');
  if (select status from public.reminder_log where id=job)<>'skipped' then raise exception 'queued reminder retained'; end if;
  select updated_at into stamp from public.invoices where id=invoice_a;
  begin
    perform public.save_pilot_followup(org_a,invoice_a,actor,0,stamp,'dispute',current_date+10,'review');
    raise exception 'stale version accepted';
  exception when serialization_failure then null;
  end;
  perform public.save_pilot_followup(org_a,invoice_a,actor,1,stamp,'dispute',current_date+10,'review');
  begin
    perform public.set_api_invoice_reminders(org_a,actor,invoice_a,false);
    raise exception 'resumed during dispute';
  exception when object_not_in_prerequisite_state then null;
  end;
  select updated_at into stamp from public.invoices where id=invoice_a;
  perform public.save_pilot_followup(org_a,invoice_a,actor,2,stamp,'resolved',null,'');
  if (select count(*) from public.pilot_followup_history(org_a,array[invoice_a]))<>3 then raise exception 'history mismatch'; end if;
  if not (select reminders_paused from public.invoices where id=invoice_a) then raise exception 'unexpected resume'; end if;
  perform public.set_api_invoice_reminders(org_a,actor,invoice_a,false);
  reset role;
end $$;
rollback;
