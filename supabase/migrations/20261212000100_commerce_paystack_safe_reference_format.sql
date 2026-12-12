-- Forward-only compatibility fix for Paystack-safe provider references.
-- New references use the hyphen form accepted by Paystack. The underscore form
-- remains accepted for any legacy attempts already persisted before this release.
-- Do not rewrite the earlier migration history.

create or replace function commerce_private.create_guest_commerce_order(
  p_workspace_slug text,
  p_store_slug text,
  p_customer_name text,
  p_customer_email text,
  p_customer_phone text,
  p_items jsonb,
  p_idempotency_key text,
  p_rate_limit_key text,
  p_payment_provider text,
  p_payment_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid;
  v_currency char(3);
  v_store_id uuid;
  v_channel_id uuid;
  v_customer_id uuid;
  v_existing_order_id uuid;
  v_existing_store_id uuid;
  v_order_id uuid;
  v_order_number text;
  v_public_token text;
  v_payment_attempt_id uuid;
  v_rate_window timestamptz;
  v_rate_attempts integer;
  v_location_id uuid;
  v_location_candidate uuid;
  v_location_ok boolean;
  v_item record;
  v_variant record;
  v_quantity integer;
  v_total bigint := 0;
  v_line_count integer;
begin
  if p_workspace_slug is null or p_store_slug is null
    or p_customer_name is null or char_length(btrim(p_customer_name)) not between 2 and 120
    or p_customer_email is null or char_length(btrim(p_customer_email)) not between 5 and 254
    or position('@' in btrim(p_customer_email)) < 2
    or p_customer_phone is null or char_length(btrim(p_customer_phone)) not between 7 and 40
    or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128
    or p_rate_limit_key is null or p_rate_limit_key !~ '^[0-9a-f]{64}$'
    or p_payment_provider is null or p_payment_provider not in ('paystack','flutterwave')
    or p_payment_reference is null or p_payment_reference !~ '^commerce[-_][0-9a-f]{32}$'
    or p_items is null or jsonb_typeof(p_items) <> 'array'
    or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 20 then
    raise exception 'Invalid checkout data' using errcode = '22023';
  end if;

  for v_item in
    select value as item from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_item.item) <> 'object'
      or coalesce(v_item.item->>'variant_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(v_item.item->>'quantity', '') !~ '^[0-9]{1,3}$' then
      raise exception 'Invalid cart item' using errcode = '22023';
    end if;
    v_quantity := (v_item.item->>'quantity')::integer;
    if v_quantity < 1 or v_quantity > 100 then
      raise exception 'Each item quantity must be between 1 and 100' using errcode = '22023';
    end if;
  end loop;

  select count(*), count(distinct value->>'variant_id')
  into v_line_count, v_quantity
  from jsonb_array_elements(p_items);
  if v_line_count <> v_quantity then
    raise exception 'Duplicate variants must be combined into one cart line' using errcode = '22023';
  end if;

  select w.id, w.default_currency, s.id
  into v_workspace_id, v_currency, v_store_id
  from public.commerce_workspaces w
  join public.commerce_stores s on s.workspace_id = w.id
  where w.slug = lower(p_workspace_slug)
    and s.slug = lower(p_store_slug)
    and s.status = 'active'
  limit 1;

  if not found or v_workspace_id is null then
    raise exception 'Store is not available' using errcode = 'P0002';
  end if;

  if v_currency <> 'NGN' then
    raise exception 'Online guest checkout currently supports NGN stores only' using errcode = '22023';
  end if;

  select sc.id into v_channel_id
  from public.commerce_sales_channels sc
  where sc.workspace_id = v_workspace_id
    and sc.kind = 'online_store'
    and sc.status = 'active'
  limit 1;
  if not found then
    raise exception 'Online checkout is not enabled for this store' using errcode = 'P0002';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_workspace_id::text || ':guest:' || p_idempotency_key, 0)
  );

  select o.id, o.store_id, o.order_number, o.public_token
  into v_existing_order_id, v_existing_store_id, v_order_number, v_public_token
  from public.commerce_orders o
  where o.workspace_id = v_workspace_id
    and o.idempotency_key = p_idempotency_key;

  if v_existing_order_id is not null then
    if v_existing_store_id is distinct from v_store_id then
      raise exception 'Idempotency key is already in use' using errcode = '23505';
    end if;

    select pa.id into v_payment_attempt_id
    from public.commerce_payment_attempts pa
    where pa.workspace_id = v_workspace_id
      and pa.order_id = v_existing_order_id
      and pa.provider = p_payment_provider
    order by pa.created_at desc
    limit 1;

    return jsonb_build_object(
      'existing', true,
      'order_id', v_existing_order_id,
      'order_number', v_order_number,
      'public_token', v_public_token,
      'payment_attempt_id', v_payment_attempt_id
    );
  end if;

  delete from commerce_private.guest_checkout_rate_limits
  where updated_at < now() - interval '2 days';

  insert into commerce_private.guest_checkout_rate_limits(rate_key, window_started_at, attempt_count, updated_at)
  values (p_rate_limit_key, now(), 1, now())
  on conflict (rate_key) do update
  set attempt_count = case
        when commerce_private.guest_checkout_rate_limits.window_started_at < now() - interval '15 minutes'
          then 1
        else commerce_private.guest_checkout_rate_limits.attempt_count + 1
      end,
      window_started_at = case
        when commerce_private.guest_checkout_rate_limits.window_started_at < now() - interval '15 minutes'
          then now()
        else commerce_private.guest_checkout_rate_limits.window_started_at
      end,
      updated_at = now()
  returning window_started_at, attempt_count
  into v_rate_window, v_rate_attempts;

  if v_rate_attempts > 10 then
    return jsonb_build_object('error', 'rate_limited');
  end if;

  -- A single inventory location must satisfy the complete basket so each order
  -- has one fulfilment location and reservation is atomic.
  for v_location_candidate in
    select iloc.id
    from public.commerce_inventory_locations iloc
    where iloc.workspace_id = v_workspace_id
    order by iloc.created_at, iloc.id
  loop
    v_location_ok := true;

    for v_item in select value as item from jsonb_array_elements(p_items)
    loop
      v_quantity := (v_item.item->>'quantity')::integer;

      if not exists (
        select 1
        from public.commerce_product_variants pv
        join public.commerce_products p
          on p.id = pv.product_id and p.workspace_id = pv.workspace_id
        join public.commerce_inventory_levels il
          on il.variant_id = pv.id
          and il.workspace_id = pv.workspace_id
          and il.location_id = v_location_candidate
        where pv.id = (v_item.item->>'variant_id')::uuid
          and pv.workspace_id = v_workspace_id
          and p.status = 'active'
          and pv.currency = v_currency
          and (il.quantity_on_hand - il.quantity_reserved) >= v_quantity
      ) then
        v_location_ok := false;
        exit;
      end if;
    end loop;

    if v_location_ok then
      v_location_id := v_location_candidate;
      exit;
    end if;
  end loop;

  if v_location_id is null then
    raise exception 'One or more items are unavailable or out of stock' using errcode = '23514';
  end if;

  -- Lock stock rows in deterministic order to avoid deadlocks across multi-line baskets.
  perform il.id
  from public.commerce_inventory_levels il
  join jsonb_array_elements(p_items) requested(value)
    on il.variant_id = (requested.value->>'variant_id')::uuid
  where il.workspace_id = v_workspace_id
    and il.location_id = v_location_id
  order by il.variant_id
  for update of il;

  for v_item in select value as item from jsonb_array_elements(p_items)
  loop
    v_quantity := (v_item.item->>'quantity')::integer;

    select
      pv.id,
      pv.price_minor,
      pv.currency,
      pv.sku,
      pv.title as variant_title,
      p.title as product_title,
      il.quantity_on_hand,
      il.quantity_reserved
    into v_variant
    from public.commerce_product_variants pv
    join public.commerce_products p
      on p.id = pv.product_id and p.workspace_id = pv.workspace_id
    join public.commerce_inventory_levels il
      on il.variant_id = pv.id
      and il.workspace_id = pv.workspace_id
      and il.location_id = v_location_id
    where pv.id = (v_item.item->>'variant_id')::uuid
      and pv.workspace_id = v_workspace_id
      and p.status = 'active'
      and pv.currency = v_currency
    for update of il;

    if not found or (v_variant.quantity_on_hand - v_variant.quantity_reserved) < v_quantity then
      raise exception 'Stock changed while checkout was being created' using errcode = '23514';
    end if;

    v_total := v_total + (v_variant.price_minor * v_quantity::bigint);
  end loop;

  select c.id into v_customer_id
  from public.commerce_customers c
  where c.workspace_id = v_workspace_id
    and lower(c.email) = lower(btrim(p_customer_email))
  order by c.created_at
  limit 1
  for update;

  if v_customer_id is null then
    insert into public.commerce_customers(workspace_id, full_name, email, phone)
    values (v_workspace_id, btrim(p_customer_name), lower(btrim(p_customer_email)), btrim(p_customer_phone))
    returning id into v_customer_id;
  else
    update public.commerce_customers
    set full_name = btrim(p_customer_name),
        phone = btrim(p_customer_phone),
        updated_at = now()
    where id = v_customer_id and workspace_id = v_workspace_id;
  end if;

  v_order_number := 'ORD-' || to_char(now(), 'YYYYMMDD') || '-' ||
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.commerce_orders(
    workspace_id, store_id, customer_id, channel_id, order_number, idempotency_key,
    status, payment_status, currency, subtotal_minor, total_minor
  )
  values (
    v_workspace_id, v_store_id, v_customer_id, v_channel_id, v_order_number, p_idempotency_key,
    'pending', 'pending', v_currency, v_total, v_total
  )
  returning id, public_token into v_order_id, v_public_token;

  for v_item in select value as item from jsonb_array_elements(p_items)
  loop
    v_quantity := (v_item.item->>'quantity')::integer;

    select
      pv.id,
      pv.price_minor,
      pv.currency,
      pv.sku,
      pv.title as variant_title,
      p.title as product_title
    into v_variant
    from public.commerce_product_variants pv
    join public.commerce_products p
      on p.id = pv.product_id and p.workspace_id = pv.workspace_id
    where pv.id = (v_item.item->>'variant_id')::uuid
      and pv.workspace_id = v_workspace_id
      and p.status = 'active'
      and pv.currency = v_currency;

    update public.commerce_inventory_levels
    set quantity_reserved = quantity_reserved + v_quantity,
        updated_at = now()
    where workspace_id = v_workspace_id
      and variant_id = v_variant.id
      and location_id = v_location_id
      and quantity_on_hand - quantity_reserved >= v_quantity;

    if not found then
      raise exception 'Stock changed while checkout was being created' using errcode = '23514';
    end if;

    insert into public.commerce_order_items(
      workspace_id, order_id, variant_id, location_id,
      title_snapshot, sku_snapshot, quantity, unit_price_minor
    )
    values (
      v_workspace_id, v_order_id, v_variant.id, v_location_id,
      coalesce(v_variant.product_title, '') || ' — ' || coalesce(v_variant.variant_title, 'Default'),
      v_variant.sku, v_quantity, v_variant.price_minor
    );
  end loop;

  insert into public.commerce_payment_attempts(
    workspace_id, order_id, provider, provider_reference, amount_minor, currency, status
  )
  values (
    v_workspace_id, v_order_id, p_payment_provider, p_payment_reference, v_total, v_currency, 'pending'
  )
  returning id into v_payment_attempt_id;

  insert into public.commerce_audit_logs(
    workspace_id, action, entity_type, entity_id, metadata
  )
  values (
    v_workspace_id, 'guest_order.created', 'order', v_order_id,
    jsonb_build_object(
      'store_id', v_store_id,
      'order_number', v_order_number,
      'total_minor', v_total,
      'provider', p_payment_provider
    )
  );

  return jsonb_build_object(
    'existing', false,
    'order_id', v_order_id,
    'order_number', v_order_number,
    'public_token', v_public_token,
    'payment_attempt_id', v_payment_attempt_id,
    'provider_reference', p_payment_reference,
    'amount_minor', v_total,
    'currency', v_currency
  );
end;
$$;

create or replace function commerce_private.create_guest_commerce_payment_retry(
  p_public_token text,
  p_provider text,
  p_rate_limit_key text,
  p_payment_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_id uuid;
  v_workspace_id uuid;
  v_order_status text;
  v_payment_status text;
  v_order_number text;
  v_total_minor bigint;
  v_currency char(3);
  v_customer_email text;
  v_customer_name text;
  v_customer_phone text;
  v_existing_attempt_id uuid;
  v_attempt_id uuid;
  v_rate_window timestamptz;
  v_rate_attempts integer;
begin
  if p_public_token is null or p_public_token !~ '^[0-9a-f]{32}$'
    or p_provider is null or p_provider not in ('paystack','flutterwave')
    or p_rate_limit_key is null or p_rate_limit_key !~ '^[0-9a-f]{64}$'
    or p_payment_reference is null or p_payment_reference !~ '^commerce[-_][0-9a-f]{32}$' then
    raise exception 'Invalid payment retry request' using errcode = '22023';
  end if;

  select
    o.id, o.workspace_id, o.status, o.payment_status, o.order_number,
    o.total_minor, o.currency, c.email, c.full_name, c.phone
  into
    v_order_id, v_workspace_id, v_order_status, v_payment_status, v_order_number,
    v_total_minor, v_currency, v_customer_email, v_customer_name, v_customer_phone
  from public.commerce_orders o
  join public.commerce_customers c
    on c.id = o.customer_id and c.workspace_id = o.workspace_id
  where o.public_token = p_public_token
  for update of o;

  if not found then
    return jsonb_build_object('error','not_found');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_order_id::text || ':guest-payment-retry', 0)
  );

  select pa.id into v_existing_attempt_id
  from public.commerce_payment_attempts pa
  where pa.workspace_id = v_workspace_id
    and pa.order_id = v_order_id
    and pa.status = 'pending'
  order by pa.created_at desc
  limit 1
  for update;

  if v_existing_attempt_id is not null then
    return jsonb_build_object(
      'existing', true,
      'order_id', v_order_id,
      'order_number', v_order_number,
      'public_token', p_public_token,
      'payment_attempt_id', v_existing_attempt_id
    );
  end if;

  if v_order_status <> 'pending' or v_payment_status <> 'failed' then
    return jsonb_build_object('error','not_retryable');
  end if;

  if exists (
    select 1
    from public.commerce_order_items oi
    left join public.commerce_inventory_levels il
      on il.workspace_id = oi.workspace_id
      and il.variant_id = oi.variant_id
      and il.location_id = oi.location_id
    where oi.workspace_id = v_workspace_id
      and oi.order_id = v_order_id
      and (il.id is null or il.quantity_reserved < oi.quantity)
  ) then
    return jsonb_build_object('error','stock_reservation_missing');
  end if;

  delete from commerce_private.guest_checkout_rate_limits
  where updated_at < now() - interval '2 days';

  insert into commerce_private.guest_checkout_rate_limits(rate_key, window_started_at, attempt_count, updated_at)
  values (p_rate_limit_key, now(), 1, now())
  on conflict (rate_key) do update
  set attempt_count = case
        when commerce_private.guest_checkout_rate_limits.window_started_at < now() - interval '15 minutes'
          then 1
        else commerce_private.guest_checkout_rate_limits.attempt_count + 1
      end,
      window_started_at = case
        when commerce_private.guest_checkout_rate_limits.window_started_at < now() - interval '15 minutes'
          then now()
        else commerce_private.guest_checkout_rate_limits.window_started_at
      end,
      updated_at = now()
  returning window_started_at, attempt_count
  into v_rate_window, v_rate_attempts;

  if v_rate_attempts > 10 then
    return jsonb_build_object('error','rate_limited');
  end if;

  insert into public.commerce_payment_attempts(
    workspace_id, order_id, provider, provider_reference, amount_minor, currency, status
  )
  values (
    v_workspace_id, v_order_id, p_provider, p_payment_reference, v_total_minor, v_currency, 'pending'
  )
  returning id into v_attempt_id;

  update public.commerce_orders
  set payment_status = 'pending',
      updated_at = now()
  where id = v_order_id and workspace_id = v_workspace_id;

  insert into public.commerce_audit_logs(
    workspace_id, action, entity_type, entity_id, metadata
  )
  values (
    v_workspace_id,
    'guest_payment.retry_created',
    'payment_attempt',
    v_attempt_id,
    jsonb_build_object('provider',p_provider,'order_number',v_order_number)
  );

  return jsonb_build_object(
    'existing', false,
    'order_id', v_order_id,
    'order_number', v_order_number,
    'public_token', p_public_token,
    'payment_attempt_id', v_attempt_id,
    'provider_reference', p_payment_reference,
    'amount_minor', v_total_minor,
    'currency', v_currency,
    'customer_email', v_customer_email,
    'customer_name', v_customer_name,
    'customer_phone', v_customer_phone
  );
end;
$$;
