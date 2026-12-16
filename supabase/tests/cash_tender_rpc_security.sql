begin;

do $$
declare
  v_security_definer boolean;
  v_anon_execute boolean;
  v_authenticated_execute boolean;
begin
  select p.prosecdef,
         has_function_privilege('anon', p.oid, 'EXECUTE'),
         has_function_privilege('authenticated', p.oid, 'EXECUTE')
    into v_security_definer, v_anon_execute, v_authenticated_execute
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'place_commerce_multi_line_order_with_cash_tender'
    and p.pronargs = 7;

  if not found then
    raise exception 'Cash tender RPC is missing';
  end if;
  if v_security_definer then
    raise exception 'Public cash tender RPC must be SECURITY INVOKER';
  end if;
  if v_anon_execute then
    raise exception 'Anonymous callers must not execute the cash tender RPC';
  end if;
  if not v_authenticated_execute then
    raise exception 'Authenticated merchant callers must be able to execute the cash tender RPC';
  end if;
end;
$$;

rollback;
