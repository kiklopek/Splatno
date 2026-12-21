begin;
do $$
declare k text := repeat('a',64);
begin
 if has_function_privilege('authenticated','public.reserve_fio_read(text)','execute')
 or has_function_privilege('anon','public.reserve_fio_read(text)','execute')
 or not has_function_privilege('service_role','public.reserve_fio_read(text)','execute')
 then raise exception 'incorrect Fio reservation permissions'; end if;
 if public.reserve_fio_read('invalid') or public.reserve_fio_read(null) then raise exception 'invalid digest'; end if;
 if not public.reserve_fio_read(k) then raise exception 'first read'; end if;
 if public.reserve_fio_read(k) then raise exception 'duplicate read'; end if;
 if not public.reserve_fio_read(repeat('b',64)) then raise exception 'different token'; end if;
 update private.fio_read_intervals set next_read=now()-interval '1 second' where token_hash=k;
 if not public.reserve_fio_read(k) then raise exception 'retry after interval'; end if;
end $$;
rollback;
