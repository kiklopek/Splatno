-- Shared between workers. A reservation is consumed even if the request times out.
create table private.fio_read_intervals (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  next_read timestamptz not null
);
revoke all on private.fio_read_intervals from public, anon, authenticated, service_role;
create function public.reserve_fio_read(token_digest text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if token_digest is null or token_digest !~ '^[0-9a-f]{64}$' then return false; end if;
  insert into private.fio_read_intervals as current_slot(token_hash,next_read)
  values(token_digest,clock_timestamp()+interval '31 seconds')
  on conflict(token_hash) do update set next_read=clock_timestamp()+interval '31 seconds'
    where current_slot.next_read<=clock_timestamp();
  return found;
end $$;
revoke all on function public.reserve_fio_read(text) from public, anon, authenticated;
grant execute on function public.reserve_fio_read(text) to service_role;
