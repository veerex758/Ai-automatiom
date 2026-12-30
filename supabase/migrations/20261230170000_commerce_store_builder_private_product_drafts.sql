-- Private AI Store Builder product drafts.
-- This RPC creates only a draft product with merchant-confirmed commercial fields.
-- It never activates a product or changes an existing product, inventory, payment, or store setting.

alter table public.commerce_products
  add column if not exists store_builder_store_id uuid references public.commerce_stores(id) on delete set null;


create or replace function commerce_private.create_store_builder_product_draft_internal(
  p_workspace_id uuid,
  p_store_id uuid,
  p_product_id uuid,
  p_title text,
  p_variant_title text,
  p_description text,
  p_category text,
  p_tags text[],
  p_sku text,
  p_price_minor bigint,
  p_cost_minor bigint,
  p_initial_stock integer,
  p_location_id uuid,
  p_media_object_path text
)
returns jsonb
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
  if v_user_id is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin']::text[]
  ) then
    raise exception 'Only workspace owners and admins can create Store Builder product drafts'
      using errcode = '42501';
  end if;

  if p_workspace_id is null or p_store_id is null or p_product_id is null
    or p_title is null or char_length(btrim(p_title)) not between 1 and 200
    or p_variant_title is null or char_length(btrim(p_variant_title)) not between 1 and 120
    or p_description is null or char_length(btrim(p_description)) not between 20 and 5000
    or p_price_minor is null or p_price_minor < 0
    or p_cost_minor is null or p_cost_minor < 0
    or p_initial_stock is null or p_initial_stock < 0
    or p_location_id is null
    or (p_sku is not null and char_length(btrim(p_sku)) > 80)
    or (p_category is not null and (
      p_category <> btrim(p_category)
      or char_length(p_category) not between 1 and 80
      or p_category !~ '^[[:alnum:]][[:alnum:] &/_-]*$'
    ))
    or not commerce_private.valid_commerce_product_tags(coalesce(p_tags, '{}'::text[]))
  then
    raise exception 'Invalid AI product draft details'
      using errcode = '22023';
  end if;

  if p_media_object_path is not null and p_media_object_path !~ (
    '^' || p_workspace_id::text || '/' || p_product_id::text || '/' || '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' || '/'
    || '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' || '\.(jpg|png|webp)$'
  ) then
    raise exception 'Invalid private product media path'
      using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.commerce_stores s
    where s.id = p_store_id and s.workspace_id = p_workspace_id
  ) then
    raise exception 'Store does not belong to this workspace'
      using errcode = '23503';
  end if;

  if not exists (
    select 1 from public.commerce_inventory_locations l
    where l.id = p_location_id and l.workspace_id = p_workspace_id
  ) then
    raise exception 'Inventory location does not belong to this workspace'
      using errcode = '23503';
  end if;

  select w.default_currency::char(3)
    into v_currency
  from public.commerce_workspaces w
  where w.id = p_workspace_id;
  if not found then
    raise exception 'Workspace not found' using errcode = '23503';
  end if;

  insert into public.commerce_products(
    id, workspace_id, store_builder_store_id, title, description, status, category, tags, media_object_path
  )
  values (
    p_product_id, p_workspace_id, p_store_id, btrim(p_title), btrim(p_description), 'draft',
    nullif(btrim(coalesce(p_category, '')), ''),
    coalesce(p_tags, '{}'::text[]),
    p_media_object_path
  )
  returning id into v_product_id;

  insert into public.commerce_product_variants(
    workspace_id, product_id, sku, title, price_minor, currency, cost_minor
  )
  values (
    p_workspace_id, v_product_id, nullif(btrim(coalesce(p_sku, '')), ''),
    btrim(p_variant_title), p_price_minor, v_currency, p_cost_minor
  )
  returning id into v_variant_id;

  insert into public.commerce_inventory_levels(
    workspace_id, variant_id, location_id, quantity_on_hand, quantity_reserved
  )
  values (p_workspace_id, v_variant_id, p_location_id, p_initial_stock, 0);

  if p_initial_stock > 0 then
    insert into public.commerce_inventory_adjustments(
      workspace_id, variant_id, location_id, delta, reason, actor_user_id
    )
    values (
      p_workspace_id, v_variant_id, p_location_id, p_initial_stock,
      'Merchant-confirmed opening stock for AI-assisted draft product', v_user_id
    );
  end if;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  )
  values (
    p_workspace_id, v_user_id, 'product.ai_draft_created', 'product', v_product_id,
    jsonb_build_object(
      'store_id', p_store_id,
      'variant_id', v_variant_id,
      'status', 'draft',
      'opening_stock', p_initial_stock,
      'location_id', p_location_id,
      'has_media', p_media_object_path is not null
    )
  );

  return jsonb_build_object(
    'product_id', v_product_id,
    'variant_id', v_variant_id,
    'status', 'draft',
    'currency', v_currency
  );
end;
$$;

revoke all on function commerce_private.create_store_builder_product_draft_internal(
  uuid,uuid,uuid,text,text,text,text,text[],text,bigint,bigint,integer,uuid,text
) from public, anon, service_role;
grant usage on schema commerce_private to authenticated;
grant execute on function commerce_private.create_store_builder_product_draft_internal(
  uuid,uuid,uuid,text,text,text,text,text[],text,bigint,bigint,integer,uuid,text
) to authenticated;

create or replace function public.create_commerce_store_builder_product_draft(
  p_workspace_id uuid,
  p_store_id uuid,
  p_product_id uuid,
  p_title text,
  p_variant_title text,
  p_description text,
  p_category text,
  p_tags text[],
  p_sku text,
  p_price_minor bigint,
  p_cost_minor bigint,
  p_initial_stock integer,
  p_location_id uuid,
  p_media_object_path text
)
returns jsonb
language sql
set search_path = ''
as $$
  select commerce_private.create_store_builder_product_draft_internal(
    p_workspace_id, p_store_id, p_product_id, p_title, p_variant_title, p_description, p_category, p_tags,
    p_sku, p_price_minor, p_cost_minor, p_initial_stock, p_location_id, p_media_object_path
  );
$$;

revoke all on function public.create_commerce_store_builder_product_draft(
  uuid,uuid,uuid,text,text,text,text,text[],text,bigint,bigint,integer,uuid,text
) from public, anon;
grant execute on function public.create_commerce_store_builder_product_draft(
  uuid,uuid,uuid,text,text,text,text,text[],text,bigint,bigint,integer,uuid,text
) to authenticated;
