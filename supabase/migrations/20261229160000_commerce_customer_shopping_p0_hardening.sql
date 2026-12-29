begin;

-- Keep the delivery quote and order price bound to the exact catalogue prices
-- shown to the customer. Variant/product row locks remain held while the
-- existing atomic order routine reserves stock and snapshots order lines.
create or replace function public.create_guest_commerce_order_with_shipping_quote(
  p_workspace_slug text,
  p_store_slug text,
  p_customer_name text,
  p_customer_email text,
  p_customer_phone text,
  p_items jsonb,
  p_idempotency_key text,
  p_rate_limit_key text,
  p_payment_provider text,
  p_payment_reference text,
  p_shipping_quote_id uuid,
  p_cart_fingerprint text,
  p_destination_fingerprint text,
  p_selected_courier_id text,
  p_selected_service_code text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_workspace_id uuid;
  v_existing_order boolean := false;
  v_item jsonb;
  v_expected_price numeric;
  v_current_price bigint;
begin
  select w.id
  into v_workspace_id
  from public.commerce_workspaces w
  join public.commerce_stores s on s.workspace_id = w.id
  where w.slug = lower(p_workspace_slug)
    and s.slug = lower(p_store_slug)
    and s.status = 'active'
  limit 1;

  -- An idempotent retry must return the original order even if the product's
  -- catalogue price has changed since that order was first created.
  if v_workspace_id is not null and p_idempotency_key is not null then
    select exists (
      select 1
      from public.commerce_orders o
      where o.workspace_id = v_workspace_id
        and o.idempotency_key = p_idempotency_key
    ) into v_existing_order;
  end if;

  if v_workspace_id is not null and not v_existing_order then
    if p_items is null or jsonb_typeof(p_items) <> 'array'
      or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 20 then
      return jsonb_build_object('error', 'price_changed');
    end if;

    -- Lock product and variant rows in a stable order. Product publication and
    -- variant price updates then wait until the order transaction commits.
    perform pv.id
    from public.commerce_product_variants pv
    join public.commerce_products p
      on p.id = pv.product_id and p.workspace_id = pv.workspace_id
    join jsonb_array_elements(p_items) requested(value)
      on pv.id::text = requested.value->>'variant_id'
    where pv.workspace_id = v_workspace_id
    order by pv.id, p.id
    for share of pv, p;

    for v_item in
      select requested.value
      from jsonb_array_elements(p_items) requested(value)
    loop
      if jsonb_typeof(v_item) <> 'object'
        or coalesce(v_item->>'variant_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        or coalesce(v_item->>'expected_price_minor', '') !~ '^[0-9]{1,16}$' then
        return jsonb_build_object('error', 'price_changed');
      end if;

      v_expected_price := (v_item->>'expected_price_minor')::numeric;
      if v_expected_price < 0 or v_expected_price > 9007199254740991 then
        return jsonb_build_object('error', 'price_changed');
      end if;

      select pv.price_minor
      into v_current_price
      from public.commerce_product_variants pv
      join public.commerce_products p
        on p.id = pv.product_id and p.workspace_id = pv.workspace_id
      where pv.id = (v_item->>'variant_id')::uuid
        and pv.workspace_id = v_workspace_id
        and p.status = 'active';

      if not found or v_current_price::numeric <> v_expected_price then
        return jsonb_build_object('error', 'price_changed');
      end if;
    end loop;
  end if;

  return commerce_private.create_guest_commerce_order_with_shipping_quote_internal(
    p_workspace_slug,
    p_store_slug,
    p_customer_name,
    p_customer_email,
    p_customer_phone,
    p_items,
    p_idempotency_key,
    p_rate_limit_key,
    p_payment_provider,
    p_payment_reference,
    p_shipping_quote_id,
    p_cart_fingerprint,
    p_destination_fingerprint,
    p_selected_courier_id,
    p_selected_service_code
  );
end;
$fn$;

revoke all on function public.create_guest_commerce_order_with_shipping_quote(
  text,text,text,text,text,jsonb,text,text,text,text,uuid,text,text,text,text
) from public, anon, authenticated;
grant execute on function public.create_guest_commerce_order_with_shipping_quote(
  text,text,text,text,text,jsonb,text,text,text,text,uuid,text,text,text,text
) to service_role;

commit;
