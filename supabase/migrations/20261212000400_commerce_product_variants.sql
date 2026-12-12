-- Create a sellable product variant and its opening inventory atomically.
-- Apply only to the isolated Commerce database after the project-isolation gate is satisfied.

create or replace function commerce_private.create_commerce_product_variant_internal(
  p_workspace_id uuid,
  p_product_id uuid,
  p_title text,
  p_sku text,
  p_price_minor bigint,
  p_location_id uuid,
  p_initial_stock integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_currency char(3);
  v_variant_id uuid;
begin
  if v_user_id is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']) then
    raise exception 'Not permitted to manage this catalogue' using errcode = '42501';
  end if;

  if p_workspace_id is null
    or p_product_id is null
    or p_location_id is null
    or p_title is null
    or char_length(btrim(p_title)) not between 1 and 120
    or p_price_minor is null
    or p_price_minor < 0
    or (p_sku is not null and char_length(btrim(p_sku)) > 80)
    or p_initial_stock is null
    or p_initial_stock < 0 then
    raise exception 'Invalid product variant details' using errcode = '22023';
  end if;

  select w.default_currency::char(3)
  into v_currency
  from public.commerce_products p
  join public.commerce_workspaces w on w.id = p.workspace_id
  where p.id = p_product_id
    and p.workspace_id = p_workspace_id
  for update of p;

  if not found then
    raise exception 'Product not found in this workspace' using errcode = '23503';
  end if;

  if not exists (
    select 1
    from public.commerce_inventory_locations l
    where l.id = p_location_id
      and l.workspace_id = p_workspace_id
  ) then
    raise exception 'Stock location not found in this workspace' using errcode = '23503';
  end if;

  insert into public.commerce_product_variants(
    workspace_id, product_id, title, sku, price_minor, currency
  )
  values (
    p_workspace_id, p_product_id, btrim(p_title),
    nullif(btrim(coalesce(p_sku, '')), ''),
    p_price_minor, v_currency
  )
  returning id into v_variant_id;

  insert into public.commerce_inventory_levels(
    workspace_id, variant_id, location_id, quantity_on_hand, quantity_reserved
  )
  values (
    p_workspace_id, v_variant_id, p_location_id, p_initial_stock, 0
  );

  if p_initial_stock > 0 then
    insert into public.commerce_inventory_adjustments(
      workspace_id, variant_id, location_id, delta, reason, actor_user_id
    )
    values (
      p_workspace_id, v_variant_id, p_location_id, p_initial_stock,
      'Initial stock for newly created product variant', v_user_id
    );
  end if;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  )
  values (
    p_workspace_id, v_user_id, 'product.variant_created', 'product_variant', v_variant_id,
    jsonb_build_object(
      'product_id', p_product_id,
      'title', btrim(p_title),
      'sku', nullif(btrim(coalesce(p_sku, '')), ''),
      'price_minor', p_price_minor,
      'currency', v_currency,
      'initial_stock', p_initial_stock,
      'location_id', p_location_id
    )
  );

  return v_variant_id;
end;
$$;

revoke all on function commerce_private.create_commerce_product_variant_internal(uuid,uuid,text,text,bigint,uuid,integer)
  from public, anon, service_role;
grant usage on schema commerce_private to authenticated;
grant execute on function commerce_private.create_commerce_product_variant_internal(uuid,uuid,text,text,bigint,uuid,integer)
  to authenticated;

create or replace function public.create_commerce_product_variant(
  p_workspace_id uuid,
  p_product_id uuid,
  p_title text,
  p_sku text,
  p_price_minor bigint,
  p_location_id uuid,
  p_initial_stock integer default 0
)
returns uuid
language sql
set search_path = ''
as $$
  select commerce_private.create_commerce_product_variant_internal(
    p_workspace_id, p_product_id, p_title, p_sku,
    p_price_minor, p_location_id, p_initial_stock
  );
$$;

revoke all on function public.create_commerce_product_variant(uuid,uuid,text,text,bigint,uuid,integer)
  from public, anon;
grant execute on function public.create_commerce_product_variant(uuid,uuid,text,text,bigint,uuid,integer)
  to authenticated;

create or replace function commerce_private.update_commerce_product_variant_internal(
  p_workspace_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_title text,
  p_sku text,
  p_price_minor bigint
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_currency char(3);
begin
  if v_user_id is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']) then
    raise exception 'Not permitted to manage this catalogue' using errcode = '42501';
  end if;

  if p_workspace_id is null
    or p_product_id is null
    or p_variant_id is null
    or p_title is null
    or char_length(btrim(p_title)) not between 1 and 120
    or p_price_minor is null
    or p_price_minor < 0
    or (p_sku is not null and char_length(btrim(p_sku)) > 80) then
    raise exception 'Invalid product variant details' using errcode = '22023';
  end if;

  select w.default_currency::char(3)
  into v_currency
  from public.commerce_products p
  join public.commerce_workspaces w on w.id = p.workspace_id
  where p.id = p_product_id
    and p.workspace_id = p_workspace_id
  for update of p;

  if not found then
    raise exception 'Product not found in this workspace' using errcode = 'P0002';
  end if;

  update public.commerce_product_variants
  set title = btrim(p_title),
      sku = nullif(btrim(coalesce(p_sku, '')), ''),
      price_minor = p_price_minor
  where id = p_variant_id
    and product_id = p_product_id
    and workspace_id = p_workspace_id
    and currency = v_currency;

  if not found then
    raise exception 'Variant not found for this product' using errcode = 'P0002';
  end if;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  )
  values (
    p_workspace_id, v_user_id, 'product.variant_updated', 'product_variant', p_variant_id,
    jsonb_build_object(
      'product_id', p_product_id,
      'title', btrim(p_title),
      'sku', nullif(btrim(coalesce(p_sku, '')), ''),
      'price_minor', p_price_minor,
      'currency', v_currency
    )
  );

  return true;
end;
$$;

revoke all on function commerce_private.update_commerce_product_variant_internal(uuid,uuid,uuid,text,text,bigint)
  from public, anon, service_role;
grant execute on function commerce_private.update_commerce_product_variant_internal(uuid,uuid,uuid,text,text,bigint)
  to authenticated;

create or replace function public.update_commerce_product_variant(
  p_workspace_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_title text,
  p_sku text,
  p_price_minor bigint
)
returns boolean
language sql
set search_path = ''
as $$
  select commerce_private.update_commerce_product_variant_internal(
    p_workspace_id, p_product_id, p_variant_id, p_title, p_sku, p_price_minor
  );
$$;

revoke all on function public.update_commerce_product_variant(uuid,uuid,uuid,text,text,bigint)
  from public, anon;
grant execute on function public.update_commerce_product_variant(uuid,uuid,uuid,text,text,bigint)
  to authenticated;
