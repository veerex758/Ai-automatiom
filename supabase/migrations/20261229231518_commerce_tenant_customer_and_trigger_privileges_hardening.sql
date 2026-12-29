-- Harden customer privacy and SECURITY DEFINER trigger privileges.
--
-- PostgreSQL combines permissive RLS policies with OR. A membership-wide
-- customer policy therefore bypasses the narrower CRM permission policies.
-- Customer reads/writes must flow through crm.read / crm.manage.
drop policy if exists "members manage customers" on public.commerce_customers;
drop policy if exists "non-cashier members manage customers" on public.commerce_customers;

-- Trigger functions are invoked by PostgreSQL when their owning triggers fire.
-- API roles do not need EXECUTE on SECURITY DEFINER trigger functions.
-- Remove default PUBLIC EXECUTE grants and any explicit client/service grants.
do $$
declare
  v_function record;
begin
  for v_function in
    select distinct p.oid::regprocedure as signature
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    join pg_trigger t on t.tgfoid = p.oid
    where not t.tgisinternal
      and n.nspname = 'commerce_private'
      and p.prosecdef
  loop
    execute format(
      'revoke all privileges on function %s from public, anon, authenticated, service_role',
      v_function.signature
    );
  end loop;
end;
$$;
