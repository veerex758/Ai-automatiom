-- Every tenant-owned Commerce table must be protected by RLS.
-- Every authenticated policy on a workspace_id table must have a real predicate;
-- an unconditional USING/WITH CHECK policy would expose one tenant to another.
-- Catalog-only, transaction-wrapped regression; run only in Database CI.

begin;

do $$
declare
  v_table record;
  v_policy record;
  v_authenticated_policy_count integer;
  v_has_client_privilege boolean;
begin
  for v_table in
    select
      c.oid,
      c.relname,
      c.relrowsecurity,
      c.relkind
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid
      and a.attname = 'workspace_id'
      and a.attnum > 0
      and not a.attisdropped
    where n.nspname = 'public'
      and c.relname like 'commerce_%'
      and c.relkind in ('r','p')
    order by c.relname
  loop
    if not v_table.relrowsecurity then
      raise exception 'Tenant-owned table public.% has workspace_id but RLS is disabled',
        v_table.relname;
    end if;

    select count(*) into v_authenticated_policy_count
    from pg_policies p
    where p.schemaname = 'public'
      and p.tablename = v_table.relname
      and 'authenticated' = any(p.roles);

    select
      has_table_privilege('authenticated', format('public.%I', v_table.relname), 'SELECT')
      or has_table_privilege('authenticated', format('public.%I', v_table.relname), 'INSERT')
      or has_table_privilege('authenticated', format('public.%I', v_table.relname), 'UPDATE')
      or has_table_privilege('authenticated', format('public.%I', v_table.relname), 'DELETE')
    into v_has_client_privilege;

    if v_authenticated_policy_count = 0 and v_has_client_privilege then
      raise exception 'Tenant-owned table public.% has authenticated privileges but no authenticated RLS policy',
        v_table.relname;
    end if;

    for v_policy in
      select p.policyname, p.qual, p.with_check
      from pg_policies p
      where p.schemaname = 'public'
        and p.tablename = v_table.relname
        and 'authenticated' = any(p.roles)
    loop
      if lower(coalesce(btrim(v_policy.qual), '')) in ('true','(true)','((true))')
        or lower(coalesce(btrim(v_policy.with_check), '')) in ('true','(true)','((true))') then
        raise exception
          'Tenant-owned table public.% has unconditional authenticated policy %',
          v_table.relname, v_policy.policyname;
      end if;
    end loop;
  end loop;
end;
$$;

rollback;
