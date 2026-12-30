-- Compatibility migration: preserve the modern workspace role/permission model
-- while restoring the intentionally staged multi-business, purchasing and cashier-POS workflows.

alter table public.commerce_workspace_invitations
  drop constraint if exists commerce_workspace_invitations_role_check;
alter table public.commerce_workspace_invitations
  add constraint commerce_workspace_invitations_role_check
  check (role in (
    'manager','cashier','staff','warehouse_operator','inventory_clerk',
    'purchasing_agent','purchasing_manager','finance_manager','accountant',
    'sales_agent','customer_support','analyst'
  ));

-- Multiple businesses are separate workspaces owned by the same authenticated account.
create or replace function commerce_private.create_additional_commerce_workspace_for_current_user(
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

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_user_id::text, 0)
  );

  if p_name is null or char_length(btrim(p_name)) not between 2 and 120 then
    raise exception 'Business name must be between 2 and 120 characters' using errcode = '22023';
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
  values (
    v_workspace_id,
    v_user_id,
    'workspace.created',
    'workspace',
    jsonb_build_object('slug', p_slug, 'creation_mode', 'additional_business')
  );

  return v_workspace_id;
end;
$$;

revoke all on function commerce_private.create_additional_commerce_workspace_for_current_user(text,text,text)
  from public,anon,service_role;
grant usage on schema commerce_private to authenticated;
grant execute on function commerce_private.create_additional_commerce_workspace_for_current_user(text,text,text)
  to authenticated;

create or replace function public.create_additional_commerce_workspace(
  p_name text,p_slug text,p_currency text default 'NGN'
) returns uuid
language sql security invoker set search_path=''
as $$
  select commerce_private.create_additional_commerce_workspace_for_current_user(p_name,p_slug,p_currency);
$$;
revoke all on function public.create_additional_commerce_workspace(text,text,text) from public,anon,service_role;
grant execute on function public.create_additional_commerce_workspace(text,text,text) to authenticated;

-- Invitations may add an account to another workspace, but never grant owner/admin/custom roles.
create or replace function commerce_private.create_commerce_workspace_invitation_internal(
  p_workspace_id uuid,
  p_email text,
  p_role text,
  p_token_hash text
)
returns table(id uuid, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_expires_at timestamptz := now() + interval '7 days';
  v_invitation_id uuid;
begin
  if v_user_id is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin']) then
    raise exception 'Not permitted to manage workspace invitations' using errcode = '42501';
  end if;

  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or char_length(v_email) > 254
    or p_role not in (
      'manager','cashier','staff','warehouse_operator','inventory_clerk',
      'purchasing_agent','purchasing_manager','finance_manager','accountant',
      'sales_agent','customer_support','analyst'
    )
    or p_token_hash is null
    or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid invitation details' using errcode = '22023';
  end if;

  if exists (
    select 1
    from auth.users u
    join public.commerce_workspace_members wm on wm.user_id = u.id
    where lower(u.email) = v_email
      and wm.workspace_id = p_workspace_id
  ) then
    raise exception 'This account already belongs to this workspace' using errcode = '23505';
  end if;

  update public.commerce_workspace_invitations i
  set status = 'expired'
  where i.workspace_id = p_workspace_id
    and i.email = v_email
    and i.status = 'pending'
    and i.expires_at <= now();

  insert into public.commerce_workspace_invitations(
    workspace_id, email, role, token_hash, created_by, expires_at
  )
  values (
    p_workspace_id, v_email, p_role, p_token_hash, v_user_id, v_expires_at
  )
  returning commerce_workspace_invitations.id into v_invitation_id;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  )
  values (
    p_workspace_id, v_user_id, 'workspace.invitation_created',
    'workspace_invitation', v_invitation_id,
    jsonb_build_object('role', p_role, 'expires_at', v_expires_at)
  );

  return query select v_invitation_id, v_expires_at;
end;
$$;
revoke all on function commerce_private.create_commerce_workspace_invitation_internal(uuid,text,text,text)
  from public,anon,service_role;
grant execute on function commerce_private.create_commerce_workspace_invitation_internal(uuid,text,text,text)
  to authenticated;

create or replace function public.create_commerce_workspace_invitation(
  p_workspace_id uuid,p_email text,p_role text,p_token_hash text
) returns table(id uuid,expires_at timestamptz)
language sql security invoker set search_path=''
as $$
  select * from commerce_private.create_commerce_workspace_invitation_internal(
    p_workspace_id,p_email,p_role,p_token_hash
  );
$$;
revoke all on function public.create_commerce_workspace_invitation(uuid,text,text,text)
  from public,anon,service_role;
grant execute on function public.create_commerce_workspace_invitation(uuid,text,text,text)
  to authenticated;

create or replace function commerce_private.accept_commerce_workspace_invitation_internal(
  p_token_hash text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_email text;
  v_invitation public.commerce_workspace_invitations%rowtype;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select lower(u.email)
  into v_email
  from auth.users u
  where u.id = v_user_id
    and u.email_confirmed_at is not null;

  if v_email is null then
    raise exception 'A verified email account is required' using errcode = '42501';
  end if;

  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid invitation token' using errcode = '22023';
  end if;

  select i.*
  into v_invitation
  from public.commerce_workspace_invitations i
  where i.token_hash = p_token_hash
    and i.status = 'pending'
    and i.expires_at > now()
  for update;

  if not found then
    raise exception 'Invitation is invalid, expired, already used or revoked' using errcode = 'P0002';
  end if;

  if v_invitation.email <> v_email then
    raise exception 'Sign in with the email address that received this invitation' using errcode = '42501';
  end if;

  if exists (
    select 1
    from public.commerce_workspace_members wm
    where wm.user_id = v_user_id
      and wm.workspace_id = v_invitation.workspace_id
  ) then
    raise exception 'This account already belongs to this workspace' using errcode = '23505';
  end if;

  insert into public.commerce_workspace_members(workspace_id, user_id, role)
  values (v_invitation.workspace_id, v_user_id, v_invitation.role);

  update public.commerce_workspace_invitations i
  set status = 'accepted',
      accepted_by = v_user_id,
      accepted_at = now()
  where i.id = v_invitation.id;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  )
  values (
    v_invitation.workspace_id, v_user_id, 'workspace.invitation_accepted',
    'workspace_invitation', v_invitation.id,
    jsonb_build_object('role', v_invitation.role)
  );

  return v_invitation.workspace_id;
end;
$$;
revoke all on function commerce_private.accept_commerce_workspace_invitation_internal(text)
  from public,anon,service_role;
grant execute on function commerce_private.accept_commerce_workspace_invitation_internal(text)
  to authenticated;

create or replace function public.accept_commerce_workspace_invitation(p_token_hash text)
returns uuid
language sql security invoker set search_path=''
as $$
  select commerce_private.accept_commerce_workspace_invitation_internal(p_token_hash);
$$;
revoke all on function public.accept_commerce_workspace_invitation(text)
  from public,anon,service_role;
grant execute on function public.accept_commerce_workspace_invitation(text)
  to authenticated;

-- Purchasing payment selector: return only active asset ledger accounts and gate by purchasing.pay.
create or replace function public.get_commerce_supplier_payment_accounts(p_workspace_id uuid)
returns table(account_id uuid,code text,name text,currency char(3))
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'purchasing.pay');
  return query
  select a.id,a.code,a.name,w.default_currency
  from public.commerce_chart_of_accounts a
  join public.commerce_workspaces w on w.id=a.workspace_id
  where a.workspace_id=p_workspace_id and a.account_type='asset' and a.is_active
  order by a.code;
end;
$$;
revoke all on function public.get_commerce_supplier_payment_accounts(uuid)
  from public,anon,service_role;
grant execute on function public.get_commerce_supplier_payment_accounts(uuid)
  to authenticated;

-- Cashier sales retain attribution. Do not narrow the existing workspace role constraint.
alter table public.commerce_orders
  add column if not exists created_by uuid references auth.users(id) on delete set null;
create index if not exists commerce_orders_workspace_creator_created_idx
  on public.commerce_orders(workspace_id,created_by,created_at desc);

-- Reuse the inventory-locking multi-line sale routine, with the modern permission checks.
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
  if v_user_id is null or not (commerce_private.has_workspace_permission(p_workspace_id, 'orders.manage') or commerce_private.has_workspace_role(p_workspace_id, array['cashier']::text[])) then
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

  if commerce_private.has_workspace_role(p_workspace_id, array['cashier']) and (
    p_payment_provider <> 'cash'
    or p_customer_id is not null
    or not exists (
      select 1 from public.commerce_sales_channels sc
      where sc.id = p_channel_id and sc.workspace_id = p_workspace_id
        and sc.status = 'active' and sc.kind = 'pos'
    )
  ) then
    raise exception 'Cashiers may only record walk-in cash sales through the POS channel' using errcode = '42501';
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
    workspace_id, customer_id, channel_id, created_by, order_number, idempotency_key,
    status, payment_status, currency, subtotal_minor, total_minor
  )
  values (
    p_workspace_id, p_customer_id, p_channel_id, v_user_id, v_order_number, p_idempotency_key,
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
revoke all on function commerce_private.place_commerce_multi_line_order_internal(uuid,jsonb,uuid,uuid,uuid,text,text)
  from public,anon,authenticated,service_role;

-- Authenticated non-cash orders require the explicit orders.manage permission.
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
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
    or not commerce_private.has_workspace_permission(p_workspace_id, 'orders.manage') then
    raise exception 'Not permitted to create this order' using errcode = '42501';
  end if;
  if p_payment_provider = 'cash' then
    raise exception 'Cash POS orders must use cash tender capture' using errcode = '22023';
  end if;

  return commerce_private.place_commerce_multi_line_order_internal(
    p_workspace_id, p_items, p_location_id, p_channel_id,
    p_customer_id, p_idempotency_key, p_payment_provider
  );
end;
$$;
revoke all on function public.place_commerce_multi_line_order(uuid,jsonb,uuid,uuid,uuid,text,text)
  from public,anon,service_role;
grant execute on function public.place_commerce_multi_line_order(uuid,jsonb,uuid,uuid,uuid,text,text)
  to authenticated;

-- Cash tender remains permission-scoped and cashiers are limited to walk-in cash on POS.
create or replace function commerce_private.place_commerce_multi_line_order_with_cash_tender_internal(
  p_workspace_id uuid,
  p_items jsonb,
  p_location_id uuid,
  p_channel_id uuid,
  p_customer_id uuid,
  p_idempotency_key text,
  p_cash_tendered_minor bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_order_id uuid;
  v_payment_attempt_id uuid;
  v_amount_minor bigint;
  v_existing_tender bigint;
  v_order_created_by uuid;
begin
  if v_user_id is null
    or not (commerce_private.has_workspace_permission(p_workspace_id, 'orders.manage') or commerce_private.has_workspace_role(p_workspace_id, array['cashier']::text[])) then
    raise exception 'Not permitted to record a POS cash sale in this workspace' using errcode = '42501';
  end if;

  if p_cash_tendered_minor is null or p_cash_tendered_minor < 0 then
    raise exception 'Cash tender amount is invalid' using errcode = '22023';
  end if;

  v_order_id := commerce_private.place_commerce_multi_line_order_internal(
    p_workspace_id, p_items, p_location_id, p_channel_id, p_customer_id,
    p_idempotency_key, 'cash'
  );

  select o.created_by into v_order_created_by
  from public.commerce_orders o
  where o.id = v_order_id and o.workspace_id = p_workspace_id;

  if commerce_private.has_workspace_role(p_workspace_id, array['cashier'])
    and v_order_created_by is distinct from v_user_id then
    raise exception 'Cashiers may only confirm the cash tender for their own POS sale' using errcode = '42501';
  end if;

  select pa.id, pa.amount_minor, pa.cash_tendered_minor
    into v_payment_attempt_id, v_amount_minor, v_existing_tender
  from public.commerce_payment_attempts pa
  where pa.workspace_id = p_workspace_id
    and pa.order_id = v_order_id
    and pa.provider = 'cash'
  order by pa.created_at desc
  limit 1
  for update;

  if v_payment_attempt_id is null then
    raise exception 'Cash payment attempt was not created' using errcode = '23503';
  end if;

  if p_cash_tendered_minor < v_amount_minor then
    raise exception 'Cash tender amount is below the server-calculated order total' using errcode = '23514';
  end if;

  if v_existing_tender is null then
    update public.commerce_payment_attempts
    set cash_tendered_minor = p_cash_tendered_minor,
        cash_change_minor = p_cash_tendered_minor - v_amount_minor
    where id = v_payment_attempt_id;

    insert into public.commerce_audit_logs(
      workspace_id, actor_user_id, action, entity_type, entity_id, metadata
    )
    values (
      p_workspace_id, v_user_id, 'pos.cash_tender_recorded', 'payment_attempt', v_payment_attempt_id,
      jsonb_build_object(
        'order_id', v_order_id,
        'amount_minor', v_amount_minor,
        'cash_tendered_minor', p_cash_tendered_minor,
        'cash_change_minor', p_cash_tendered_minor - v_amount_minor
      )
    );
  elsif v_existing_tender <> p_cash_tendered_minor then
    raise exception 'Cash tender conflicts with the original idempotent POS request' using errcode = '23505';
  end if;

  return v_order_id;
end;
$$;
revoke all on function commerce_private.place_commerce_multi_line_order_with_cash_tender_internal(uuid,jsonb,uuid,uuid,uuid,text,bigint)
  from public,anon,service_role;
grant usage on schema commerce_private to authenticated;
grant execute on function commerce_private.place_commerce_multi_line_order_with_cash_tender_internal(uuid,jsonb,uuid,uuid,uuid,text,bigint)
  to authenticated;

create or replace function public.place_commerce_multi_line_order_with_cash_tender(
  p_workspace_id uuid,p_items jsonb,p_location_id uuid,p_channel_id uuid,p_customer_id uuid,
  p_idempotency_key text,p_cash_tendered_minor bigint
) returns uuid
language sql security invoker set search_path=''
as $$
  select commerce_private.place_commerce_multi_line_order_with_cash_tender_internal(
    p_workspace_id,p_items,p_location_id,p_channel_id,p_customer_id,p_idempotency_key,p_cash_tendered_minor
  );
$$;
revoke all on function public.place_commerce_multi_line_order_with_cash_tender(uuid,jsonb,uuid,uuid,uuid,text,bigint)
  from public,anon,service_role;
grant execute on function public.place_commerce_multi_line_order_with_cash_tender(uuid,jsonb,uuid,uuid,uuid,text,bigint)
  to authenticated;

-- Cashiers may see only their own POS orders, their own lines, and their own POS payment attempts.
drop policy if exists "cashiers read own POS orders" on public.commerce_orders;
create policy "cashiers read own POS orders"
  on public.commerce_orders for select to authenticated
  using (
    (select commerce_private.has_workspace_role(workspace_id,array['cashier']::text[]))
    and created_by=(select auth.uid())
    and exists (
      select 1 from public.commerce_sales_channels sc
      where sc.id=commerce_orders.channel_id and sc.workspace_id=commerce_orders.workspace_id
        and sc.kind='pos'
    )
  );

drop policy if exists "cashiers read own POS order items" on public.commerce_order_items;
create policy "cashiers read own POS order items"
  on public.commerce_order_items for select to authenticated
  using (
    (select commerce_private.has_workspace_role(workspace_id,array['cashier']::text[]))
    and exists (
      select 1 from public.commerce_orders o
      join public.commerce_sales_channels sc
        on sc.id=o.channel_id and sc.workspace_id=o.workspace_id
      where o.id=commerce_order_items.order_id and o.workspace_id=commerce_order_items.workspace_id
        and o.created_by=(select auth.uid()) and sc.kind='pos'
    )
  );

drop policy if exists "cashiers read own POS payment attempts" on public.commerce_payment_attempts;
create policy "cashiers read own POS payment attempts"
  on public.commerce_payment_attempts for select to authenticated
  using (
    (select commerce_private.has_workspace_role(workspace_id,array['cashier']::text[]))
    and exists (
      select 1 from public.commerce_orders o
      join public.commerce_sales_channels sc
        on sc.id=o.channel_id and sc.workspace_id=o.workspace_id
      where o.id=commerce_payment_attempts.order_id and o.workspace_id=commerce_payment_attempts.workspace_id
        and o.created_by=(select auth.uid()) and sc.kind='pos'
    )
  );
