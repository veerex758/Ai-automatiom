begin;

insert into auth.users(
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
)
values(
  'b2600000-0000-4000-8000-000000000001',
  'authenticated','authenticated','store-builder-draft@example.invalid','',now(),
  '{"provider":"email","providers":["email"]}','{}',now(),now()
)
on conflict(id) do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub','b2600000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config(
  'request.jwt.claims',
  '{"sub":"b2600000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',
  true
);

do $$
declare
  v_workspace_id uuid;
  v_store_id uuid;
  v_location_id uuid;
  v_product_id uuid := 'b2600000-0000-4000-8000-000000000101';
  v_invalid_product_id uuid := 'b2600000-0000-4000-8000-000000000102';
  v_media_path text;
  v_result jsonb;
  v_status text;
  v_store_builder_store_id uuid;
  v_saved_media_path text;
  v_variant_id uuid;
  v_variant_count integer;
  v_stock integer;
  v_reserved integer;
  v_adjustment_count integer;
  v_audit_count integer;
  v_invalid_path_rejected boolean := false;
begin
  if not has_function_privilege(
    'authenticated',
    'public.create_commerce_store_builder_product_draft(uuid,uuid,uuid,text,text,text,text,text[],text,bigint,bigint,integer,uuid,text)',
    'execute'
  ) then
    raise exception 'Authenticated workspace owners must be able to create Store Builder product drafts';
  end if;
  if has_function_privilege(
    'anon',
    'public.create_commerce_store_builder_product_draft(uuid,uuid,uuid,text,text,text,text,text[],text,bigint,bigint,integer,uuid,text)',
    'execute'
  ) then
    raise exception 'Anonymous users must not create Store Builder product drafts';
  end if;

  v_workspace_id := public.create_commerce_workspace(
    'Store Builder draft test',
    'store-builder-draft-test',
    'NGN'
  );

  select id into v_store_id
  from public.commerce_stores
  where workspace_id = v_workspace_id and slug = 'main'
  limit 1;

  select id into v_location_id
  from public.commerce_inventory_locations
  where workspace_id = v_workspace_id and name = 'Main location'
  limit 1;

  if v_store_id is null or v_location_id is null then
    raise exception 'Workspace onboarding must create the starter store and inventory location';
  end if;

  -- The existing private-media contract is workspace/product/filename-uuid.ext.
  v_media_path := v_workspace_id::text || '/' || v_product_id::text
    || '/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png';

  v_result := public.create_commerce_store_builder_product_draft(
    v_workspace_id,
    v_store_id,
    v_product_id,
    'AI Draft Product',
    'Standard pack',
    'A product draft prepared for review. Confirm the product details before saving.',
    'Accessories',
    array['e2e','private draft']::text[],
    'AIDRAFT-STORE-BUILDER-001',
    1250000,
    450000,
    7,
    v_location_id,
    v_media_path
  );

  if v_result ->> 'product_id' is distinct from v_product_id::text
    or v_result ->> 'status' is distinct from 'draft'
    or nullif(v_result ->> 'variant_id','') is null
    or v_result ->> 'currency' is distinct from 'NGN' then
    raise exception 'Store Builder draft RPC returned an invalid confirmation: %', v_result;
  end if;

  v_variant_id := (v_result ->> 'variant_id')::uuid;

  select status, store_builder_store_id, media_object_path
    into v_status, v_store_builder_store_id, v_saved_media_path
  from public.commerce_products
  where id = v_product_id and workspace_id = v_workspace_id;

  if v_status is distinct from 'draft'
    or v_store_builder_store_id is distinct from v_store_id
    or v_saved_media_path is distinct from v_media_path then
    raise exception 'Store Builder product must remain a private draft linked to its store and media';
  end if;

  select count(*) into v_variant_count
  from public.commerce_product_variants
  where id = v_variant_id
    and product_id = v_product_id
    and workspace_id = v_workspace_id
    and sku = 'AIDRAFT-STORE-BUILDER-001'
    and title = 'Standard pack'
    and price_minor = 1250000
    and cost_minor = 450000
    and currency = 'NGN';

  if v_variant_count <> 1 then
    raise exception 'Store Builder draft must create the reviewed variant price, cost, SKU and currency';
  end if;

  select quantity_on_hand, quantity_reserved
    into v_stock, v_reserved
  from public.commerce_inventory_levels
  where workspace_id = v_workspace_id
    and variant_id = v_variant_id
    and location_id = v_location_id;

  if v_stock is distinct from 7 or v_reserved is distinct from 0 then
    raise exception 'Store Builder draft must persist the merchant-confirmed opening stock';
  end if;

  select count(*) into v_adjustment_count
  from public.commerce_inventory_adjustments
  where workspace_id = v_workspace_id
    and variant_id = v_variant_id
    and location_id = v_location_id
    and delta = 7
    and actor_user_id = auth.uid();

  if v_adjustment_count <> 1 then
    raise exception 'Store Builder opening stock must have one inventory ledger adjustment';
  end if;

  select count(*) into v_audit_count
  from public.commerce_audit_logs
  where workspace_id = v_workspace_id
    and actor_user_id = auth.uid()
    and action = 'product.ai_draft_created'
    and entity_type = 'product'
    and entity_id = v_product_id
    and metadata ->> 'store_id' = v_store_id::text
    and metadata ->> 'status' = 'draft'
    and metadata ->> 'has_media' = 'true';

  if v_audit_count <> 1 then
    raise exception 'Store Builder draft creation must emit one scoped audit event';
  end if;

  -- A nested UUID directory is not part of the private product-media contract.
  begin
    perform public.create_commerce_store_builder_product_draft(
      v_workspace_id,
      v_store_id,
      v_invalid_product_id,
      'Invalid media path product',
      'Standard pack',
      'A product draft that must be rejected because its media path is invalid.',
      'Accessories',
      array['e2e']::text[],
      'AIDRAFT-STORE-BUILDER-INVALID',
      10000,
      5000,
      0,
      v_location_id,
      v_workspace_id::text || '/' || v_invalid_product_id::text
        || '/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/cccccccc-cccc-4ccc-8ccc-cccccccccccc.png'
    );
  exception
    when invalid_parameter_value then
      v_invalid_path_rejected := true;
  end;

  if not v_invalid_path_rejected then
    raise exception 'Store Builder RPC accepted an invalid nested media path';
  end if;

  if exists (
    select 1 from public.commerce_products
    where id = v_invalid_product_id and workspace_id = v_workspace_id
  ) then
    raise exception 'Rejected media path must not leave a product draft behind';
  end if;
end;
$$;

reset role;
rollback;
