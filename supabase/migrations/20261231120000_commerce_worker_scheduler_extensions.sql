-- Restore the isolated Commerce Preview worker prerequisites without resetting
-- the rehearsal database or replaying historical application migrations.
-- pg_net creates its own protected "net" schema while the extension is registered
-- under "extensions"; pg_cron creates the "cron" schema.
create schema if not exists extensions;

-- Earlier Commerce migrations install these extensions on a clean database.
-- Rehearsal may have their ledger entries without the extension runtime installed.
do $install$
begin
  if not exists (select 1 from pg_extension where extname='pg_cron') then
    execute 'create extension pg_cron with schema pg_catalog';
  end if;
  if not exists (select 1 from pg_extension where extname='pg_net') then
    execute 'create extension pg_net with schema extensions';
  end if;
end;
$install$;

grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

do $verify$
begin
  if not exists (
    select 1 from pg_extension e
    join pg_namespace n on n.oid=e.extnamespace
    where e.extname='pg_cron' and n.nspname='pg_catalog'
  ) then
    raise exception 'pg_cron is not installed in pg_catalog';
  end if;

  if not exists (
    select 1 from pg_extension e
    join pg_namespace n on n.oid=e.extnamespace
    where e.extname='pg_net' and n.nspname='extensions'
  ) then
    raise exception 'pg_net is not registered in extensions';
  end if;

  if to_regnamespace('cron') is null
    or to_regprocedure('cron.schedule(text,text,text)') is null then
    raise exception 'pg_cron schedule API is unavailable';
  end if;

  if to_regnamespace('net') is null
    or to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    raise exception 'pg_net HTTP POST API is unavailable';
  end if;
end;
$verify$;
