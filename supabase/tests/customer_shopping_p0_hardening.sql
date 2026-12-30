-- P0 customer shopping hardening: catalogue hierarchy, filters, unavailable policy and public projections.
-- Disposable CI database only.
begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values('fa291000-0000-4000-8000-000000000001','authenticated','authenticated','p0-shop-owner@example.invalid','',now(),
  '{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict(id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values('fa291000-0000-4000-8000-000000000101','P0 Shopping Test','p0-shopping-test','fa291000-0000-4000-8000-000000000001','NGN')
on conflict(id) do nothing;

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values('fa291000-0000-4000-8000-000000000101','fa291000-0000-4000-8000-000000000001','owner')
on conflict(workspace_id,user_id) do update set role=excluded.role;

insert into public.commerce_stores(id,workspace_id,name,slug,status,discovery_enabled)
values('fa291000-0000-4000-8000-000000000201','fa291000-0000-4000-8000-000000000101','P0 Shopping Store','main','active',true)
on conflict(id) do nothing;

insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values('fa291000-0000-4000-8000-000000000301','fa291000-0000-4000-8000-000000000101','online_store','Online Store','active')
on conflict(id) do nothing;

insert into public.commerce_inventory_locations(id,workspace_id,name)
values('fa291000-0000-4000-8000-000000000401','fa291000-0000-4000-8000-000000000101','Main')
on conflict(id) do nothing;

insert into public.commerce_product_categories(id,workspace_id,parent_id,name,slug,is_active)
values
  ('fa291000-0000-4000-8000-000000000501','fa291000-0000-4000-8000-000000000101',null,'Footwear','footwear',true),
  ('fa291000-0000-4000-8000-000000000502','fa291000-0000-4000-8000-000000000101','fa291000-0000-4000-8000-000000000501','Running Shoes','running-shoes',true)
on conflict(id) do nothing;

insert into public.commerce_products(id,workspace_id,title,description,status,category,category_id,tags)
values
  ('fa291000-0000-4000-8000-000000000601','fa291000-0000-4000-8000-000000000101',
   'Running Trainer','Lightweight everyday running shoe','active','Running Shoes','fa291000-0000-4000-8000-000000000502',array['running','trainer']),
  ('fa291000-0000-4000-8000-000000000602','fa291000-0000-4000-8000-000000000101',
   'Travel Bottle','Reusable stainless steel bottle','active','Accessories',null,array['travel','bottle'])
on conflict(id) do nothing;

insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values
  ('fa291000-0000-4000-8000-000000000701','fa291000-0000-4000-8000-000000000101',
   'fa291000-0000-4000-8000-000000000601','P0-RUN-01','Default',500000,'NGN'),
  ('fa291000-0000-4000-8000-000000000702','fa291000-0000-4000-8000-000000000101',
   'fa291000-0000-4000-8000-000000000602','P0-BOTTLE-01','Default',450000,'NGN')
on conflict(id) do nothing;

insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values
  ('fa291000-0000-4000-8000-000000000101','fa291000-0000-4000-8000-000000000701','fa291000-0000-4000-8000-000000000401',0,0),
  ('fa291000-0000-4000-8000-000000000101','fa291000-0000-4000-8000-000000000702','fa291000-0000-4000-8000-000000000401',6,0)
on conflict(variant_id,location_id) do update set quantity_on_hand=excluded.quantity_on_hand,quantity_reserved=excluded.quantity_reserved;

do $fn$
declare
  v_count integer;
  v_available boolean;
  v_tree_key text;
  v_parent_key text;
  v_public jsonb;
  v_slug text;
  v_result jsonb;
begin
  select public_slug into v_slug from public.commerce_products
  where id='fa291000-0000-4000-8000-000000000601';

  select count(*) into v_count
  from public.get_commerce_discovery_filtered_by_location(
    'Runing trainer','footwear','relevance',24,0,null,null,null,null,null,false
  )
  where product_id='fa291000-0000-4000-8000-000000000601';
  if v_count<>0 then raise exception 'Out-of-stock products were exposed while the merchant unavailable policy was disabled'; end if;

  select count(*) into v_count
  from public.get_commerce_discovery_filtered_by_location(
    null,'accessories','relevance',24,0,null,null,null,400000,500000,false
  )
  where product_id='fa291000-0000-4000-8000-000000000602';
  if v_count<>1 then raise exception 'Legacy catalogue categories or price filters were not preserved'; end if;

  select count(*) into v_count
  from public.get_commerce_discovery_filtered_by_location(
    null,'accessories','relevance',24,0,null,null,null,500001,null,false
  )
  where product_id='fa291000-0000-4000-8000-000000000602';
  if v_count<>0 then raise exception 'Minimum price filter admitted a product below the requested range'; end if;

  -- Category nodes are intentionally exposed only when they contain at
  -- least one merchant-visible product. Temporarily make the Footwear test
  -- variant available so the hierarchy assertion tests a visible category,
  -- then restore zero stock before the unavailable-product checks.
  update public.commerce_inventory_levels
  set quantity_on_hand=2
  where workspace_id='fa291000-0000-4000-8000-000000000101'
    and variant_id='fa291000-0000-4000-8000-000000000701';

  select category_key into v_tree_key
  from public.get_commerce_discovery_category_tree(200)
  where category_slug='footwear' and category_name='Footwear' and depth=0;
  if v_tree_key is null then raise exception 'Hierarchical root category was not returned'; end if;

  select parent_key into v_parent_key
  from public.get_commerce_discovery_category_tree(200)
  where category_slug='running-shoes' and category_name='Running Shoes';
  if v_parent_key is distinct from v_tree_key then raise exception 'Child category was not connected to its parent'; end if;

  select product_count into v_count
  from public.get_commerce_discovery_category_tree(200)
  where category_slug='footwear' and category_name='Footwear' and depth=0;
  if v_count<>1 then raise exception 'Parent category count did not include its descendant products'; end if;

  update public.commerce_inventory_levels
  set quantity_on_hand=0
  where workspace_id='fa291000-0000-4000-8000-000000000101'
    and variant_id='fa291000-0000-4000-8000-000000000701';

  update public.commerce_stores
  set discovery_show_unavailable=true
  where id='fa291000-0000-4000-8000-000000000201';

  select available into v_available
  from public.get_commerce_discovery_filtered_by_location(
    'Runing trainer','footwear','relevance',24,0,null,null,null,450000,550000,true
  )
  where product_id='fa291000-0000-4000-8000-000000000601';
  if v_available is distinct from false then raise exception 'Opted-in unavailable product was not labelled unavailable'; end if;

  select count(*) into v_count
  from public.get_commerce_discovery_filtered_by_location(
    null,'footwear','relevance',24,0,null,null,null,null,null,false
  )
  where product_id='fa291000-0000-4000-8000-000000000601';
  if v_count<>0 then raise exception 'Unavailable listing bypassed the explicit Include unavailable filter'; end if;

  select count(*) into v_count
  from public.get_commerce_discovery_filtered_by_location(
    null,'footwear','relevance',24,0,null,null,null,null,null,true
  )
  where product_id='fa291000-0000-4000-8000-000000000601';
  if v_count<>1 then raise exception 'Opted-in unavailable product was not returned by the availability filter'; end if;

  select count(*) into v_count
  from public.get_commerce_discovery_filtered_by_location(
    null,'accessories','relevance',24,0,null,null,'p0-shopping-test/main',null,null,false
  )
  where product_id='fa291000-0000-4000-8000-000000000602';
  if v_count<>1 then raise exception 'Merchant filter did not return the selected participating store'; end if;

  select count(*) into v_count
  from public.get_commerce_discovery_filtered_by_location(
    null,'accessories','relevance',24,0,null,null,'other-store/main',null,null,false
  );
  if v_count<>0 then raise exception 'Merchant filter leaked products from a different store'; end if;

    select count(*) into v_count
  from public.get_commerce_discovery_stores_by_location(null,null,null,24)
  where store_id='fa291000-0000-4000-8000-000000000201';
  if v_count<>1 then raise exception 'Store discovery count excluded its merchant-approved unavailable listings'; end if;

  v_result := public.create_guest_commerce_order_with_shipping_quote(
    'p0-shopping-test',
    'main',
    'P0 Test Customer',
    'p0-customer@example.invalid',
    '+2348012345678',
    jsonb_build_array(jsonb_build_object(
      'variant_id','fa291000-0000-4000-8000-000000000702',
      'quantity',1,
      'expected_price_minor',450001
    )),
    'p0-price-mismatch-0001',
    repeat('a',64),
    'paystack',
    'commerce_' || repeat('a',32),
    gen_random_uuid(),
    repeat('b',64),
    repeat('c',64),
    'test-courier',
    'test-service'
  );
  if v_result->>'error' is distinct from 'price_changed' then
    raise exception 'Atomic order boundary did not reject a stale expected catalogue price: %', v_result;
  end if;
  if exists (select 1 from public.commerce_orders where workspace_id='fa291000-0000-4000-8000-000000000101') then
    raise exception 'Stale-price checkout created an order';
  end if;
  if (select quantity_reserved from public.commerce_inventory_levels
      where variant_id='fa291000-0000-4000-8000-000000000702'
        and workspace_id='fa291000-0000-4000-8000-000000000101') <> 0 then
    raise exception 'Stale-price checkout reserved inventory';
  end if;

  v_public:=public.get_commerce_public_product('p0-shopping-test','main',v_slug);
  if v_public is null or coalesce((v_public->'product'->'variants'->0->>'in_stock')::boolean,true) is not false then
    raise exception 'Public product detail did not expose the approved unavailable status';
  end if;

  select commerce_private.get_public_variant_available_quantity(
    'fa291000-0000-4000-8000-000000000101',
    'fa291000-0000-4000-8000-000000000702'
  ) into v_count;
  if v_count<>6 then raise exception 'Shared public stock projection returned an incorrect in-stock quantity'; end if;

  v_result:=public.get_commerce_storefront('p0-shopping-test','main');
  if v_result is null then raise exception 'Public storefront projection was not returned'; end if;
  select (variant.value->>'available_quantity')::integer into v_count
  from jsonb_array_elements(v_result->'products') product(value)
  cross join jsonb_array_elements(product.value->'variants') variant(value)
  where variant.value->>'id'='fa291000-0000-4000-8000-000000000702';
  if v_count<>6 then raise exception 'Public storefront omitted live available quantity'; end if;
  if not (select product.value ? 'category_id' and product.value ? 'tags'
    from jsonb_array_elements(v_result->'products') product(value)
    where product.value->>'id'='fa291000-0000-4000-8000-000000000602') then
    raise exception 'Public storefront lost the category/tag product metadata';
  end if;
end;
$fn$;

reset role;
do $fn$
begin
  if not has_function_privilege('anon','public.get_commerce_discovery_filtered_by_location(text,text,text,integer,integer,text,text,text,bigint,bigint,boolean)','execute')
    or not has_function_privilege('authenticated','public.get_commerce_discovery_category_tree(integer)','execute') then
    raise exception 'Public discovery projections are not callable by the intended browser roles';
  end if;
  if has_table_privilege('anon','public.commerce_product_categories','select')
    or not (select relrowsecurity from pg_class where oid='public.commerce_product_categories'::regclass) then
    raise exception 'Public category browsing must remain projection-based and the merchant taxonomy table must retain RLS';
  end if;
end;
$fn$;

rollback;
