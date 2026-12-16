-- Commerce multi-tenant foundation. Apply only to Victor's dedicated commerce project.
-- This Victor Supabase project already hosts Proofport tables. Commerce uses its own prefixed tables and private helper schema.
-- All privileged helpers live in the unexposed commerce_private schema; public RPCs are invoker wrappers.

create extension if not exists pgcrypto;
create schema if not exists commerce_private;
revoke all on schema commerce_private from public, anon;
grant usage on schema commerce_private to authenticated;

create table public.commerce_workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  default_currency char(3) not null default 'NGN' check (default_currency ~ '^[A-Z]{3}$'),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.commerce_workspace_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner', 'admin', 'manager', 'staff')),
  created_at timestamptz not null default now(),
  unique (workspace_id, user_id)
);

create table public.commerce_stores (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  status text not null default 'draft' check (status in ('draft', 'active', 'paused')),
  created_at timestamptz not null default now(),
  unique (workspace_id, slug),
  unique (id, workspace_id)
);

create table public.commerce_sales_channels (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  kind text not null check (kind in ('online_store', 'social', 'whatsapp', 'pos', 'marketplace')),
  display_name text not null,
  status text not null default 'active' check (status in ('draft', 'active', 'disconnected')),
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (workspace_id, kind),
  unique (id, workspace_id)
);

create table public.commerce_products (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  description text,
  status text not null default 'draft' check (status in ('draft', 'active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, workspace_id)
);

create table public.commerce_product_variants (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  product_id uuid not null,
  sku text,
  title text not null default 'Default',
  price_minor bigint not null default 0 check (price_minor >= 0),
  currency char(3) not null default 'NGN' check (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  foreign key (product_id, workspace_id) references public.commerce_products(id, workspace_id) on delete cascade,
  unique (id, workspace_id),
  unique (workspace_id, sku)
);

create table public.commerce_inventory_locations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  unique (id, workspace_id)
);

create table public.commerce_inventory_levels (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  variant_id uuid not null,
  location_id uuid not null,
  quantity_on_hand integer not null default 0 check (quantity_on_hand >= 0),
  quantity_reserved integer not null default 0 check (quantity_reserved >= 0 and quantity_reserved <= quantity_on_hand),
  updated_at timestamptz not null default now(),
  foreign key (variant_id, workspace_id) references public.commerce_product_variants(id, workspace_id) on delete cascade,
  foreign key (location_id, workspace_id) references public.commerce_inventory_locations(id, workspace_id) on delete cascade,
  unique (variant_id, location_id)
);

create table public.commerce_inventory_adjustments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  variant_id uuid not null,
  location_id uuid not null,
  delta integer not null check (delta <> 0),
  reason text not null check (char_length(btrim(reason)) between 1 and 240),
  actor_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (variant_id, workspace_id) references public.commerce_product_variants(id, workspace_id) on delete cascade,
  foreign key (location_id, workspace_id) references public.commerce_inventory_locations(id, workspace_id) on delete cascade
);

create table public.commerce_customers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  full_name text,
  email text,
  phone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, workspace_id),
  check (full_name is not null or email is not null or phone is not null)
);

create table public.commerce_orders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  customer_id uuid,
  channel_id uuid,
  order_number text not null,
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 128),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'processing', 'fulfilled', 'cancelled')),
  payment_status text not null default 'pending' check (payment_status in ('pending', 'paid', 'failed', 'refunded')),
  currency char(3) not null default 'NGN' check (currency ~ '^[A-Z]{3}$'),
  subtotal_minor bigint not null default 0 check (subtotal_minor >= 0),
  total_minor bigint not null default 0 check (total_minor >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (customer_id, workspace_id) references public.commerce_customers(id, workspace_id),
  foreign key (channel_id, workspace_id) references public.commerce_sales_channels(id, workspace_id),
  unique (workspace_id, order_number),
  unique (workspace_id, idempotency_key),
  unique (id, workspace_id)
);

create table public.commerce_order_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  order_id uuid not null,
  variant_id uuid not null,
  location_id uuid not null,
  title_snapshot text not null,
  sku_snapshot text,
  quantity integer not null check (quantity > 0),
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  created_at timestamptz not null default now(),
  foreign key (order_id, workspace_id) references public.commerce_orders(id, workspace_id) on delete cascade,
  foreign key (variant_id, workspace_id) references public.commerce_product_variants(id, workspace_id),
  foreign key (location_id, workspace_id) references public.commerce_inventory_locations(id, workspace_id),
  unique (id, workspace_id)
);

create table public.commerce_payment_attempts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  order_id uuid not null,
  provider text not null check (provider in ('paystack', 'flutterwave', 'cash', 'bank_transfer', 'other')),
  provider_reference text,
  amount_minor bigint not null check (amount_minor >= 0),
  currency char(3) not null default 'NGN' check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'pending' check (status in ('pending', 'succeeded', 'failed', 'reversed')),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (order_id, workspace_id) references public.commerce_orders(id, workspace_id) on delete cascade
);

create unique index payment_attempts_provider_reference_uidx
  on public.commerce_payment_attempts(provider, provider_reference)
  where provider_reference is not null;

create table public.commerce_payment_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('paystack', 'flutterwave')),
  event_id text not null,
  payload_sha256 text not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  processing_result text,
  unique (provider, event_id)
);

create table public.commerce_audit_logs (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index commerce_workspace_members_user_idx on public.commerce_workspace_members(user_id);
create index commerce_stores_workspace_idx on public.commerce_stores(workspace_id);
create index commerce_products_workspace_status_idx on public.commerce_products(workspace_id, status);
create index commerce_variants_workspace_product_idx on public.commerce_product_variants(workspace_id, product_id);
create index commerce_inventory_workspace_location_idx on public.commerce_inventory_levels(workspace_id, location_id);
create index commerce_customers_workspace_created_idx on public.commerce_customers(workspace_id, created_at desc);
create index commerce_orders_workspace_created_idx on public.commerce_orders(workspace_id, created_at desc);
create index commerce_orders_workspace_status_idx on public.commerce_orders(workspace_id, status);
create index commerce_order_items_order_idx on public.commerce_order_items(workspace_id, order_id);
create index commerce_payments_workspace_order_idx on public.commerce_payment_attempts(workspace_id, order_id);
create index commerce_audit_logs_workspace_created_idx on public.commerce_audit_logs(workspace_id, created_at desc);

-- Authorization lookups are isolated from the exposed public schema.
create or replace function commerce_private.is_workspace_member(target_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.commerce_workspace_members wm
    where wm.workspace_id = target_workspace_id
      and wm.user_id = (select auth.uid())
  );
$$;

create or replace function commerce_private.has_workspace_role(target_workspace_id uuid, allowed_roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.commerce_workspace_members wm
    where wm.workspace_id = target_workspace_id
      and wm.user_id = (select auth.uid())
      and wm.role = any (allowed_roles)
  );
$$;

revoke all on function commerce_private.is_workspace_member(uuid) from public, anon;
revoke all on function commerce_private.has_workspace_role(uuid, text[]) from public, anon;
grant execute on function commerce_private.is_workspace_member(uuid) to authenticated;
grant execute on function commerce_private.has_workspace_role(uuid, text[]) to authenticated;

create or replace function commerce_private.create_commerce_workspace_for_current_user(
  p_name text,
  p_slug text,
  p_currency text default 'NGN'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_workspace_id uuid;
  v_currency text := upper(coalesce(nullif(btrim(p_currency), ''), 'NGN'));
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_name is null or char_length(btrim(p_name)) not between 1 and 120 then
    raise exception 'Business name must be between 1 and 120 characters' using errcode = '22023';
  end if;
  if p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(p_slug) > 80 then
    raise exception 'Choose a valid lowercase workspace slug' using errcode = '22023';
  end if;
  if v_currency !~ '^[A-Z]{3}$' then
    raise exception 'Currency must be a 3-letter ISO code' using errcode = '22023';
  end if;

  insert into public.commerce_workspaces(name, slug, default_currency, created_by)
  values (btrim(p_name), p_slug, v_currency, v_user_id)
  returning id into v_workspace_id;

  insert into public.commerce_workspace_members(workspace_id, user_id, role)
  values (v_workspace_id, v_user_id, 'owner');

  insert into public.commerce_stores(workspace_id, name, slug, status)
  values (v_workspace_id, btrim(p_name), 'main', 'draft');

  insert into public.commerce_inventory_locations(workspace_id, name)
  values (v_workspace_id, 'Main location');

  insert into public.commerce_sales_channels(workspace_id, kind, display_name, status)
  values
    (v_workspace_id, 'online_store', 'Online store', 'draft'),
    (v_workspace_id, 'social', 'Social orders', 'active'),
    (v_workspace_id, 'whatsapp', 'WhatsApp orders', 'active'),
    (v_workspace_id, 'pos', 'Point of sale', 'active');

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, metadata)
  values (v_workspace_id, v_user_id, 'workspace.created', 'workspace', jsonb_build_object('slug', p_slug));

  return v_workspace_id;
end;
$$;

revoke all on function commerce_private.create_commerce_workspace_for_current_user(text, text, text) from public, anon;
grant execute on function commerce_private.create_commerce_workspace_for_current_user(text, text, text) to authenticated;

create or replace function public.create_commerce_workspace(
  p_name text,
  p_slug text,
  p_currency text default 'NGN'
)
returns uuid
language sql
set search_path = ''
as $$
  select commerce_private.create_commerce_workspace_for_current_user(p_name, p_slug, p_currency);
$$;

revoke all on function public.create_commerce_workspace(text, text, text) from public, anon;
grant execute on function public.create_commerce_workspace(text, text, text) to authenticated;

create or replace function commerce_private.adjust_commerce_inventory_internal(
  p_workspace_id uuid,
  p_variant_id uuid,
  p_location_id uuid,
  p_delta integer,
  p_reason text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_on_hand integer;
  v_reserved integer;
  v_new_on_hand integer;
begin
  if v_user_id is null or not commerce_private.has_workspace_role(p_workspace_id, array['owner', 'admin', 'manager']) then
    raise exception 'Not permitted to adjust inventory' using errcode = '42501';
  end if;
  if p_delta = 0 or p_reason is null or char_length(btrim(p_reason)) not between 1 and 240 then
    raise exception 'A non-zero adjustment and reason are required' using errcode = '22023';
  end if;

  insert into public.commerce_inventory_levels(workspace_id, variant_id, location_id)
  values (p_workspace_id, p_variant_id, p_location_id)
  on conflict (variant_id, location_id) do nothing;

  select il.quantity_on_hand, il.quantity_reserved
  into v_on_hand, v_reserved
  from public.commerce_inventory_levels il
  where il.workspace_id = p_workspace_id
    and il.variant_id = p_variant_id
    and il.location_id = p_location_id
  for update;

  if not found then
    raise exception 'Inventory item or location not found in this workspace' using errcode = '23503';
  end if;

  v_new_on_hand := v_on_hand + p_delta;
  if v_new_on_hand < v_reserved or v_new_on_hand < 0 then
    raise exception 'Adjustment would reduce stock below reserved quantity' using errcode = '23514';
  end if;

  update public.commerce_inventory_levels
  set quantity_on_hand = v_new_on_hand, updated_at = now()
  where workspace_id = p_workspace_id
    and variant_id = p_variant_id
    and location_id = p_location_id;

  insert into public.commerce_inventory_adjustments(workspace_id, variant_id, location_id, delta, reason, actor_user_id)
  values (p_workspace_id, p_variant_id, p_location_id, p_delta, btrim(p_reason), v_user_id);

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, metadata)
  values (p_workspace_id, v_user_id, 'inventory.adjusted', 'inventory_level',
          jsonb_build_object('variant_id', p_variant_id, 'location_id', p_location_id, 'delta', p_delta, 'reason', p_reason));

  return v_new_on_hand;
end;
$$;

revoke all on function commerce_private.adjust_commerce_inventory_internal(uuid, uuid, uuid, integer, text) from public, anon;
grant execute on function commerce_private.adjust_commerce_inventory_internal(uuid, uuid, uuid, integer, text) to authenticated;

create or replace function public.adjust_commerce_inventory(
  p_workspace_id uuid,
  p_variant_id uuid,
  p_location_id uuid,
  p_delta integer,
  p_reason text
)
returns integer
language sql
set search_path = ''
as $$
  select commerce_private.adjust_commerce_inventory_internal(p_workspace_id, p_variant_id, p_location_id, p_delta, p_reason);
$$;

revoke all on function public.adjust_commerce_inventory(uuid, uuid, uuid, integer, text) from public, anon;
grant execute on function public.adjust_commerce_inventory(uuid, uuid, uuid, integer, text) to authenticated;

create or replace function commerce_private.place_commerce_order_internal(
  p_workspace_id uuid,
  p_variant_id uuid,
  p_location_id uuid,
  p_channel_id uuid,
  p_customer_id uuid,
  p_quantity integer,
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
  v_existing_order_id uuid;
  v_order_id uuid;
  v_variant record;
  v_available integer;
  v_order_number text;
  v_total bigint;
  v_payment_status text;
  v_payment_attempt_status text;
begin
  if v_user_id is null or not commerce_private.is_workspace_member(p_workspace_id) then
    raise exception 'Not permitted to create an order for this workspace' using errcode = '42501';
  end if;
  if p_quantity is null or p_quantity < 1 or p_quantity > 10000 then
    raise exception 'Quantity must be between 1 and 10000' using errcode = '22023';
  end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then
    raise exception 'A valid idempotency key is required' using errcode = '22023';
  end if;
  if p_payment_provider not in ('paystack', 'flutterwave', 'cash', 'bank_transfer', 'other') then
    raise exception 'Unsupported payment provider' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_workspace_id::text || ':' || p_idempotency_key, 0)
  );

  select o.id into v_existing_order_id
  from public.commerce_orders o
  where o.workspace_id = p_workspace_id
    and o.idempotency_key = p_idempotency_key;

  if v_existing_order_id is not null then
    return v_existing_order_id;
  end if;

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
  where pv.id = p_variant_id
    and pv.workspace_id = p_workspace_id
    and p.status = 'active';

  if not found then
    raise exception 'Active product variant not found in this workspace' using errcode = '23503';
  end if;

  if not exists (
    select 1 from public.commerce_sales_channels sc
    where sc.id = p_channel_id
      and sc.workspace_id = p_workspace_id
      and sc.status = 'active'
  ) then
    raise exception 'Active sales channel not found in this workspace' using errcode = '23503';
  end if;

  if p_customer_id is not null and not exists (
    select 1 from public.commerce_customers c
    where c.id = p_customer_id and c.workspace_id = p_workspace_id
  ) then
    raise exception 'Customer not found in this workspace' using errcode = '23503';
  end if;

  select (il.quantity_on_hand - il.quantity_reserved)
  into v_available
  from public.commerce_inventory_levels il
  where il.workspace_id = p_workspace_id
    and il.variant_id = p_variant_id
    and il.location_id = p_location_id
  for update;

  if not found or v_available < p_quantity then
    raise exception 'Insufficient stock at the selected location' using errcode = '23514';
  end if;

  v_total := v_variant.price_minor * p_quantity::bigint;
  v_order_number := 'ORD-' || to_char(now(), 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  v_payment_status := case when p_payment_provider = 'cash' then 'paid' else 'pending' end;
  v_payment_attempt_status := case when p_payment_provider = 'cash' then 'succeeded' else 'pending' end;

  insert into public.commerce_orders(
    workspace_id, customer_id, channel_id, order_number, idempotency_key,
    status, payment_status, currency, subtotal_minor, total_minor
  )
  values (
    p_workspace_id, p_customer_id, p_channel_id, v_order_number, p_idempotency_key,
    'pending', v_payment_status, v_variant.currency, v_total, v_total
  )
  returning id into v_order_id;

  update public.commerce_inventory_levels
  set quantity_reserved = quantity_reserved + p_quantity, updated_at = now()
  where workspace_id = p_workspace_id
    and variant_id = p_variant_id
    and location_id = p_location_id;

  insert into public.commerce_order_items(
    workspace_id, order_id, variant_id, location_id, title_snapshot, sku_snapshot, quantity, unit_price_minor
  )
  values (
    p_workspace_id, v_order_id, p_variant_id, p_location_id,
    coalesce(v_variant.product_title, '') || ' — ' || coalesce(v_variant.variant_title, 'Default'),
    v_variant.sku, p_quantity, v_variant.price_minor
  );

  insert into public.commerce_payment_attempts(
    workspace_id, order_id, provider, amount_minor, currency, status, verified_at
  )
  values (
    p_workspace_id, v_order_id, p_payment_provider, v_total, v_variant.currency,
    v_payment_attempt_status, case when p_payment_provider = 'cash' then now() else null end
  );

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, v_user_id, 'order.created', 'order', v_order_id,
          jsonb_build_object('order_number', v_order_number, 'total_minor', v_total, 'provider', p_payment_provider));

  return v_order_id;
end;
$$;

revoke all on function commerce_private.place_commerce_order_internal(uuid, uuid, uuid, uuid, uuid, integer, text, text) from public, anon;
grant execute on function commerce_private.place_commerce_order_internal(uuid, uuid, uuid, uuid, uuid, integer, text, text) to authenticated;

create or replace function public.place_commerce_order(
  p_workspace_id uuid,
  p_variant_id uuid,
  p_location_id uuid,
  p_channel_id uuid,
  p_customer_id uuid,
  p_quantity integer,
  p_idempotency_key text,
  p_payment_provider text
)
returns uuid
language sql
set search_path = ''
as $$
  select commerce_private.place_commerce_order_internal(
    p_workspace_id, p_variant_id, p_location_id, p_channel_id,
    p_customer_id, p_quantity, p_idempotency_key, p_payment_provider
  );
$$;

revoke all on function public.place_commerce_order(uuid, uuid, uuid, uuid, uuid, integer, text, text) from public, anon;
grant execute on function public.place_commerce_order(uuid, uuid, uuid, uuid, uuid, integer, text, text) to authenticated;

create or replace function commerce_private.update_commerce_order_status_internal(
  p_workspace_id uuid,
  p_order_id uuid,
  p_new_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_current_status text;
  v_payment_status text;
  v_item record;
begin
  if v_user_id is null or not commerce_private.has_workspace_role(p_workspace_id, array['owner', 'admin', 'manager', 'staff']) then
    raise exception 'Not permitted to update this order' using errcode = '42501';
  end if;
  if p_new_status not in ('confirmed', 'processing', 'fulfilled', 'cancelled') then
    raise exception 'Invalid order status' using errcode = '22023';
  end if;

  select o.status, o.payment_status
  into v_current_status, v_payment_status
  from public.commerce_orders o
  where o.id = p_order_id and o.workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception 'Order not found' using errcode = '23503';
  end if;

  if not (
    (v_current_status = 'pending' and p_new_status in ('confirmed', 'cancelled'))
    or (v_current_status = 'confirmed' and p_new_status in ('processing', 'cancelled'))
    or (v_current_status = 'processing' and p_new_status in ('fulfilled', 'cancelled'))
  ) then
    raise exception 'Invalid order status transition' using errcode = '22023';
  end if;

  if p_new_status = 'cancelled' and v_payment_status in ('paid', 'refunded') then
    raise exception 'Paid orders must be refunded through the payment provider before cancellation' using errcode = '23514';
  end if;

  for v_item in
    select oi.variant_id, oi.location_id, oi.quantity
    from public.commerce_order_items oi
    where oi.workspace_id = p_workspace_id and oi.order_id = p_order_id
  loop
    if p_new_status = 'fulfilled' then
      update public.commerce_inventory_levels
      set quantity_on_hand = quantity_on_hand - v_item.quantity,
          quantity_reserved = quantity_reserved - v_item.quantity,
          updated_at = now()
      where workspace_id = p_workspace_id
        and variant_id = v_item.variant_id
        and location_id = v_item.location_id
        and quantity_reserved >= v_item.quantity
        and quantity_on_hand >= v_item.quantity;

      if not found then
        raise exception 'Reserved stock could not be fulfilled' using errcode = '23514';
      end if;
    elsif p_new_status = 'cancelled' then
      update public.commerce_inventory_levels
      set quantity_reserved = quantity_reserved - v_item.quantity, updated_at = now()
      where workspace_id = p_workspace_id
        and variant_id = v_item.variant_id
        and location_id = v_item.location_id
        and quantity_reserved >= v_item.quantity;

      if not found then
        raise exception 'Reserved stock could not be released' using errcode = '23514';
      end if;
    end if;
  end loop;

  update public.commerce_orders
  set status = p_new_status, updated_at = now()
  where id = p_order_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, v_user_id, 'order.status_changed', 'order', p_order_id,
          jsonb_build_object('from', v_current_status, 'to', p_new_status));
end;
$$;

revoke all on function commerce_private.update_commerce_order_status_internal(uuid, uuid, text) from public, anon;
grant execute on function commerce_private.update_commerce_order_status_internal(uuid, uuid, text) to authenticated;

create or replace function public.update_commerce_order_status(
  p_workspace_id uuid,
  p_order_id uuid,
  p_new_status text
)
returns void
language sql
set search_path = ''
as $$
  select commerce_private.update_commerce_order_status_internal(p_workspace_id, p_order_id, p_new_status);
$$;

revoke all on function public.update_commerce_order_status(uuid, uuid, text) from public, anon;
grant execute on function public.update_commerce_order_status(uuid, uuid, text) to authenticated;

-- RLS on every table exposed through the public schema.
alter table public.commerce_workspaces enable row level security;
alter table public.commerce_workspace_members enable row level security;
alter table public.commerce_stores enable row level security;
alter table public.commerce_sales_channels enable row level security;
alter table public.commerce_products enable row level security;
alter table public.commerce_product_variants enable row level security;
alter table public.commerce_inventory_locations enable row level security;
alter table public.commerce_inventory_levels enable row level security;
alter table public.commerce_inventory_adjustments enable row level security;
alter table public.commerce_customers enable row level security;
alter table public.commerce_orders enable row level security;
alter table public.commerce_order_items enable row level security;
alter table public.commerce_payment_attempts enable row level security;
alter table public.commerce_payment_webhook_events enable row level security;
alter table public.commerce_audit_logs enable row level security;

create policy "workspace members read their workspaces"
  on public.commerce_workspaces for select to authenticated
  using ((select commerce_private.is_workspace_member(id)));
create policy "workspace owners and admins update workspaces"
  on public.commerce_workspaces for update to authenticated
  using ((select commerce_private.has_workspace_role(id, array['owner', 'admin'])))
  with check ((select commerce_private.has_workspace_role(id, array['owner', 'admin'])));

create policy "members read workspace memberships"
  on public.commerce_workspace_members for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));

create policy "members read stores"
  on public.commerce_stores for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));
create policy "admins manage stores"
  on public.commerce_stores for all to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner', 'admin'])))
  with check ((select commerce_private.has_workspace_role(workspace_id, array['owner', 'admin'])));

create policy "members read sales channels"
  on public.commerce_sales_channels for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));
create policy "admins manage sales channels"
  on public.commerce_sales_channels for all to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner', 'admin'])))
  with check ((select commerce_private.has_workspace_role(workspace_id, array['owner', 'admin'])));

create policy "members read products"
  on public.commerce_products for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));
create policy "catalog managers manage products"
  on public.commerce_products for all to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner', 'admin', 'manager'])))
  with check ((select commerce_private.has_workspace_role(workspace_id, array['owner', 'admin', 'manager'])));

create policy "members read variants"
  on public.commerce_product_variants for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));
create policy "catalog managers manage variants"
  on public.commerce_product_variants for all to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner', 'admin', 'manager'])))
  with check ((select commerce_private.has_workspace_role(workspace_id, array['owner', 'admin', 'manager'])));

create policy "members read inventory locations"
  on public.commerce_inventory_locations for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));
create policy "managers manage inventory locations"
  on public.commerce_inventory_locations for all to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner', 'admin', 'manager'])))
  with check ((select commerce_private.has_workspace_role(workspace_id, array['owner', 'admin', 'manager'])));

create policy "members read inventory levels"
  on public.commerce_inventory_levels for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));
create policy "managers read inventory adjustments"
  on public.commerce_inventory_adjustments for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));

create policy "members manage customers"
  on public.commerce_customers for all to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)))
  with check ((select commerce_private.is_workspace_member(workspace_id)));

create policy "members read orders"
  on public.commerce_orders for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));
create policy "members read order items"
  on public.commerce_order_items for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));
create policy "members read payment attempts"
  on public.commerce_payment_attempts for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));
create policy "members read audit logs"
  on public.commerce_audit_logs for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));
-- payment_webhook_events intentionally has no client-facing policy or grants.

revoke all on all tables in schema public from anon;
grant select on
  public.commerce_workspaces,
  public.commerce_workspace_members,
  public.commerce_stores,
  public.commerce_sales_channels,
  public.commerce_products,
  public.commerce_product_variants,
  public.commerce_inventory_locations,
  public.commerce_inventory_levels,
  public.commerce_inventory_adjustments,
  public.commerce_customers,
  public.commerce_orders,
  public.commerce_order_items,
  public.commerce_payment_attempts,
  public.commerce_audit_logs
to authenticated;

grant insert, update, delete on
  public.commerce_stores,
  public.commerce_sales_channels,
  public.commerce_products,
  public.commerce_product_variants,
  public.commerce_inventory_locations,
  public.commerce_customers
to authenticated;

revoke all on public.commerce_payment_webhook_events from anon, authenticated;
