-- Remove inherited PUBLIC EXECUTE from SECURITY DEFINER helpers in the
-- non-exposed Commerce private schema, while preserving the exact role access
-- required by public invoker wrappers, RLS policies and trusted workers.
--
-- SECURITY DEFINER public wrappers execute nested helpers as their function
-- owner and do not require an API-role grant on the private helper.
-- SECURITY INVOKER wrappers do require explicit caller-role EXECUTE grants.
do $commerce_private_acl$
declare
  v_function record;
  v_caller record;
  v_signature text;
  v_public_grants integer := 0;
begin
  for v_function in
    select p.oid,p.proname
    from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='commerce_private'
      and p.prosecdef
      and exists (
        select 1
        from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        where a.grantee=0 and a.privilege_type='EXECUTE'
      )
    order by p.proname
  loop
    v_signature := v_function.oid::regprocedure::text;

    execute format('revoke execute on function %s from public',v_signature);

    -- service_role is the trusted server-side worker role. Preserve its
    -- pre-migration effective execution rights explicitly.
    execute format('grant execute on function %s to service_role',v_signature);

    -- Preserve only the anonymous/authenticated execution rights granted by
    -- existing public SECURITY INVOKER wrappers that directly call this helper.
    for v_caller in
      select p.oid,
        has_function_privilege('anon',p.oid,'EXECUTE') as anon_exec,
        has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_exec
      from pg_proc p
      join pg_namespace n on n.oid=n.pronamespace
      where n.nspname='public'
        and p.prokind='f'
        and not p.prosecdef
        and pg_get_functiondef(p.oid) like
          ('%commerce_private.'||v_function.proname||'(%')
    loop
      if v_caller.anon_exec then
        execute format('grant execute on function %s to anon',v_signature);
      end if;
      if v_caller.authenticated_exec then
        execute format('grant execute on function %s to authenticated',v_signature);
      end if;
    end loop;

    -- Preserve authenticated execution for helpers called by RLS policies.
    if exists (
      select 1
      from pg_policies p
      where p.schemaname='public'
        and (
          coalesce(p.qual,'') like
            ('%commerce_private.'||v_function.proname||'%')
          or coalesce(p.with_check,'') like
            ('%commerce_private.'||v_function.proname||'%')
        )
    ) then
      execute format('grant execute on function %s to authenticated',v_signature);
    end if;

    v_public_grants := v_public_grants + 1;
  end loop;

  if v_public_grants = 0 then
    raise exception 'Expected inherited PUBLIC EXECUTE grants were not found';
  end if;

  if exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where n.nspname='commerce_private'
      and p.prosecdef
      and a.grantee=0
      and a.privilege_type='EXECUTE'
  ) then
    raise exception 'One or more Commerce private SECURITY DEFINER functions retain PUBLIC EXECUTE';
  end if;
end;
$commerce_private_acl$;
