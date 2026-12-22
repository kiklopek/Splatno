begin;
create function pg_temp.document(doc uuid, kind text, payer boolean, gross numeric, net numeric, lines_gross numeric, deposits jsonb, number text)
returns jsonb language sql as $$
  select jsonb_build_object('original_total', gross, 'total_source', 'manual', 'initial_paid', 0, 'issued_document',
    jsonb_strip_nulls(jsonb_build_object('version', 1, 'request_id', doc, 'request_hash', '', 'kind', kind,
      'supplier', jsonb_build_object('vat_payer', payer), 'customer_id', 'ad000000-0000-4000-8000-000000000010',
      'invoice_number', number, 'deposits', deposits,
      'totals', jsonb_build_object('gross', gross, 'net', net,
        'lines', jsonb_build_array(jsonb_build_object('gross', lines_gross)),
        'breakdown', jsonb_build_array(jsonb_build_object('rate', 21, 'net', net, 'tax', gross - net, 'gross', gross))))))
$$;
create function pg_temp.part(doc uuid, tax text) returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object('id', id, 'number', invoice_number, 'gross', amount, 'net', amount_without_vat,
    'breakdown', money_evidence#>'{issued_document,totals,breakdown}', 'tax_number', tax)) from public.invoices where id = doc
$$;
create function pg_temp.add(doc uuid, kind text, payer boolean, gross numeric, net numeric, lines_gross numeric, deposits jsonb, number text)
returns void language sql as $$
  insert into public.invoices(id, organization_id, customer_id, invoice_number, counterparty_name, counterparty_email, amount_without_vat, vat_rate, amount,
    currency, issue_date, due_date, created_by, status, paid_at, money_evidence)
  values (doc, 'ad000000-0000-4000-8000-000000000001', 'ad000000-0000-4000-8000-000000000010', number, 'Buyer', 'buyer@example.com', net, 21, gross,
    'CZK', current_date, current_date + 14, 'ad000000-0000-4000-8000-000000000003',
    case when gross = 0 then 'paid' else 'pending' end, case when gross = 0 then now() end,
    pg_temp.document(doc, kind, payer, gross, net, lines_gross, deposits, number))
$$;
do $$
declare
  org uuid := 'ad000000-0000-4000-8000-000000000001';
  other uuid := 'ad000000-0000-4000-8000-000000000002';
  actor uuid := 'ad000000-0000-4000-8000-000000000003';
  customer uuid := 'ad000000-0000-4000-8000-000000000010';
  d1 uuid := 'ad000000-0000-4000-8000-000000000021';
  d2 uuid := 'ad000000-0000-4000-8000-000000000022';
  f1 uuid := 'ad000000-0000-4000-8000-000000000031';
  f2 uuid := 'ad000000-0000-4000-8000-000000000032';
  f3 uuid := 'ad000000-0000-4000-8000-000000000033';
  message text; tax text; report jsonb; pay uuid; second jsonb;
begin
  insert into auth.users(id, email) values (actor, 'deposits@example.com');
  insert into public.organizations(id, name, ico) values (org, 'Deposits A', '27082440'), (other, 'Deposits B', '25596641');
  insert into public.organization_members(organization_id, user_id, email, role) values (org, actor, 'deposits@example.com', 'admin');
  insert into public.subscriptions(organization_id, status, billing_exempt) values (org, 'active', true);
  insert into public.customers(id, organization_id, name, ico) values (customer, org, 'Buyer', '25596641');
  perform pg_temp.add(d1, 'deposit', true, 121, 100, 121, null, 'ZF-1');
  perform pg_temp.add(d2, 'deposit', true, 242, 200, 242, null, 'ZF-2');

  -- An unpaid deposit carries no VAT, cannot be taxed and cannot be deducted.
  report := public.invoice_report_summary(org, actor, current_date, current_date, 'issue_date', 'CZK');
  if report->'vat_breakdown' <> '[]'::jsonb then raise exception 'unpaid deposit reported as VAT'; end if;
  if exists (select 1 from public.available_deposits(org, customer, 'CZK')) then raise exception 'unpaid deposit offered'; end if;
  begin perform public.issue_deposit_tax(org, actor, d1); raise exception 'accepted';
  exception when raise_exception then get stacked diagnostics message = message_text; if message <> 'deposit_unpaid' then raise; end if; end;
  begin perform pg_temp.add(f1, null, true, 242, 200, 363, jsonb_build_array(pg_temp.part(d1, 'DP-ZF-1')), 'FV-1'); raise exception 'accepted';
  exception when raise_exception then get stacked diagnostics message = message_text; if message <> 'deposit_unavailable' then raise; end if; end;

  perform public.confirm_manual_payment(org, d1, actor, 121, current_date);
  perform public.confirm_manual_payment(org, d2, actor, 242, current_date);
  if (select count(*) from public.available_deposits(org, customer, 'CZK')) <> 2 then raise exception 'paid deposits missing'; end if;
  if exists (select 1 from public.available_deposits(other, customer, 'CZK')) or exists (select 1 from public.available_deposits(org, customer, 'EUR'))
    then raise exception 'deposit leaked between companies or currencies'; end if;

  -- A VAT payer needs the tax document first. It is issued once.
  begin perform pg_temp.add(f1, null, true, 242, 200, 363, jsonb_build_array(pg_temp.part(d1, 'DP-ZF-1')), 'FV-1'); raise exception 'accepted';
  exception when raise_exception then get stacked diagnostics message = message_text; if message <> 'deposit_tax_missing' then raise; end if; end;
  begin perform public.issue_deposit_tax(other, actor, d1); raise exception 'accepted';
  exception when insufficient_privilege then null; end;
  tax := public.issue_deposit_tax(org, actor, d1);
  if tax <> 'DP-ZF-1' or public.issue_deposit_tax(org, actor, d1) <> tax then raise exception 'tax document not idempotent'; end if;
  perform public.issue_deposit_tax(org, actor, d2);
  report := public.invoice_report_summary(org, actor, current_date, current_date, 'issue_date', 'CZK');
  if (report#>>'{vat_breakdown,0,tax}')::numeric <> 63 then raise exception 'deposit VAT missing %', report->'vat_breakdown'; end if;

  -- The deduction must match the stored deposit and the total.
  begin perform pg_temp.add(f1, null, true, 243, 200, 363, jsonb_build_array(pg_temp.part(d1, tax)), 'FV-1'); raise exception 'accepted';
  exception when raise_exception then get stacked diagnostics message = message_text; if message <> 'deposit_total_mismatch' then raise; end if; end;
  begin perform pg_temp.add(f1, null, true, 263, 220, 363, jsonb_build_array(pg_temp.part(d1, tax) || '{"gross":100}'), 'FV-1'); raise exception 'accepted';
  exception when raise_exception then get stacked diagnostics message = message_text; if message <> 'deposit_unavailable' then raise; end if; end;
  begin perform pg_temp.add(f1, null, true, 121, 100, 363, jsonb_build_array(pg_temp.part(d1, tax), pg_temp.part(d1, tax)), 'FV-1'); raise exception 'accepted';
  exception when raise_exception then get stacked diagnostics message = message_text; if message <> 'deposit_unavailable' then raise; end if; end;

  -- Exactly once.
  perform pg_temp.add(f1, null, true, 242, 200, 363, jsonb_build_array(pg_temp.part(d1, tax)), 'FV-1');
  begin perform pg_temp.add(f2, null, true, 242, 200, 363, jsonb_build_array(pg_temp.part(d1, tax)), 'FV-2'); raise exception 'accepted';
  exception when raise_exception then get stacked diagnostics message = message_text; if message <> 'deposit_unavailable' then raise; end if; end;
  if exists (select 1 from public.invoices where id = f2) then raise exception 'rejected settlement persisted'; end if;
  report := public.invoice_report_summary(org, actor, current_date, current_date, 'issue_date', 'CZK');
  if (report->>'total')::numeric <> 605 or (report#>>'{vat_breakdown,0,tax}')::numeric <> 105 then raise exception 'money counted twice'; end if;

  -- The deposit cannot lose its payment while it is deducted or taxed.
  begin perform public.reopen_paid_invoice(org, d1, actor, 'pending', null); raise exception 'accepted';
  exception when raise_exception then get stacked diagnostics message = message_text; if message <> 'deposit_settled' then raise; end if; end;
  select bank_payment_id into pay from public.bank_payment_allocations where invoice_id = d1;
  begin perform public.unassign_bank_payment_allocations(org, pay, actor); raise exception 'accepted';
  exception when raise_exception then get stacked diagnostics message = message_text; if message <> 'deposit_settled' then raise; end if; end;
  begin perform public.withdraw_deposit_tax(org, actor, d1); raise exception 'accepted';
  exception when raise_exception then get stacked diagnostics message = message_text; if message <> 'deposit_settled' then raise; end if; end;
  begin perform public.reopen_paid_invoice(org, d2, actor, 'pending', null); raise exception 'accepted';
  exception when raise_exception then get stacked diagnostics message = message_text; if message <> 'deposit_taxed' then raise; end if; end;

  -- Cancelling the final invoice releases the deposit for exactly one new one.
  update public.invoices set status = 'cancelled' where id = f1;
  perform pg_temp.add(f2, null, true, 242, 200, 363, jsonb_build_array(pg_temp.part(d1, tax)), 'FV-2');
  begin update public.invoices set status = 'pending' where id = f1; raise exception 'accepted';
  exception when raise_exception then get stacked diagnostics message = message_text; if message <> 'deposit_unavailable' then raise; end if; end;

  -- Fully covered invoice: zero to pay, closed, never an open receivable.
  perform pg_temp.add(f3, null, true, 0, 0, 242, jsonb_build_array(pg_temp.part(d2, 'DP-ZF-2')), 'FV-3');
  begin update public.invoices set status = 'pending', paid_at = null where id = f3; raise exception 'accepted';
  exception when check_violation then null; end;
  if exists (select 1 from public.pilot_cash_items(org) where id = f3) then raise exception 'zero receivable'; end if;
  update public.invoices set status = 'cancelled', paid_at = null where id = f3;
  if (select count(*) from public.available_deposits(org, customer, 'CZK')) <> 1 then raise exception 'deposit not released'; end if;
  if not public.withdraw_deposit_tax(org, actor, d2) or public.withdraw_deposit_tax(org, actor, d2) then raise exception 'withdrawal'; end if;
  perform public.reopen_paid_invoice(org, d2, actor, 'pending', null);
  begin
    insert into public.invoices(organization_id, invoice_number, counterparty_name, counterparty_email, amount_without_vat, amount, issue_date, due_date, status, paid_at)
      values (org, 'FV-ZERO', 'Buyer', 'buyer@example.com', 0, 0, current_date, current_date, 'paid', now());
    raise exception 'accepted';
  exception when check_violation then null; end;
end $$;
do $$ begin
  if has_table_privilege('service_role', 'public.invoice_deposit_uses', 'insert') or has_table_privilege('authenticated', 'public.invoice_deposit_uses', 'select')
    or has_function_privilege('authenticated', 'public.issue_deposit_tax(uuid,uuid,uuid)', 'execute')
    or has_function_privilege('anon', 'public.available_deposits(uuid,uuid,text)', 'execute')
    then raise exception 'unexpected grant'; end if;
end $$;
rollback;
