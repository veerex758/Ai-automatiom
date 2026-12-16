create schema if not exists extensions;

do $$
begin
  if exists (select 1 from net.http_request_queue) then
    raise exception 'pg_net request queue is not empty; migration aborted';
  end if;
  if exists (select 1 from net._http_response) then
    raise exception 'pg_net response table is not empty; migration aborted';
  end if;
  if exists (select 1 from cron.job where command ilike '%net.%') then
    raise exception 'A cron job references pg_net; migration aborted';
  end if;
end
$$;

drop extension pg_net;
create extension pg_net with schema extensions;

do $$
begin
  if not exists (
    select 1
    from pg_extension e
    join pg_namespace n on n.oid = e.extnamespace
    where e.extname = 'pg_net' and n.nspname = 'extensions'
  ) then
    raise exception 'pg_net is not registered in extensions schema';
  end if;
  if to_regclass('net.http_request_queue') is null
    or to_regclass('net._http_response') is null then
    raise exception 'pg_net runtime objects were not recreated';
  end if;
end
$$;
