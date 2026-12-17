-- Exposed delivery-rate RPCs must be invoker-scoped while preserving their
-- intended public storefront read and authenticated merchant write permissions.
-- The transaction is rolled back and creates no persistent fixture data.

begin;

do $$
declare
  v_get_definer boolean;
  v_save_definer boolean;
begin
  select p.prosecdef into v_get_definer
  from pg_proc p
  where p.oid = 'public.get_commerce_store_delivery_rates(text,text)'::regprocedure;

  select p.prosecdef into v_save_definer
  from pg_proc p
  where p.oid = 'public.save_commerce_store_delivery_rate(uuid,uuid,text,bigint,integer,integer,boolean)'::regprocedure;

  if v_get_definer is distinct from false then
    raise exception 'Public storefront delivery-rate read RPC must be SECURITY INVOKER';
  end if;
  if v_save_definer is distinct from false then
    raise exception 'Public merchant delivery-rate write RPC must be SECURITY INVOKER';
  end if;

  if not has_function_privilege('anon',
    'public.get_commerce_store_delivery_rates(text,text)', 'EXECUTE') then
    raise exception 'Anonymous storefront read permission was unexpectedly removed';
  end if;
  if not has_function_privilege('authenticated',
    'public.get_commerce_store_delivery_rates(text,text)', 'EXECUTE') then
    raise exception 'Authenticated storefront read permission was unexpectedly removed';
  end if;
  if has_function_privilege('anon',
    'public.save_commerce_store_delivery_rate(uuid,uuid,text,bigint,integer,integer,boolean)', 'EXECUTE') then
    raise exception 'Anonymous users must not execute the merchant delivery-rate write RPC';
  end if;
  if not has_function_privilege('authenticated',
    'public.save_commerce_store_delivery_rate(uuid,uuid,text,bigint,integer,integer,boolean)', 'EXECUTE') then
    raise exception 'Authenticated merchants must retain delivery-rate write permission';
  end if;
end;
$$;

set local role anon;

do $$
declare
  v_rates jsonb;
begin
  v_rates := public.get_commerce_store_delivery_rates(
    'nonexistent-commerce-workspace',
    'nonexistent-commerce-store'
  );
  if v_rates is distinct from '[]'::jsonb then
    raise exception 'Anonymous storefront rate lookup should safely return an empty array for an unknown store';
  end if;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',
  true
);

do $$
declare
  v_denied boolean := false;
begin
  begin
    perform public.save_commerce_store_delivery_rate(
      '00000000-0000-4000-8000-000000000010',
      '00000000-0000-4000-8000-000000000020',
      'LAGOS',
      10000,
      1,
      3,
      true
    );
  exception
    when insufficient_privilege then
      v_denied := true;
  end;

  if not v_denied then
    raise exception 'An authenticated user without a workspace role must not manage delivery rates';
  end if;
end;
$$;

rollback;
