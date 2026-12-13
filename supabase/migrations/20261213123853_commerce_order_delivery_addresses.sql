
create table public.commerce_order_addresses (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  order_id uuid not null,
  recipient_name text not null check (char_length(btrim(recipient_name)) between 2 and 120),
  phone text not null check (char_length(btrim(phone)) between 7 and 40),
  address_line1 text not null check (char_length(btrim(address_line1)) between 5 and 180),
  address_line2 text check (address_line2 is null or char_length(btrim(address_line2)) <= 120),
  city text not null check (char_length(btrim(city)) between 2 and 80),
  region text not null check (char_length(btrim(region)) between 2 and 80),
  postal_code text check (postal_code is null or char_length(btrim(postal_code)) <= 16),
  country_code char(2) not null default 'NG' check (country_code ~ '^[A-Z]{2}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (order_id, workspace_id)
    references public.commerce_orders(id, workspace_id) on delete cascade,
  unique (workspace_id, order_id)
);

create index commerce_order_addresses_order_workspace_idx
  on public.commerce_order_addresses(order_id, workspace_id);

alter table public.commerce_order_addresses enable row level security;
revoke all on public.commerce_order_addresses from public, anon, authenticated, service_role;

create policy "workspace members read order delivery addresses"
  on public.commerce_order_addresses
  for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));

grant select on public.commerce_order_addresses to authenticated;

create or replace function commerce_private.attach_guest_commerce_delivery_address(
  p_order_id uuid,
  p_public_token text,
  p_address jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid;
  v_order_status text;
  v_payment_status text;
  v_recipient_name text;
  v_phone text;
  v_line1 text;
  v_line2 text;
  v_city text;
  v_region text;
  v_postal text;
  v_country text;
begin
  if p_order_id is null
    or p_public_token is null
    or p_public_token !~ '^[0-9a-f]{32}$'
    or p_address is null
    or jsonb_typeof(p_address) <> 'object' then
    raise exception 'Invalid delivery address request' using errcode = '22023';
  end if;

  v_recipient_name := btrim(coalesce(p_address->>'recipient_name',''));
  v_phone := btrim(coalesce(p_address->>'phone',''));
  v_line1 := btrim(coalesce(p_address->>'address_line1',''));
  v_line2 := nullif(btrim(coalesce(p_address->>'address_line2','')),'');
  v_city := btrim(coalesce(p_address->>'city',''));
  v_region := btrim(coalesce(p_address->>'region',''));
  v_postal := nullif(btrim(coalesce(p_address->>'postal_code','')),'');
  v_country := upper(btrim(coalesce(p_address->>'country_code','NG')));

  if char_length(v_recipient_name) not between 2 and 120
    or char_length(v_phone) not between 7 and 40
    or char_length(v_line1) not between 5 and 180
    or (v_line2 is not null and char_length(v_line2) > 120)
    or char_length(v_city) not between 2 and 80
    or char_length(v_region) not between 2 and 80
    or (v_postal is not null and char_length(v_postal) > 16)
    or v_country <> 'NG' then
    raise exception 'Delivery address is incomplete or unsupported' using errcode = '22023';
  end if;

  select o.workspace_id, o.status, o.payment_status
  into v_workspace_id, v_order_status, v_payment_status
  from public.commerce_orders o
  where o.id = p_order_id
    and o.public_token = p_public_token
  for update;

  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;

  if exists (
    select 1
    from public.commerce_order_addresses a
    where a.order_id = p_order_id
      and a.workspace_id = v_workspace_id
  ) then
    -- Delivery address is an immutable snapshot for a placed order.
    return true;
  end if;

  if v_order_status <> 'pending' or v_payment_status not in ('pending','failed') then
    raise exception 'Delivery address can no longer be attached to this order' using errcode = '23514';
  end if;

  insert into public.commerce_order_addresses(
    workspace_id, order_id, recipient_name, phone, address_line1, address_line2,
    city, region, postal_code, country_code
  )
  values (
    v_workspace_id, p_order_id, v_recipient_name, v_phone, v_line1, v_line2,
    v_city, v_region, v_postal, v_country
  )
  on conflict (workspace_id, order_id) do nothing;

  return true;
end;
$$;

revoke all on function commerce_private.attach_guest_commerce_delivery_address(uuid,text,jsonb)
  from public, anon, authenticated, service_role;
grant usage on schema commerce_private to service_role;
grant execute on function commerce_private.attach_guest_commerce_delivery_address(uuid,text,jsonb)
  to service_role;

create or replace function public.attach_guest_commerce_delivery_address(
  p_order_id uuid,
  p_public_token text,
  p_address jsonb
)
returns boolean
language sql
set search_path = ''
as $$
  select commerce_private.attach_guest_commerce_delivery_address(
    p_order_id, p_public_token, p_address
  );
$$;
revoke all on function public.attach_guest_commerce_delivery_address(uuid,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.attach_guest_commerce_delivery_address(uuid,text,jsonb)
  to service_role;
