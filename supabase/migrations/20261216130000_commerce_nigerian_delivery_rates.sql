-- Merchant-configured Nigerian state delivery pricing.
-- The server recomputes the delivery fee inside the same transaction that creates the guest order.

alter table public.commerce_orders
  add column if not exists delivery_fee_minor bigint not null default 0
  check (delivery_fee_minor >= 0);

create table public.commerce_store_delivery_rates (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  store_id uuid not null,
  state text not null check (state in (
    'ABIA','ADAMAWA','AKWA IBOM','ANAMBRA','BAUCHI','BAYELSA','BENUE','BORNO',
    'CROSS RIVER','DELTA','EBONYI','EDO','EKITI','ENUGU','GOMBE','IMO','JIGAWA',
    'KADUNA','KANO','KATSINA','KEBBI','KOGI','KWARA','LAGOS','NASARAWA','NIGER',
    'OGUN','ONDO','OSUN','OYO','PLATEAU','RIVERS','SOKOTO','TARABA','YOBE','ZAMFARA',
    'FCT'
  )),
  delivery_fee_minor bigint not null check (delivery_fee_minor between 0 and 1000000000),
  estimated_days_min integer not null default 1 check (estimated_days_min between 0 and 90),
  estimated_days_max integer not null default 3 check (estimated_days_max between estimated_days_min and 90),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint commerce_store_delivery_rates_store_state_unique unique (store_id,state),
  constraint commerce_store_delivery_rates_store_fk
    foreign key (store_id,workspace_id)
    references public.commerce_stores(id,workspace_id) on delete cascade
);

create index commerce_store_delivery_rates_store_workspace_idx
  on public.commerce_store_delivery_rates(store_id,workspace_id,state);

alter table public.commerce_store_delivery_rates enable row level security;
revoke all on public.commerce_store_delivery_rates from public, anon, authenticated;
grant select on public.commerce_store_delivery_rates to authenticated;

create policy "workspace operators read store delivery rates"
  on public.commerce_store_delivery_rates
  for select to authenticated
  using ((select commerce_private.has_workspace_role(
    workspace_id, array['owner','admin','manager']::text[]
  )));

create or replace function commerce_private.save_store_delivery_rate_internal(
  p_workspace_id uuid,
  p_store_id uuid,
  p_state text,
  p_delivery_fee_minor bigint,
  p_estimated_days_min integer,
  p_estimated_days_max integer,
  p_is_active boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state text := upper(btrim(coalesce(p_state,'')));
  v_rate_id uuid;
begin
  if (select auth.uid()) is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']::text[]) then
    raise exception 'Only workspace operators can manage delivery rates' using errcode = '42501';
  end if;

  if v_state not in (
    'ABIA','ADAMAWA','AKWA IBOM','ANAMBRA','BAUCHI','BAYELSA','BENUE','BORNO',
    'CROSS RIVER','DELTA','EBONYI','EDO','EKITI','ENUGU','GOMBE','IMO','JIGAWA',
    'KADUNA','KANO','KATSINA','KEBBI','KOGI','KWARA','LAGOS','NASARAWA','NIGER',
    'OGUN','ONDO','OSUN','OYO','PLATEAU','RIVERS','SOKOTO','TARABA','YOBE','ZAMFARA',
    'FCT','FEDERAL CAPITAL TERRITORY'
  )
    or p_delivery_fee_minor is null or p_delivery_fee_minor < 0 or p_delivery_fee_minor > 1000000000
    or p_estimated_days_min is null or p_estimated_days_min < 0 or p_estimated_days_min > 90
    or p_estimated_days_max is null or p_estimated_days_max < p_estimated_days_min or p_estimated_days_max > 90
  then
    raise exception 'Enter a valid Nigerian state, naira delivery fee and delivery window' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.commerce_stores s
    where s.id = p_store_id and s.workspace_id = p_workspace_id
  ) then
    raise exception 'Choose a store in your workspace' using errcode = '23503';
  end if;

  insert into public.commerce_store_delivery_rates(
    workspace_id,store_id,state,delivery_fee_minor,estimated_days_min,estimated_days_max,is_active
  )
  values (
    p_workspace_id,p_store_id,
    case when v_state = 'FEDERAL CAPITAL TERRITORY' then 'FCT' else v_state end,
    p_delivery_fee_minor,p_estimated_days_min,p_estimated_days_max,coalesce(p_is_active,true)
  )
  on conflict (store_id,state) do update
    set delivery_fee_minor = excluded.delivery_fee_minor,
        estimated_days_min = excluded.estimated_days_min,
        estimated_days_max = excluded.estimated_days_max,
        is_active = excluded.is_active,
        updated_at = now()
  returning id into v_rate_id;

  insert into public.commerce_audit_logs(
    workspace_id,actor_user_id,action,entity_type,entity_id,metadata
  )
  values (
    p_workspace_id,(select auth.uid()),'store.delivery_rate_saved','store_delivery_rate',v_rate_id,
    jsonb_build_object(
      'store_id',p_store_id,
      'state',case when v_state = 'FEDERAL CAPITAL TERRITORY' then 'FCT' else v_state end,
      'delivery_fee_minor',p_delivery_fee_minor,
      'is_active',coalesce(p_is_active,true)
    )
  );

  return v_rate_id;
end;
$$;
revoke all on function commerce_private.save_store_delivery_rate_internal(uuid,uuid,text,bigint,integer,integer,boolean) from public, anon, authenticated;
grant execute on function commerce_private.save_store_delivery_rate_internal(uuid,uuid,text,bigint,integer,integer,boolean) to authenticated;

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
security definer
set search_path = ''
as $$
  select commerce_private.save_store_delivery_rate_internal(
    p_workspace_id,p_store_id,p_state,p_delivery_fee_minor,
    p_estimated_days_min,p_estimated_days_max,p_is_active
  );
$$;
revoke all on function public.save_commerce_store_delivery_rate(uuid,uuid,text,bigint,integer,integer,boolean) from public, anon;
grant execute on function public.save_commerce_store_delivery_rate(uuid,uuid,text,bigint,integer,integer,boolean) to authenticated;

create or replace function commerce_private.get_store_delivery_rates_internal(
  p_workspace_slug text,
  p_store_slug text
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'state',r.state,
      'delivery_fee_minor',r.delivery_fee_minor,
      'estimated_days_min',r.estimated_days_min,
      'estimated_days_max',r.estimated_days_max
    ) order by r.state
  ),'[]'::jsonb)
  from public.commerce_store_delivery_rates r
  join public.commerce_stores s
    on s.id = r.store_id and s.workspace_id = r.workspace_id
  join public.commerce_workspaces w on w.id = r.workspace_id
  where w.slug = lower(p_workspace_slug)
    and s.slug = lower(p_store_slug)
    and s.status = 'active'
    and r.is_active;
$$;
revoke all on function commerce_private.get_store_delivery_rates_internal(text,text) from public, anon, authenticated;
grant execute on function commerce_private.get_store_delivery_rates_internal(text,text) to anon, authenticated, service_role;

create or replace function public.get_commerce_store_delivery_rates(
  p_workspace_slug text,
  p_store_slug text
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select commerce_private.get_store_delivery_rates_internal(p_workspace_slug,p_store_slug);
$$;
revoke all on function public.get_commerce_store_delivery_rates(text,text) from public;
grant execute on function public.get_commerce_store_delivery_rates(text,text) to anon, authenticated, service_role;

-- This service-role-only wrapper calculates delivery from the store's configured
-- rate inside the same transaction as order and payment-attempt creation.
create or replace function commerce_private.create_guest_commerce_order_with_delivery_internal(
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
  p_delivery_region text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state text := upper(btrim(coalesce(p_delivery_region,'')));
  v_delivery_fee bigint;
  v_order jsonb;
  v_order_id uuid;
  v_payment_attempt_id uuid;
  v_subtotal bigint;
  v_total bigint;
begin
  if v_state = 'FEDERAL CAPITAL TERRITORY' then v_state := 'FCT'; end if;
  if v_state not in (
    'ABIA','ADAMAWA','AKWA IBOM','ANAMBRA','BAUCHI','BAYELSA','BENUE','BORNO',
    'CROSS RIVER','DELTA','EBONYI','EDO','EKITI','ENUGU','GOMBE','IMO','JIGAWA',
    'KADUNA','KANO','KATSINA','KEBBI','KOGI','KWARA','LAGOS','NASARAWA','NIGER',
    'OGUN','ONDO','OSUN','OYO','PLATEAU','RIVERS','SOKOTO','TARABA','YOBE','ZAMFARA','FCT'
  ) then
    raise exception 'Choose a valid Nigerian delivery state' using errcode = '22023';
  end if;

  select r.delivery_fee_minor into v_delivery_fee
  from public.commerce_store_delivery_rates r
  join public.commerce_stores s
    on s.id = r.store_id and s.workspace_id = r.workspace_id
  join public.commerce_workspaces w on w.id = r.workspace_id
  where w.slug = lower(p_workspace_slug)
    and s.slug = lower(p_store_slug)
    and s.status = 'active'
    and r.state = v_state
    and r.is_active
  for share of r;

  if not found then
    return jsonb_build_object('error','delivery_unavailable');
  end if;

  v_order := commerce_private.create_guest_commerce_order(
    p_workspace_slug,p_store_slug,p_customer_name,p_customer_email,p_customer_phone,
    p_items,p_idempotency_key,p_rate_limit_key,p_payment_provider,p_payment_reference
  );

  if v_order is null or v_order ? 'error' then
    return coalesce(v_order,jsonb_build_object('error','order_unavailable'));
  end if;

  v_order_id := nullif(v_order->>'order_id','')::uuid;
  v_payment_attempt_id := nullif(v_order->>'payment_attempt_id','')::uuid;
  if v_order_id is null or v_payment_attempt_id is null then
    raise exception 'Order payment reference could not be resolved' using errcode = '55000';
  end if;

  select o.subtotal_minor into v_subtotal
  from public.commerce_orders o
  where o.id = v_order_id;

  if not found then
    raise exception 'Created order could not be loaded' using errcode = '55000';
  end if;

  v_total := v_subtotal + v_delivery_fee;

  update public.commerce_orders
  set delivery_fee_minor = v_delivery_fee,
      total_minor = v_total,
      updated_at = now()
  where id = v_order_id;

  update public.commerce_payment_attempts
  set amount_minor = v_total
  where id = v_payment_attempt_id
    and order_id = v_order_id
    and status = 'pending';

  if not found then
    raise exception 'Pending payment attempt could not be updated with delivery' using errcode = '55000';
  end if;

  return v_order || jsonb_build_object(
    'subtotal_minor',v_subtotal,
    'delivery_fee_minor',v_delivery_fee,
    'total_minor',v_total,
    'amount_minor',v_total
  );
end;
$$;
revoke all on function commerce_private.create_guest_commerce_order_with_delivery_internal(text,text,text,text,text,jsonb,text,text,text,text,text) from public, anon, authenticated;
grant execute on function commerce_private.create_guest_commerce_order_with_delivery_internal(text,text,text,text,text,jsonb,text,text,text,text,text) to service_role;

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
  p_payment_reference text,
  p_delivery_region text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select commerce_private.create_guest_commerce_order_with_delivery_internal(
    p_workspace_slug,p_store_slug,p_customer_name,p_customer_email,p_customer_phone,
    p_items,p_idempotency_key,p_rate_limit_key,p_payment_provider,p_payment_reference,p_delivery_region
  );
$$;
revoke all on function public.create_guest_commerce_order(text,text,text,text,text,jsonb,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.create_guest_commerce_order(text,text,text,text,text,jsonb,text,text,text,text,text) to service_role;

comment on table public.commerce_store_delivery_rates is
  'Merchant-controlled delivery fees and delivery windows by Nigerian state for a specific storefront.';
comment on column public.commerce_orders.delivery_fee_minor is
  'Delivery charge in minor currency units, included in the verified payment amount.';


-- Return only the safe delivery charge breakdown on the opaque buyer status page.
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
    'created_at', o.created_at
  )
  from public.commerce_orders o
  where o.public_token = p_public_token
  limit 1;
$$;
revoke all on function commerce_private.get_guest_commerce_order_status(text) from public, anon, authenticated;
grant execute on function commerce_private.get_guest_commerce_order_status(text) to anon, authenticated;
