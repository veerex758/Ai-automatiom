-- Keep the exposed delivery-rate RPC wrappers invoker-scoped.
-- The private implementations retain SECURITY DEFINER with explicit role checks;
-- this prevents exposed public SECURITY DEFINER RPC warnings without widening access.

create or replace function public.get_commerce_store_delivery_rates(
  p_workspace_slug text,
  p_store_slug text
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select commerce_private.get_store_delivery_rates_internal(
    p_workspace_slug,
    p_store_slug
  );
$$;

create or replace function public.save_commerce_store_delivery_rate(
  p_workspace_id uuid,
  p_store_id uuid,
  p_state text,
  p_delivery_fee_minor bigint,
  p_estimated_days_min integer default 1,
  p_estimated_days_max integer default 3,
  p_is_active boolean default true
)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select commerce_private.save_store_delivery_rate_internal(
    p_workspace_id,
    p_store_id,
    p_state,
    p_delivery_fee_minor,
    p_estimated_days_min,
    p_estimated_days_max,
    p_is_active
  );
$$;

-- CREATE OR REPLACE preserves the existing execute ACLs. Assert the intended ACLs
-- explicitly so future edits cannot accidentally expose the management RPC.
revoke all on function public.get_commerce_store_delivery_rates(text, text) from public;
grant execute on function public.get_commerce_store_delivery_rates(text, text)
  to anon, authenticated, service_role;

revoke all on function public.save_commerce_store_delivery_rate(
  uuid, uuid, text, bigint, integer, integer, boolean
) from public, anon;
grant execute on function public.save_commerce_store_delivery_rate(
  uuid, uuid, text, bigint, integer, integer, boolean
) to authenticated, service_role;
