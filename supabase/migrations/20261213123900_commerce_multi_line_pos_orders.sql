-- Atomic multi-line POS orders. All stock rows are locked and verified before any reservation.
-- Apply only to the dedicated Commerce database, never to the shared Proofport project.

create or replace function commerce_private.place_commerce_multi_line_order_internal(
  p_workspace_id uuid,
  p_items jsonb,
  p_location_id uuid,
  p_channel_id uuid,
  p_customer_id uuid,
  p_idempotency_key text,
  p_payment_provider text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_workspace_currency char(3);
  v_existing_order_id uuid;
  v_order_id uuid;
  v_order_number text;
  v_total numeric := 0;
  v_expected_count integer;
  v_processed_count integer := 0;
  v_available integer;
  v_item record;
  v_line record;
  v_lines jsonb := '[]'::jsonb;
  v_payment_status text;
  v_attempt_status text;
begin
  if v_user_id is null or not commerce_private.is_workspace_member(p_workspace_id) then
    raise exception 'Not permitted to create an order for this workspace' using errcode = '42501';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array'
    or jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'A cart must contain between 1 and 50 lines' using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_items) as requested(variant_id uuid, quantity integer)
    where requested.variant_id is null or requested.quantity is null
      or requested.quantity not between 1 and 10000
  ) then
    raise exception 'Each cart line needs a valid variant and quantity' using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_items) as requested(variant_id uuid, quantity integer)
    group by requested.variant_id
    having sum(requested.quantity) > 10000
  ) then
    raise exception 'Combined quantity for a product exceeds the limit' using errcode = '22023';
  end if;

  if p_location_id is null or p_channel_id is null
    or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128
    or p_payment_provider is null
    or p_payment_provider not in ('paystack','flutterwave','cash','bank_transfer') then
    raise exception 'Invalid order details' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_workspace_id::text || ':' || p_idempotency_key, 0)
  );

  select o.id into v_existing_order_id
  from public.commerce_orders o
  where o.workspace_id = p_workspace_id and o.idempotency_key = p_idempotency_key;

  if v_existing_order_id is not null then
    return v_existing_order_id;
  end if;

  select w.default_currency into v_workspace_currency
  from public.commerce_workspaces w where w.id = p_workspace_id;

  if not found then
    raise exception 'Workspace not found' using errcode = '23503';
  end if;

  if not exists (
    select 1 from public.commerce_sales_channels sc
    where sc.id = p_channel_id and sc.workspace_id = p_workspace_id and sc.status = 'active'
  ) then
    raise exception 'Active sales channel not found in this workspace' using errcode = '23503';
  end if;

  if not exists (
    select 1 from public.commerce_inventory_locations l
    where l.id = p_location_id and l.workspace_id = p_workspace_id
  ) then
    raise exception 'Inventory location not found in this workspace' using errcode = '23503';
  end if;

  if p_customer_id is not null and not exists (
    select 1 from public.commerce_customers c
    where c.id = p_customer_id and c.workspace_id = p_workspace_id
  ) then
    raise exception 'Customer not found in this workspace' using errcode = '23503';
  end if;

  select count(*) into v_expected_count
  from (
    select distinct requested.variant_id
    from jsonb_to_recordset(p_items) as requested(variant_id uuid, quantity integer)
  ) expected;

  -- Lock and validate every requested inventory row in a stable order first.
  for v_item in
    select
      pv.id as variant_id,
      sum(requested.quantity)::integer as quantity,
      pv.price_minor,
      pv.currency,
      pv.sku,
      pv.title as variant_title,
      p.title as product_title
    from jsonb_to_recordset(p_items) as requested(variant_id uuid, quantity integer)
    join public.commerce_product_variants pv
      on pv.id = requested.variant_id and pv.workspace_id = p_workspace_id
    join public.commerce_products p
      on p.id = pv.product_id and p.workspace_id = pv.workspace_id and p.status = 'active'
    group by pv.id, pv.price_minor, pv.currency, pv.sku, pv.title, p.title
    order by pv.id
  loop
    v_processed_count := v_processed_count + 1;

    if v_item.currency <> v_workspace_currency then
      raise exception 'All cart items must use the workspace currency' using errcode = '22023';
    end if;

    select il.quantity_on_hand - il.quantity_reserved into v_available
    from public.commerce_inventory_levels il
    where il.workspace_id = p_workspace_id
      and il.variant_id = v_item.variant_id
      and il.location_id = p_location_id
    for update;

    if not found or v_available < v_item.quantity then
      raise exception 'Insufficient stock for one or more cart items' using errcode = '23514';
    end if;

    v_total := v_total + (v_item.price_minor::numeric * v_item.quantity::numeric);
    if v_total > 9223372036854775807 then
      raise exception 'Order total exceeds the supported amount' using errcode = '22003';
    end if;

    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'variant_id', v_item.variant_id,
      'quantity', v_item.quantity,
      'title_snapshot', coalesce(v_item.product_title, '') || ' — ' || coalesce(v_item.variant_title, 'Default'),
      'sku_snapshot', v_item.sku,
      'unit_price_minor', v_item.price_minor
    ));
  end loop;

  if v_processed_count <> v_expected_count then
    raise exception 'One or more cart products are unavailable in this workspace' using errcode = '23503';
  end if;

  v_order_number := 'ORD-' || to_char(now(), 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  v_payment_status := case when p_payment_provider = 'cash' then 'paid' else 'pending' end;
  v_attempt_status := case when p_payment_provider = 'cash' then 'succeeded' else 'pending' end;

  insert into public.commerce_orders(
    workspace_id, customer_id, channel_id, order_number, idempotency_key,
    status, payment_status, currency, subtotal_minor, total_minor
  )
  values (
    p_workspace_id, p_customer_id, p_channel_id, v_order_number, p_idempotency_key,
    'pending', v_payment_status, v_workspace_currency, v_total::bigint, v_total::bigint
  )
  returning id into v_order_id;

  for v_line in
    select *
    from jsonb_to_recordset(v_lines) as line(
      variant_id uuid,
      quantity integer,
      title_snapshot text,
      sku_snapshot text,
      unit_price_minor bigint
    )
  loop
    update public.commerce_inventory_levels
    set quantity_reserved = quantity_reserved + v_line.quantity, updated_at = now()
    where workspace_id = p_workspace_id
      and variant_id = v_line.variant_id
      and location_id = p_location_id;

    insert into public.commerce_order_items(
      workspace_id, order_id, variant_id, location_id,
      title_snapshot, sku_snapshot, quantity, unit_price_minor
    )
    values (
      p_workspace_id, v_order_id, v_line.variant_id, p_location_id,
      v_line.title_snapshot, v_line.sku_snapshot, v_line.quantity, v_line.unit_price_minor
    );
  end loop;

  insert into public.commerce_payment_attempts(
    workspace_id, order_id, provider, amount_minor, currency, status, verified_at
  )
  values (
    p_workspace_id, v_order_id, p_payment_provider, v_total::bigint, v_workspace_currency,
    v_attempt_status, case when p_payment_provider = 'cash' then now() else null end
  );

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (
    p_workspace_id, v_user_id, 'order.created', 'order', v_order_id,
    jsonb_build_object('order_number', v_order_number, 'total_minor', v_total::bigint,
      'provider', p_payment_provider, 'line_count', v_processed_count)
  );

  return v_order_id;
end;
$$;

revoke all on function commerce_private.place_commerce_multi_line_order_internal(uuid,jsonb,uuid,uuid,uuid,text,text) from public, anon;
grant execute on function commerce_private.place_commerce_multi_line_order_internal(uuid,jsonb,uuid,uuid,uuid,text,text) to authenticated;

create or replace function public.place_commerce_multi_line_order(
  p_workspace_id uuid,
  p_items jsonb,
  p_location_id uuid,
  p_channel_id uuid,
  p_customer_id uuid,
  p_idempotency_key text,
  p_payment_provider text
)
returns uuid
language sql
set search_path = ''
as $$
  select commerce_private.place_commerce_multi_line_order_internal(
    p_workspace_id, p_items, p_location_id, p_channel_id, p_customer_id, p_idempotency_key, p_payment_provider
  );
$$;

revoke all on function public.place_commerce_multi_line_order(uuid,jsonb,uuid,uuid,uuid,text,text) from public, anon;
grant execute on function public.place_commerce_multi_line_order(uuid,jsonb,uuid,uuid,uuid,text,text) to authenticated;
