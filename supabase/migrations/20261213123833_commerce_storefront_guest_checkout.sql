-- Public storefront catalogue and server-only guest checkout.
-- Public clients get only curated JSON responses; no direct anonymous table writes.
-- Checkout RPCs are callable only by the server-side service role.

alter table public.commerce_orders
  add column if not exists store_id uuid,
  add column if not exists public_token text not null default replace(gen_random_uuid()::text, '-', '');

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'commerce_orders_store_workspace_fk'
      and conrelid = 'public.commerce_orders'::regclass
  ) then
    alter table public.commerce_orders
      add constraint commerce_orders_store_workspace_fk
      foreign key (store_id, workspace_id)
      references public.commerce_stores(id, workspace_id);
  end if;
end;
$$;

create unique index if not exists commerce_orders_public_token_uidx
  on public.commerce_orders(public_token);
create index if not exists commerce_orders_store_created_idx
  on public.commerce_orders(store_id, created_at desc)
  where store_id is not null;

create table if not exists commerce_private.guest_checkout_rate_limits (
  rate_key text primary key check (rate_key ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz not null default now(),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  updated_at timestamptz not null default now()
);
alter table commerce_private.guest_checkout_rate_limits enable row level security;
revoke all on commerce_private.guest_checkout_rate_limits from public, anon, authenticated, service_role;

create or replace function commerce_private.get_public_storefront(
  p_workspace_slug text,
  p_store_slug text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid;
  v_workspace_name text;
  v_currency char(3);
  v_store_id uuid;
  v_store_name text;
  v_result jsonb;
begin
  if p_workspace_slug is null or p_store_slug is null
    or char_length(p_workspace_slug) > 80
    or char_length(p_store_slug) > 80 then
    return null;
  end if;

  select w.id, w.name, w.default_currency, s.id, s.name
  into v_workspace_id, v_workspace_name, v_currency, v_store_id, v_store_name
  from public.commerce_workspaces w
  join public.commerce_stores s on s.workspace_id = w.id
  join public.commerce_sales_channels sc on sc.workspace_id = w.id
    and sc.kind = 'online_store' and sc.status = 'active'
  where w.slug = lower(p_workspace_slug)
    and s.slug = lower(p_store_slug)
    and s.status = 'active'
  limit 1;

  if not found then return null; end if;

  select jsonb_build_object(
    'workspace', jsonb_build_object(
      'slug', lower(p_workspace_slug),
      'name', v_workspace_name,
      'currency', v_currency
    ),
    'store', jsonb_build_object(
      'id', v_store_id,
      'name', v_store_name,
      'slug', lower(p_store_slug)
    ),
    'products', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'title', p.title,
          'description', p.description,
          'variants', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'id', pv.id,
                'title', pv.title,
                'price_minor', pv.price_minor,
                'currency', pv.currency,
                'in_stock', true
              )
              order by pv.created_at
            )
            from public.commerce_product_variants pv
            where pv.workspace_id = p.workspace_id
              and pv.product_id = p.id
              and pv.currency = v_currency
              and exists (
                select 1
                from public.commerce_inventory_levels il
                where il.workspace_id = pv.workspace_id
                  and il.variant_id = pv.id
                  and il.quantity_on_hand > il.quantity_reserved
              )
          ), '[]'::jsonb)
        )
        order by p.created_at desc
      )
      from public.commerce_products p
      where p.workspace_id = v_workspace_id
        and p.status = 'active'
        and exists (
          select 1
          from public.commerce_product_variants pv
          where pv.workspace_id = p.workspace_id
            and pv.product_id = p.id
            and pv.currency = v_currency
            and exists (
              select 1
              from public.commerce_inventory_levels il
              where il.workspace_id = pv.workspace_id
                and il.variant_id = pv.id
                and il.quantity_on_hand > il.quantity_reserved
            )
        )
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function commerce_private.get_public_storefront(text, text) from public, anon, authenticated;
grant usage on schema commerce_private to anon, authenticated;
grant execute on function commerce_private.get_public_storefront(text, text) to anon, authenticated;

create or replace function public.get_commerce_storefront(
  p_workspace_slug text,
  p_store_slug text
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select commerce_private.get_public_storefront(p_workspace_slug, p_store_slug);
$$;
revoke all on function public.get_commerce_storefront(text, text) from public, anon, authenticated;
grant execute on function public.get_commerce_storefront(text, text) to anon, authenticated;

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
    or p_payment_reference is null or p_payment_reference !~ '^commerce_[0-9a-f]{32}$'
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

revoke all on function commerce_private.create_guest_commerce_order(text,text,text,text,text,jsonb,text,text,text,text)
  from public, anon, authenticated, service_role;
grant usage on schema commerce_private to service_role;
grant execute on function commerce_private.create_guest_commerce_order(text,text,text,text,text,jsonb,text,text,text,text)
  to service_role;

create or replace function public.create_guest_commerce_order(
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
language sql
set search_path = ''
as $$
  select commerce_private.create_guest_commerce_order(
    p_workspace_slug, p_store_slug, p_customer_name, p_customer_email, p_customer_phone,
    p_items, p_idempotency_key, p_rate_limit_key, p_payment_provider, p_payment_reference
  );
$$;
revoke all on function public.create_guest_commerce_order(text,text,text,text,text,jsonb,text,text,text,text)
  from public, anon, authenticated;
grant execute on function public.create_guest_commerce_order(text,text,text,text,text,jsonb,text,text,text,text)
  to service_role;

create or replace function commerce_private.get_guest_commerce_order_status(p_public_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'order_number', o.order_number,
    'status', o.status,
    'payment_status', o.payment_status,
    'total_minor', o.total_minor,
    'currency', o.currency,
    'created_at', o.created_at
  )
  from public.commerce_orders o
  where o.public_token = p_public_token
  limit 1;
$$;
revoke all on function commerce_private.get_guest_commerce_order_status(text) from public, anon, authenticated;
grant execute on function commerce_private.get_guest_commerce_order_status(text) to anon, authenticated;

create or replace function public.get_guest_commerce_order_status(p_public_token text)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select commerce_private.get_guest_commerce_order_status(p_public_token);
$$;
revoke all on function public.get_guest_commerce_order_status(text) from public, anon, authenticated;
grant execute on function public.get_guest_commerce_order_status(text) to anon, authenticated;

create or replace function commerce_private.fail_guest_payment_initialization(
  p_payment_attempt_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid;
  v_order_id uuid;
begin
  update public.commerce_payment_attempts
  set status = 'failed'
  where id = p_payment_attempt_id
    and provider in ('paystack','flutterwave')
    and status = 'pending'
    and provider_reference is not null
  returning workspace_id, order_id into v_workspace_id, v_order_id;

  if v_order_id is null then return false; end if;

  update public.commerce_orders
  set payment_status = 'failed', updated_at = now()
  where id = v_order_id and workspace_id = v_workspace_id and payment_status <> 'paid';

  insert into public.commerce_audit_logs(workspace_id, action, entity_type, entity_id, metadata)
  values (
    v_workspace_id, 'guest_payment.initialization_failed', 'payment_attempt', p_payment_attempt_id,
    jsonb_build_object('order_id', v_order_id)
  );

  return true;
end;
$$;
revoke all on function commerce_private.fail_guest_payment_initialization(uuid) from public, anon, authenticated, service_role;
grant execute on function commerce_private.fail_guest_payment_initialization(uuid) to service_role;

create or replace function public.fail_guest_commerce_payment_initialization(p_payment_attempt_id uuid)
returns boolean
language sql
set search_path = ''
as $$
  select commerce_private.fail_guest_payment_initialization(p_payment_attempt_id);
$$;
revoke all on function public.fail_guest_commerce_payment_initialization(uuid) from public, anon, authenticated;
grant execute on function public.fail_guest_commerce_payment_initialization(uuid) to service_role;
