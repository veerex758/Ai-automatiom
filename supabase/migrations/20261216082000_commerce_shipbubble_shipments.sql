-- Server-side Shipbubble quote and booking records for Nigeria-first fulfilment.
-- This migration is additive. It is intentionally CI/branch-only until an approved release.

create table public.commerce_shipments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  order_id uuid not null,
  provider text not null default 'shipbubble' check (provider = 'shipbubble'),
  request_token text not null check (char_length(request_token) between 8 and 500),
  quote_options jsonb not null check (
    jsonb_typeof(quote_options) = 'array'
    and jsonb_array_length(quote_options) between 1 and 20
  ),
  sender_address_code bigint not null check (sender_address_code > 0),
  receiver_address_code bigint not null check (receiver_address_code > 0),
  pickup_date date not null,
  package_category_id bigint not null check (package_category_id > 0),
  package_weight_kg numeric(9,3) not null check (package_weight_kg between 0.01 and 1000),
  package_dimension_cm jsonb not null check (jsonb_typeof(package_dimension_cm) = 'object'),
  status text not null default 'quoted' check (status in (
    'quoted','booking','booking_unknown','booked','picked_up','in_transit','delivered','cancelled'
  )),
  selected_quote jsonb,
  external_shipment_id text,
  courier_name text,
  tracking_reference text,
  tracking_url text,
  customer_price_minor bigint,
  provider_charge_minor bigint,
  currency char(3) not null default 'NGN' check (currency = 'NGN'),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  booked_at timestamptz,
  foreign key (order_id, workspace_id)
    references public.commerce_orders(id, workspace_id) on delete cascade,
  unique (workspace_id, order_id),
  unique (provider, external_shipment_id),
  check (selected_quote is null or jsonb_typeof(selected_quote) = 'object'),
  check (tracking_url is null or tracking_url ~ '^https://'),
  check (tracking_reference is null or char_length(tracking_reference) between 1 and 120),
  check (external_shipment_id is null or char_length(external_shipment_id) between 1 and 120)
);

create index commerce_shipments_workspace_created_idx
  on public.commerce_shipments(workspace_id, created_at desc);
create index commerce_shipments_order_idx
  on public.commerce_shipments(order_id, workspace_id);

alter table public.commerce_shipments enable row level security;
revoke all on public.commerce_shipments from public, anon, authenticated, service_role;
create policy "workspace operators may read shipment records"
  on public.commerce_shipments
  for select to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin','manager']::text[])));
grant usage on schema commerce_private to authenticated;

create or replace function commerce_private.save_commerce_shipment_quote_internal(
  p_workspace_id uuid,
  p_order_id uuid,
  p_request_token text,
  p_quote_options jsonb,
  p_sender_address_code bigint,
  p_receiver_address_code bigint,
  p_pickup_date date,
  p_package_category_id bigint,
  p_package_weight_kg numeric,
  p_package_dimension_cm jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_shipment_id uuid;
  v_existing_status text;
  v_option jsonb;
begin
  if v_user_id is null
    or not commerce_private.has_workspace_role(
      p_workspace_id, array['owner','admin','manager']::text[]
    ) then
    raise exception 'Only workspace operators can arrange courier delivery' using errcode = '42501';
  end if;

  if p_order_id is null
    or p_request_token is null
    or char_length(p_request_token) not between 8 and 500
    or p_sender_address_code is null or p_sender_address_code <= 0
    or p_receiver_address_code is null or p_receiver_address_code <= 0
    or p_pickup_date is null or p_pickup_date < current_date
    or p_package_category_id is null or p_package_category_id <= 0
    or p_package_weight_kg is null or p_package_weight_kg not between 0.01 and 1000
    or p_package_dimension_cm is null
    or jsonb_typeof(p_package_dimension_cm) <> 'object'
    or coalesce(p_package_dimension_cm->>'length','') !~ '^[0-9]+(\.[0-9]{1,3})?$'
    or coalesce(p_package_dimension_cm->>'width','') !~ '^[0-9]+(\.[0-9]{1,3})?$'
    or coalesce(p_package_dimension_cm->>'height','') !~ '^[0-9]+(\.[0-9]{1,3})?$'
    or (p_package_dimension_cm->>'length')::numeric <= 0
    or (p_package_dimension_cm->>'width')::numeric <= 0
    or (p_package_dimension_cm->>'height')::numeric <= 0
    or (p_package_dimension_cm->>'length')::numeric > 300
    or (p_package_dimension_cm->>'width')::numeric > 300
    or (p_package_dimension_cm->>'height')::numeric > 300
    or p_quote_options is null
    or jsonb_typeof(p_quote_options) <> 'array'
    or jsonb_array_length(p_quote_options) not between 1 and 20 then
    raise exception 'Courier quote details are invalid' using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_quote_options) as item
    where jsonb_typeof(item) <> 'object'
      or char_length(coalesce(item->>'courier_id','')) not between 1 and 80
      or char_length(coalesce(item->>'courier_name','')) not between 2 and 120
      or char_length(coalesce(item->>'service_code','')) not between 1 and 120
      or coalesce(item->>'customer_price_minor','') !~ '^[0-9]{1,15}$'
      or coalesce(item->>'provider_charge_minor','') !~ '^[0-9]{1,15}$'
      or coalesce(item->>'currency','') <> 'NGN'
  ) then
    raise exception 'Courier quote options are invalid' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.commerce_orders o
    join public.commerce_order_addresses a
      on a.order_id = o.id and a.workspace_id = o.workspace_id
    where o.id = p_order_id
      and o.workspace_id = p_workspace_id
      and o.payment_status = 'paid'
      and o.status not in ('cancelled','fulfilled')
      and o.currency = 'NGN'
  ) then
    raise exception 'Only paid NGN orders with a delivery address can be shipped' using errcode = '23514';
  end if;

  -- Imported reseller inventory is physically held by the supplier. Do not
  -- allow a reseller-origin booking for any order containing such a variant.
  if exists (
    select 1
    from public.commerce_order_items oi
    join public.commerce_dropship_imports di
      on di.reseller_workspace_id = oi.workspace_id
      and di.reseller_variant_id = oi.variant_id
    where oi.workspace_id = p_workspace_id
      and oi.order_id = p_order_id
  ) then
    raise exception 'Dropship parcels must be dispatched from the supplier fulfilment workflow'
      using errcode = '23514';
  end if;

  select s.id, s.status
    into v_shipment_id, v_existing_status
  from public.commerce_shipments s
  where s.workspace_id = p_workspace_id and s.order_id = p_order_id
  for update;

  if found then
    if v_existing_status <> 'quoted' then
      raise exception 'This order already has a courier booking in progress or completed' using errcode = '23514';
    end if;

    update public.commerce_shipments
    set request_token = p_request_token,
        quote_options = p_quote_options,
        sender_address_code = p_sender_address_code,
        receiver_address_code = p_receiver_address_code,
        pickup_date = p_pickup_date,
        package_category_id = p_package_category_id,
        package_weight_kg = p_package_weight_kg,
        package_dimension_cm = p_package_dimension_cm,
        selected_quote = null,
        updated_at = now()
    where id = v_shipment_id;
  else
    insert into public.commerce_shipments(
      workspace_id, order_id, request_token, quote_options,
      sender_address_code, receiver_address_code, pickup_date,
      package_category_id, package_weight_kg, package_dimension_cm, created_by
    )
    values (
      p_workspace_id, p_order_id, p_request_token, p_quote_options,
      p_sender_address_code, p_receiver_address_code, p_pickup_date,
      p_package_category_id, p_package_weight_kg, p_package_dimension_cm, v_user_id
    )
    returning id into v_shipment_id;
  end if;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  )
  values (
    p_workspace_id, v_user_id, 'shipment.quote_created', 'shipment', v_shipment_id,
    jsonb_build_object('order_id', p_order_id, 'provider', 'shipbubble', 'quote_count', jsonb_array_length(p_quote_options))
  );

  return v_shipment_id;
end;
$$;
revoke all on function commerce_private.save_commerce_shipment_quote_internal(uuid,uuid,text,jsonb,bigint,bigint,date,bigint,numeric,jsonb)
  from public, anon, authenticated;
grant execute on function commerce_private.save_commerce_shipment_quote_internal(uuid,uuid,text,jsonb,bigint,bigint,date,bigint,numeric,jsonb)
  to authenticated;

create or replace function public.save_commerce_shipment_quote(
  p_workspace_id uuid,
  p_order_id uuid,
  p_request_token text,
  p_quote_options jsonb,
  p_sender_address_code bigint,
  p_receiver_address_code bigint,
  p_pickup_date date,
  p_package_category_id bigint,
  p_package_weight_kg numeric,
  p_package_dimension_cm jsonb
)
returns uuid
language sql
set search_path = ''
as $$
  select commerce_private.save_commerce_shipment_quote_internal(
    p_workspace_id, p_order_id, p_request_token, p_quote_options,
    p_sender_address_code, p_receiver_address_code, p_pickup_date,
    p_package_category_id, p_package_weight_kg, p_package_dimension_cm
  );
$$;
revoke all on function public.save_commerce_shipment_quote(uuid,uuid,text,jsonb,bigint,bigint,date,bigint,numeric,jsonb)
  from public, anon;
grant execute on function public.save_commerce_shipment_quote(uuid,uuid,text,jsonb,bigint,bigint,date,bigint,numeric,jsonb)
  to authenticated;

create or replace function commerce_private.begin_commerce_shipment_booking_internal(
  p_workspace_id uuid,
  p_shipment_id uuid,
  p_service_code text,
  p_courier_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shipment public.commerce_shipments%rowtype;
  v_quote jsonb;
begin
  if (select auth.uid()) is null
    or not commerce_private.has_workspace_role(
      p_workspace_id, array['owner','admin','manager']::text[]
    ) then
    raise exception 'Only workspace operators can book courier delivery' using errcode = '42501';
  end if;

  if p_shipment_id is null
    or char_length(coalesce(p_service_code,'')) not between 1 and 120
    or char_length(coalesce(p_courier_id,'')) not between 1 and 80 then
    raise exception 'Choose a valid courier quote' using errcode = '22023';
  end if;

  select * into v_shipment
  from public.commerce_shipments s
  where s.id = p_shipment_id and s.workspace_id = p_workspace_id
  for update;

  if not found or v_shipment.status <> 'quoted' then
    raise exception 'This courier quote is no longer available to book' using errcode = '23514';
  end if;

  select item into v_quote
  from jsonb_array_elements(v_shipment.quote_options) as item
  where item->>'service_code' = p_service_code
    and item->>'courier_id' = p_courier_id
  limit 1;

  if v_quote is null then
    raise exception 'The selected courier was not in the saved quote' using errcode = '22023';
  end if;

  update public.commerce_shipments
  set status = 'booking',
      selected_quote = v_quote,
      updated_at = now()
  where id = p_shipment_id and workspace_id = p_workspace_id;

  return jsonb_build_object(
    'request_token', v_shipment.request_token,
    'selected_quote', v_quote
  );
end;
$$;
revoke all on function commerce_private.begin_commerce_shipment_booking_internal(uuid,uuid,text,text)
  from public, anon, authenticated;
grant execute on function commerce_private.begin_commerce_shipment_booking_internal(uuid,uuid,text,text)
  to authenticated;

create or replace function public.begin_commerce_shipment_booking(
  p_workspace_id uuid,
  p_shipment_id uuid,
  p_service_code text,
  p_courier_id text
)
returns jsonb
language sql
set search_path = ''
as $$
  select commerce_private.begin_commerce_shipment_booking_internal(
    p_workspace_id, p_shipment_id, p_service_code, p_courier_id
  );
$$;
revoke all on function public.begin_commerce_shipment_booking(uuid,uuid,text,text)
  from public, anon;
grant execute on function public.begin_commerce_shipment_booking(uuid,uuid,text,text)
  to authenticated;

create or replace function commerce_private.complete_commerce_shipment_booking_internal(
  p_workspace_id uuid,
  p_shipment_id uuid,
  p_external_shipment_id text,
  p_tracking_reference text,
  p_tracking_url text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_shipment public.commerce_shipments%rowtype;
begin
  if v_user_id is null
    or not commerce_private.has_workspace_role(
      p_workspace_id, array['owner','admin','manager']::text[]
    ) then
    raise exception 'Only workspace operators can confirm courier booking' using errcode = '42501';
  end if;

  if p_shipment_id is null
    or char_length(coalesce(p_external_shipment_id,'')) not between 1 and 120
    or (p_tracking_reference is not null and char_length(p_tracking_reference) > 120)
    or (p_tracking_url is not null and p_tracking_url !~ '^https://') then
    raise exception 'Courier booking confirmation is invalid' using errcode = '22023';
  end if;

  select * into v_shipment
  from public.commerce_shipments s
  where s.id = p_shipment_id and s.workspace_id = p_workspace_id
  for update;

  if not found or v_shipment.status <> 'booking' or v_shipment.selected_quote is null then
    raise exception 'There is no active courier booking to complete' using errcode = '23514';
  end if;

  update public.commerce_shipments
  set status = 'booked',
      external_shipment_id = p_external_shipment_id,
      courier_name = left(v_shipment.selected_quote->>'courier_name',120),
      tracking_reference = nullif(btrim(coalesce(p_tracking_reference,'')),''),
      tracking_url = p_tracking_url,
      customer_price_minor = (v_shipment.selected_quote->>'customer_price_minor')::bigint,
      provider_charge_minor = (v_shipment.selected_quote->>'provider_charge_minor')::bigint,
      booked_at = now(),
      updated_at = now()
  where id = p_shipment_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  )
  values (
    p_workspace_id, v_user_id, 'shipment.booked', 'shipment', p_shipment_id,
    jsonb_build_object(
      'order_id', v_shipment.order_id,
      'provider', 'shipbubble',
      'external_shipment_id', p_external_shipment_id,
      'courier_name', left(v_shipment.selected_quote->>'courier_name',120),
      'customer_price_minor', (v_shipment.selected_quote->>'customer_price_minor')::bigint,
      'provider_charge_minor', (v_shipment.selected_quote->>'provider_charge_minor')::bigint
    )
  );

  return true;
end;
$$;
revoke all on function commerce_private.complete_commerce_shipment_booking_internal(uuid,uuid,text,text,text)
  from public, anon, authenticated;
grant execute on function commerce_private.complete_commerce_shipment_booking_internal(uuid,uuid,text,text,text)
  to authenticated;

create or replace function public.complete_commerce_shipment_booking(
  p_workspace_id uuid,
  p_shipment_id uuid,
  p_external_shipment_id text,
  p_tracking_reference text,
  p_tracking_url text
)
returns boolean
language sql
set search_path = ''
as $$
  select commerce_private.complete_commerce_shipment_booking_internal(
    p_workspace_id, p_shipment_id, p_external_shipment_id,
    p_tracking_reference, p_tracking_url
  );
$$;
revoke all on function public.complete_commerce_shipment_booking(uuid,uuid,text,text,text)
  from public, anon;
grant execute on function public.complete_commerce_shipment_booking(uuid,uuid,text,text,text)
  to authenticated;

create or replace function commerce_private.mark_commerce_shipment_booking_unknown_internal(
  p_workspace_id uuid,
  p_shipment_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
    or not commerce_private.has_workspace_role(
      p_workspace_id, array['owner','admin','manager']::text[]
    ) then
    raise exception 'Only workspace operators can review courier booking' using errcode = '42501';
  end if;

  update public.commerce_shipments
  set status = 'booking_unknown', updated_at = now()
  where id = p_shipment_id and workspace_id = p_workspace_id and status = 'booking';

  return found;
end;
$$;
revoke all on function commerce_private.mark_commerce_shipment_booking_unknown_internal(uuid,uuid)
  from public, anon, authenticated;
grant execute on function commerce_private.mark_commerce_shipment_booking_unknown_internal(uuid,uuid)
  to authenticated;

create or replace function public.mark_commerce_shipment_booking_unknown(
  p_workspace_id uuid,
  p_shipment_id uuid
)
returns boolean
language sql
set search_path = ''
as $$
  select commerce_private.mark_commerce_shipment_booking_unknown_internal(
    p_workspace_id, p_shipment_id
  );
$$;
revoke all on function public.mark_commerce_shipment_booking_unknown(uuid,uuid)
  from public, anon;
grant execute on function public.mark_commerce_shipment_booking_unknown(uuid,uuid)
  to authenticated;

create or replace function commerce_private.get_commerce_shipments_internal(p_workspace_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
    or not commerce_private.has_workspace_role(
      p_workspace_id, array['owner','admin','manager']::text[]
    ) then
    raise exception 'Not permitted to read courier shipments' using errcode = '42501';
  end if;

  return (
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'order_id', s.order_id,
        'status', s.status,
        'quote_options', s.quote_options,
        'selected_quote', s.selected_quote,
        'courier_name', s.courier_name,
        'tracking_reference', s.tracking_reference,
        'tracking_url', s.tracking_url,
        'customer_price_minor', s.customer_price_minor,
        'provider_charge_minor', s.provider_charge_minor,
        'currency', s.currency,
        'pickup_date', s.pickup_date,
        'created_at', s.created_at,
        'booked_at', s.booked_at
      ) order by s.created_at desc
    ), '[]'::jsonb)
    from public.commerce_shipments s
    where s.workspace_id = p_workspace_id
  );
end;
$$;
revoke all on function commerce_private.get_commerce_shipments_internal(uuid)
  from public, anon, authenticated;
grant execute on function commerce_private.get_commerce_shipments_internal(uuid)
  to authenticated;

create or replace function public.get_commerce_shipments(p_workspace_id uuid)
returns jsonb
language sql
set search_path = ''
as $$
  select commerce_private.get_commerce_shipments_internal(p_workspace_id);
$$;
revoke all on function public.get_commerce_shipments(uuid) from public, anon;
grant execute on function public.get_commerce_shipments(uuid) to authenticated;

-- Buyer status is reachable through an opaque random token. Expose tracking only
-- after the carrier booking is confirmed; never return request tokens or addresses.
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
    'subtotal_minor', o.subtotal_minor,
    'delivery_fee_minor', o.delivery_fee_minor,
    'total_minor', o.total_minor,
    'currency', o.currency,
    'created_at', o.created_at,
    'shipment', (
      select jsonb_build_object(
        'status', s.status,
        'courier_name', s.courier_name,
        'tracking_reference', s.tracking_reference,
        'tracking_url', s.tracking_url
      )
      from public.commerce_shipments s
      where s.order_id = o.id
        and s.workspace_id = o.workspace_id
        and s.status in ('booked','picked_up','in_transit','delivered','cancelled')
      limit 1
    )
  )
  from public.commerce_orders o
  where o.public_token = p_public_token
  limit 1;
$$;
revoke all on function commerce_private.get_guest_commerce_order_status(text)
  from public, anon, authenticated;
grant execute on function commerce_private.get_guest_commerce_order_status(text)
  to anon, authenticated;

create or replace function public.get_guest_commerce_order_status(p_public_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select commerce_private.get_guest_commerce_order_status(p_public_token);
$$;
revoke all on function public.get_guest_commerce_order_status(text) from public;
grant execute on function public.get_guest_commerce_order_status(text) to anon, authenticated;

comment on table public.commerce_shipments is
  'Private merchant-only Shipbubble quote/booking record. Provider request tokens and address codes are never exposed by public status RPCs.';
