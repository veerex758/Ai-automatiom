-- Idempotent merchant onboarding and controlled catalogue editing.
-- Apply to the dedicated Commerce Supabase project only.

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

  -- Serialize concurrent first-time onboarding submissions for the same account.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user_id::text, 0));

  -- A retry, double-click or concurrent submit returns the first workspace
  -- rather than creating multiple workspaces for this single-workspace MVP.
  select wm.workspace_id into v_workspace_id
  from public.commerce_workspace_members wm
  where wm.user_id = v_user_id
  order by wm.created_at asc, wm.workspace_id asc
  limit 1;

  if v_workspace_id is not null then
    return v_workspace_id;
  end if;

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
  values (v_workspace_id, v_user_id, 'workspace.created', 'workspace', jsonb_build_object('slug', p_slug));

  return v_workspace_id;
end;
$$;

revoke all on function commerce_private.create_commerce_workspace_for_current_user(text,text,text) from public, anon;
grant execute on function commerce_private.create_commerce_workspace_for_current_user(text,text,text) to authenticated;

create or replace function commerce_private.update_commerce_product_internal(
  p_workspace_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_title text,
  p_description text,
  p_status text,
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
begin
  if v_user_id is null or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']) then
    raise exception 'Not permitted to manage this catalogue' using errcode = '42501';
  end if;

  if p_title is null or char_length(btrim(p_title)) not between 1 and 200
    or p_status is null or p_status not in ('draft','active','archived')
    or p_price_minor is null or p_price_minor < 0
    or (p_sku is not null and char_length(btrim(p_sku)) > 80)
    or (p_description is not null and char_length(p_description) > 5000) then
    raise exception 'Invalid product details' using errcode = '22023';
  end if;

  update public.commerce_products p
  set title = btrim(p_title),
      description = nullif(btrim(coalesce(p_description,'')), ''),
      status = p_status,
      updated_at = now()
  where p.id = p_product_id and p.workspace_id = p_workspace_id;

  if not found then
    raise exception 'Product not found in this workspace' using errcode = '23503';
  end if;

  update public.commerce_product_variants pv
  set sku = nullif(btrim(coalesce(p_sku,'')), ''),
      price_minor = p_price_minor
  where pv.id = p_variant_id
    and pv.product_id = p_product_id
    and pv.workspace_id = p_workspace_id;

  if not found then
    raise exception 'Product variant not found in this workspace' using errcode = '23503';
  end if;

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (
    p_workspace_id, v_user_id, 'product.updated', 'product', p_product_id,
    jsonb_build_object('status',p_status,'variant_id',p_variant_id,'price_minor',p_price_minor)
  );

  return true;
end;
$$;

revoke all on function commerce_private.update_commerce_product_internal(uuid,uuid,uuid,text,text,text,text,bigint) from public, anon;
grant execute on function commerce_private.update_commerce_product_internal(uuid,uuid,uuid,text,text,text,text,bigint) to authenticated;

create or replace function public.update_commerce_product(
  p_workspace_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_title text,
  p_description text,
  p_status text,
  p_sku text,
  p_price_minor bigint
)
returns boolean
language sql
set search_path = ''
as $$
  select commerce_private.update_commerce_product_internal(
    p_workspace_id,p_product_id,p_variant_id,p_title,p_description,p_status,p_sku,p_price_minor
  );
$$;

revoke all on function public.update_commerce_product(uuid,uuid,uuid,text,text,text,text,bigint) from public, anon;
grant execute on function public.update_commerce_product(uuid,uuid,uuid,text,text,text,text,bigint) to authenticated;
