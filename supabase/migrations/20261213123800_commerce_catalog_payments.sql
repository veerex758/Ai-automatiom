
create or replace function commerce_private.create_commerce_product_internal(
  p_workspace_id uuid,
  p_title text,
  p_description text,
  p_sku text,
  p_price_minor bigint,
  p_initial_stock integer,
  p_location_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_currency char(3);
  v_product_id uuid;
  v_variant_id uuid;
begin
  if v_user_id is null or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']) then
    raise exception 'Not permitted to create products in this workspace' using errcode = '42501';
  end if;
  if p_title is null or char_length(btrim(p_title)) not between 1 and 200 then
    raise exception 'Product title must be between 1 and 200 characters' using errcode = '22023';
  end if;
  if p_price_minor is null or p_price_minor < 0 or p_initial_stock is null or p_initial_stock < 0 then
    raise exception 'Price and stock must be zero or greater' using errcode = '22023';
  end if;
  select w.default_currency into v_currency
  from public.commerce_workspaces w where w.id = p_workspace_id;
  if not found then raise exception 'Workspace not found' using errcode = '23503'; end if;
  if not exists (
    select 1 from public.commerce_inventory_locations l
    where l.id = p_location_id and l.workspace_id = p_workspace_id
  ) then raise exception 'Inventory location does not belong to this workspace' using errcode = '23503'; end if;

  insert into public.commerce_products(workspace_id, title, description, status)
  values (p_workspace_id, btrim(p_title), nullif(btrim(coalesce(p_description, '')), ''), 'active')
  returning id into v_product_id;

  insert into public.commerce_product_variants(workspace_id, product_id, sku, title, price_minor, currency)
  values (p_workspace_id, v_product_id, nullif(btrim(coalesce(p_sku, '')), ''), 'Default', p_price_minor, v_currency)
  returning id into v_variant_id;

  insert into public.commerce_inventory_levels(workspace_id, variant_id, location_id, quantity_on_hand, quantity_reserved)
  values (p_workspace_id, v_variant_id, p_location_id, p_initial_stock, 0);

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, v_user_id, 'product.created', 'product', v_product_id,
    jsonb_build_object('variant_id', v_variant_id, 'initial_stock', p_initial_stock));

  return v_product_id;
end;
$$;

revoke all on function commerce_private.create_commerce_product_internal(uuid, text, text, text, bigint, integer, uuid) from public, anon;
grant execute on function commerce_private.create_commerce_product_internal(uuid, text, text, text, bigint, integer, uuid) to authenticated;

create or replace function public.create_commerce_product(
  p_workspace_id uuid,
  p_title text,
  p_description text,
  p_sku text,
  p_price_minor bigint,
  p_initial_stock integer,
  p_location_id uuid
)
returns uuid
language sql
set search_path = ''
as $$
  select commerce_private.create_commerce_product_internal(
    p_workspace_id, p_title, p_description, p_sku, p_price_minor, p_initial_stock, p_location_id
  );
$$;
revoke all on function public.create_commerce_product(uuid, text, text, text, bigint, integer, uuid) from public, anon;
grant execute on function public.create_commerce_product(uuid, text, text, text, bigint, integer, uuid) to authenticated;

create or replace function commerce_private.attach_commerce_payment_reference_internal(
  p_workspace_id uuid,
  p_order_id uuid,
  p_provider text,
  p_reference text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_payment_id uuid;
begin
  if v_user_id is null or not commerce_private.is_workspace_member(p_workspace_id) then
    raise exception 'Not permitted to update this payment attempt' using errcode = '42501';
  end if;
  if p_provider not in ('paystack','flutterwave') or p_reference is null
      or char_length(btrim(p_reference)) not between 1 and 180 then
    raise exception 'A valid gateway and reference are required' using errcode = '22023';
  end if;

  update public.commerce_payment_attempts
  set provider_reference = btrim(p_reference)
  where id = (
    select pa.id from public.commerce_payment_attempts pa
    where pa.workspace_id = p_workspace_id and pa.order_id = p_order_id
      and pa.provider = p_provider and pa.status = 'pending' and pa.provider_reference is null
    order by pa.created_at desc
    limit 1
    for update
  )
  returning id into v_payment_id;

  if v_payment_id is null then
    raise exception 'No pending gateway payment attempt is available for this order' using errcode = 'P0002';
  end if;
  return v_payment_id;
end;
$$;

revoke all on function commerce_private.attach_commerce_payment_reference_internal(uuid, uuid, text, text) from public, anon;
grant execute on function commerce_private.attach_commerce_payment_reference_internal(uuid, uuid, text, text) to authenticated;

create or replace function public.attach_commerce_payment_reference(
  p_workspace_id uuid,
  p_order_id uuid,
  p_provider text,
  p_reference text
)
returns uuid
language sql
set search_path = ''
as $$
  select commerce_private.attach_commerce_payment_reference_internal(p_workspace_id, p_order_id, p_provider, p_reference);
$$;
revoke all on function public.attach_commerce_payment_reference(uuid, uuid, text, text) from public, anon;
grant execute on function public.attach_commerce_payment_reference(uuid, uuid, text, text) to authenticated;
