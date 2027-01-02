-- Create catalogue products, default variants, cost/taxonomy and opening stock in one transaction.
-- All persisted product fields are committed together; any constraint, stock-ledger,
-- audit or plan-limit failure rolls the complete creation back.

create or replace function commerce_private.create_commerce_product_atomic_internal(
  p_workspace_id uuid,
  p_title text,
  p_description text,
  p_sku text,
  p_price_minor bigint,
  p_cost_minor bigint,
  p_initial_stock integer,
  p_location_id uuid,
  p_category text,
  p_tags text[],
  p_category_id uuid,
  p_shipping_weight_kg numeric,
  p_status text,
  p_store_builder_store_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_currency char(3);
  v_product_id uuid;
  v_variant_id uuid;
  v_role text;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select wm.role into v_role
  from public.commerce_workspace_members wm
  where wm.workspace_id = p_workspace_id and wm.user_id = v_actor
  limit 1;

  if v_role is null or v_role not in ('owner','admin','manager') then
    raise exception 'Not permitted to manage this catalogue' using errcode = '42501';
  end if;

  if p_workspace_id is null
    or p_title is null or char_length(btrim(p_title)) not between 1 and 200
    or (p_description is not null and char_length(p_description) > 5000)
    or (p_sku is not null and char_length(btrim(p_sku)) > 80)
    or p_price_minor is null or p_price_minor < 0
    or p_cost_minor is null or p_cost_minor < 0
    or p_initial_stock is null or p_initial_stock < 0
    or p_initial_stock > 2147483647
    or p_location_id is null
    or p_status not in ('active','draft')
    or (p_category is not null and (
      p_category <> btrim(p_category)
      or char_length(p_category) not between 1 and 80
      or p_category !~ '^[[:alnum:]][[:alnum:] &/_-]*$'
    ))
    or not commerce_private.valid_commerce_product_tags(coalesce(p_tags, '{}'::text[]))
    or (p_shipping_weight_kg is not null and (
      p_shipping_weight_kg < 0.001 or p_shipping_weight_kg > 1000
    )) then
    raise exception 'Invalid product details' using errcode = '22023';
  end if;

  if p_store_builder_store_id is not null then
    if p_status <> 'draft' or v_role not in ('owner','admin') then
      raise exception 'Only owners and admins can create Store Builder product drafts' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.commerce_stores s
      where s.id = p_store_builder_store_id and s.workspace_id = p_workspace_id
    ) then
      raise exception 'Store does not belong to this workspace' using errcode = '23503';
    end if;
  end if;

  select w.default_currency::char(3) into v_currency
  from public.commerce_workspaces w
  where w.id = p_workspace_id;
  if not found then
    raise exception 'Workspace not found' using errcode = '23503';
  end if;

  if not exists (
    select 1 from public.commerce_inventory_locations l
    where l.id = p_location_id and l.workspace_id = p_workspace_id
  ) then
    raise exception 'Stock location does not belong to this workspace' using errcode = '23503';
  end if;

  if p_category_id is not null and not exists (
    select 1 from public.commerce_product_categories c
    where c.id = p_category_id and c.workspace_id = p_workspace_id and c.is_active
  ) then
    raise exception 'Category must be active and belong to this workspace' using errcode = '23503';
  end if;

  insert into public.commerce_products(
    workspace_id,title,description,status,category,tags,category_id,store_builder_store_id
  )
  values (
    p_workspace_id,
    btrim(p_title),
    nullif(btrim(coalesce(p_description,'')), ''),
    p_status,
    nullif(btrim(coalesce(p_category,'')), ''),
    coalesce(p_tags, '{}'::text[]),
    p_category_id,
    p_store_builder_store_id
  )
  returning id into v_product_id;

  insert into public.commerce_product_variants(
    workspace_id,product_id,sku,title,price_minor,currency,cost_minor,shipping_weight_kg
  )
  values (
    p_workspace_id,
    v_product_id,
    nullif(btrim(coalesce(p_sku,'')), ''),
    'Default',
    p_price_minor,
    v_currency,
    p_cost_minor,
    p_shipping_weight_kg
  )
  returning id into v_variant_id;

  insert into public.commerce_inventory_levels(
    workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved
  )
  values (p_workspace_id,v_variant_id,p_location_id,p_initial_stock,0);

  if p_initial_stock > 0 then
    insert into public.commerce_inventory_adjustments(
      workspace_id,variant_id,location_id,delta,reason,actor_user_id
    )
    values (
      p_workspace_id,v_variant_id,p_location_id,p_initial_stock,
      'Opening stock for newly created product',v_actor
    );
  end if;

  insert into public.commerce_audit_logs(
    workspace_id,actor_user_id,action,entity_type,entity_id,metadata
  )
  values (
    p_workspace_id,v_actor,
    case when p_status='draft' then 'product.created_draft' else 'product.created' end,
    'product',v_product_id,
    jsonb_build_object(
      'variant_id',v_variant_id,
      'status',p_status,
      'price_minor',p_price_minor,
      'cost_minor',p_cost_minor,
      'opening_stock',p_initial_stock,
      'location_id',p_location_id,
      'category_id',p_category_id,
      'store_builder_store_id',p_store_builder_store_id
    )
  );

  return v_product_id;
end;
$$;

revoke all on function commerce_private.create_commerce_product_atomic_internal(
  uuid,text,text,text,bigint,bigint,integer,uuid,text,text[],uuid,numeric,text,uuid
) from public,anon,service_role;
grant usage on schema commerce_private to authenticated;
grant execute on function commerce_private.create_commerce_product_atomic_internal(
  uuid,text,text,text,bigint,bigint,integer,uuid,text,text[],uuid,numeric,text,uuid
) to authenticated;

create or replace function public.create_commerce_product_atomic(
  p_workspace_id uuid,
  p_title text,
  p_description text,
  p_sku text,
  p_price_minor bigint,
  p_cost_minor bigint,
  p_initial_stock integer,
  p_location_id uuid,
  p_category text,
  p_tags text[],
  p_category_id uuid,
  p_shipping_weight_kg numeric,
  p_status text,
  p_store_builder_store_id uuid default null
)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select commerce_private.create_commerce_product_atomic_internal(
    p_workspace_id,p_title,p_description,p_sku,p_price_minor,p_cost_minor,
    p_initial_stock,p_location_id,p_category,p_tags,p_category_id,
    p_shipping_weight_kg,p_status,p_store_builder_store_id
  );
$$;
revoke all on function public.create_commerce_product_atomic(
  uuid,text,text,text,bigint,bigint,integer,uuid,text,text[],uuid,numeric,text,uuid
) from public,anon;
grant execute on function public.create_commerce_product_atomic(
  uuid,text,text,text,bigint,bigint,integer,uuid,text,text[],uuid,numeric,text,uuid
) to authenticated;
