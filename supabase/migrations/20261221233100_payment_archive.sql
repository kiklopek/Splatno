create function public.payment_archive(target_org uuid, query_text text, scope text, ordering text, page_number integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with matches as materialized (
    select b.id, b.amount, b.counterparty_name, b.booked_on, b.match_status
    from public.bank_payments b
    where b.organization_id = target_org
      and (scope = 'all' or (scope = 'review' and b.match_status in ('unmatched','ambiguous')))
      and (query_text = '' or strpos(lower(b.counterparty_name),lower(query_text))>0
        or strpos(lower(b.external_id),lower(query_text))>0 or strpos(b.variable_symbol,query_text)>0
        or exists (select from public.invoices i where i.organization_id=target_org and i.id=b.invoice_id
          and strpos(lower(i.invoice_number),lower(query_text))>0)
        or exists (select from public.bank_payment_allocations a join public.invoices i
          on i.id=a.invoice_id and i.organization_id=a.organization_id
          where a.organization_id=target_org and a.bank_payment_id=b.id and a.is_committed
          and strpos(lower(i.invoice_number),lower(query_text))>0))
  ), paged as (
    select id from matches order by
      case when ordering='amount_asc' then amount end,
      case when ordering='amount_desc' then amount end desc,
      case when ordering='name_asc' then lower(counterparty_name) end,
      case when ordering='name_desc' then lower(counterparty_name) end desc,
      case when ordering='default' then case match_status when 'unmatched' then 0 when 'ambiguous' then 1 when 'matched' then 2 else 3 end end,
      booked_on desc, id
    limit 100 offset (page_number-1)*100
  )
  select jsonb_build_object('total',(select count(*) from matches),'ids',array(select id from paged));
$$;
revoke all on function public.payment_archive(uuid,text,text,text,integer) from public,anon,authenticated;
grant execute on function public.payment_archive(uuid,text,text,text,integer) to service_role;
