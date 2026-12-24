begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
 ('fa190000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-ai-expanded-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('fa190000-0000-4000-8000-000000000002','authenticated','authenticated','commerce-ai-expanded-manager@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('fa190000-0000-4000-8000-000000000101','AI Expanded Test','ai-expanded-test','fa190000-0000-4000-8000-000000000001','NGN');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
 ('fa190000-0000-4000-8000-000000000101','fa190000-0000-4000-8000-000000000001','owner'),
 ('fa190000-0000-4000-8000-000000000101','fa190000-0000-4000-8000-000000000002','manager');

insert into public.commerce_inventory_locations(id,workspace_id,name)
values ('fa190000-0000-4000-8000-000000000401','fa190000-0000-4000-8000-000000000101','Main');

insert into public.commerce_stores(id,workspace_id,name,slug,status)
values ('fa190000-0000-4000-8000-000000000301','fa190000-0000-4000-8000-000000000101','Test Store','test-store','active');

insert into public.commerce_product_categories(id,workspace_id,name,slug,description,sort_order,is_active)
values ('fa190000-0000-4000-8000-000000000402','fa190000-0000-4000-8000-000000000101','General','general',null,10,true);

insert into public.commerce_products(id,workspace_id,title,description,status)
values ('fa190000-0000-4000-8000-000000000501','fa190000-0000-4000-8000-000000000101','Existing Shirt',null,'active');

insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values ('fa190000-0000-4000-8000-000000000601','fa190000-0000-4000-8000-000000000101','fa190000-0000-4000-8000-000000000501','SHIRT-OLD','Default',10000,'NGN');

insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values ('fa190000-0000-4000-8000-000000000101','fa190000-0000-4000-8000-000000000601','fa190000-0000-4000-8000-000000000401',8,2);

set local role authenticated;
select set_config('request.jwt.claim.sub','fa190000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"fa190000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_create uuid;
  v_update uuid;
  v_reorder uuid;
  v_stale_price uuid;
  v_category_create uuid;
  v_category_update uuid;
  v_category_assign uuid;
  v_delivery_rate uuid;
  v_product_id uuid;
  v_variant_id uuid;
  v_result jsonb;
  v_failed boolean := false;
begin
  begin
    perform public.request_commerce_ai_action_approval(
      'fa190000-0000-4000-8000-000000000101',
      'variant_price_update',
      jsonb_build_object(
        'variant_id','fa190000-0000-4000-8000-000000000601',
        'expected_price_minor',9999,
        'price_minor',15000,
        'reason','Supplier cost review'
      ),
      'Reject this proposal because the current price snapshot is wrong.',
      'fa190000-0000-4000-8000-000000000799'
    );
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Stale price snapshot was accepted during proposal creation'; end if;

  v_failed := false;
  begin
    perform public.request_commerce_ai_action_approval(
      'fa190000-0000-4000-8000-000000000101',
      'product_update',
      jsonb_build_object(
        'product_id','fa190000-0000-4000-8000-000000000501',
        'variant_id','fa190000-0000-4000-8000-000000000601',
        'expected_title','Wrong existing title',
        'expected_description',null,
        'expected_status','active',
        'expected_sku','SHIRT-OLD',
        'expected_price_minor',10000,
        'expected_category_id',null,
        'title','New title',
        'description',null,
        'status','active',
        'sku','SHIRT-OLD',
        'price_minor',10000,
        'category_id',null
      ),
      'Reject this proposal because the product snapshot is stale.',
      'fa190000-0000-4000-8000-000000000798'
    );
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Stale product snapshot was accepted during proposal creation'; end if;

  v_create := public.request_commerce_ai_action_approval(
    'fa190000-0000-4000-8000-000000000101',
    'product_create',
    jsonb_build_object(
      'title','New Cotton Shirt',
      'description','A practical cotton shirt for everyday wear.',
      'sku','SHIRT-NEW',
      'price_minor',125000,
      'initial_stock',6,
      'location_id','fa190000-0000-4000-8000-000000000401',
      'status','draft',
      'category_id',null
    ),
    'Create the merchant-requested draft listing and its opening stock.',
    'fa190000-0000-4000-8000-000000000701'
  );

  v_update := public.request_commerce_ai_action_approval(
    'fa190000-0000-4000-8000-000000000101',
    'product_update',
    jsonb_build_object(
      'product_id','fa190000-0000-4000-8000-000000000501',
      'variant_id','fa190000-0000-4000-8000-000000000601',
      'expected_title','Existing Shirt',
      'expected_description',null,
      'expected_status','active',
      'expected_sku','SHIRT-OLD',
      'expected_price_minor',10000,
      'expected_category_id',null,
      'title','Everyday Cotton Shirt',
      'description','An updated everyday cotton shirt description.',
      'status','active',
      'sku','SHIRT-NEW-001',
      'price_minor',12000,
      'category_id',null
    ),
    'Update the product title, description, SKU and price exactly as requested.',
    'fa190000-0000-4000-8000-000000000702'
  );

  v_reorder := public.request_commerce_ai_action_approval(
    'fa190000-0000-4000-8000-000000000101',
    'inventory_reorder_rule_upsert',
    jsonb_build_object(
      'variant_id','fa190000-0000-4000-8000-000000000601',
      'location_id','fa190000-0000-4000-8000-000000000401',
      'reorder_point',5,
      'target_quantity',20,
      'lead_time_days',7,
      'preferred_supplier_name','Northstar Supplies',
      'is_active',true,
      'expected_rule',null
    ),
    'Create the replenishment rule for the existing variant at Main.',
    'fa190000-0000-4000-8000-000000000703'
  );

  v_category_create := public.request_commerce_ai_action_approval(
    'fa190000-0000-4000-8000-000000000101',
    'category_create',
    jsonb_build_object(
      'name','Accessories',
      'slug','accessories',
      'parent_id',null,
      'description','Accessories and add-ons.',
      'sort_order',20
    ),
    'Create the requested Accessories category in the workspace taxonomy.',
    'fa190000-0000-4000-8000-000000000705'
  );

  v_category_update := public.request_commerce_ai_action_approval(
    'fa190000-0000-4000-8000-000000000101',
    'category_update',
    jsonb_build_object(
      'category_id','fa190000-0000-4000-8000-000000000402',
      'expected_category',jsonb_build_object(
        'name','General','slug','general','parent_id',null,'description',null,'sort_order',10,'is_active',true
      ),
      'name','Apparel',
      'slug','apparel',
      'parent_id',null,
      'description','Clothing and apparel.',
      'sort_order',10,
      'is_active',true
    ),
    'Rename the General category to Apparel with its reviewed category details.',
    'fa190000-0000-4000-8000-000000000706'
  );

  v_category_assign := public.request_commerce_ai_action_approval(
    'fa190000-0000-4000-8000-000000000101',
    'product_category_assign',
    jsonb_build_object(
      'product_id','fa190000-0000-4000-8000-000000000501',
      'expected_category_id',null,
      'category_id','fa190000-0000-4000-8000-000000000402'
    ),
    'Assign the existing shirt product to the Apparel catalogue category.',
    'fa190000-0000-4000-8000-000000000707'
  );

  v_delivery_rate := public.request_commerce_ai_action_approval(
    'fa190000-0000-4000-8000-000000000101',
    'delivery_rate_upsert',
    jsonb_build_object(
      'store_id','fa190000-0000-4000-8000-000000000301',
      'state','LAGOS',
      'delivery_fee_minor',185000,
      'estimated_days_min',2,
      'estimated_days_max',4,
      'is_active',true,
      'expected_rate',null
    ),
    'Set the approved Lagos delivery charge and two-to-four-day delivery estimate.',
    'fa190000-0000-4000-8000-000000000708'
  );

  v_stale_price := public.request_commerce_ai_action_approval(
    'fa190000-0000-4000-8000-000000000101',
    'variant_price_update',
    jsonb_build_object(
      'variant_id','fa190000-0000-4000-8000-000000000601',
      'expected_price_minor',10000,
      'price_minor',15000,
      'reason','Supplier cost review'
    ),
    'Raise the variant price after the supplier cost review.',
    'fa190000-0000-4000-8000-000000000704'
  );

  if (select count(*) from public.commerce_ai_action_approvals
      where workspace_id='fa190000-0000-4000-8000-000000000101' and status='pending') <> 8 then
    raise exception 'Expanded actions were not saved as pending approvals';
  end if;

  perform set_config('request.jwt.claim.sub','fa190000-0000-4000-8000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"fa190000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

  v_result := public.decide_commerce_ai_action_approval('fa190000-0000-4000-8000-000000000101',v_category_create,'approve');
  if v_result->>'status' <> 'approved'
    or not exists (select 1 from public.commerce_product_categories
      where workspace_id='fa190000-0000-4000-8000-000000000101'
        and slug='accessories' and name='Accessories') then
    raise exception 'Approved category creation did not use Commerce taxonomy validation';
  end if;

  v_result := public.decide_commerce_ai_action_approval('fa190000-0000-4000-8000-000000000101',v_category_update,'approve');
  if v_result->>'status' <> 'approved'
    or not exists (select 1 from public.commerce_product_categories
      where id='fa190000-0000-4000-8000-000000000402'
        and name='Apparel' and slug='apparel') then
    raise exception 'Approved category update did not use Commerce taxonomy validation';
  end if;

  v_result := public.decide_commerce_ai_action_approval('fa190000-0000-4000-8000-000000000101',v_create,'approve');
  if v_result->>'status' <> 'approved' then raise exception 'Product creation did not execute after owner approval'; end if;
  v_product_id := (v_result->'result'->>'product_id')::uuid;
  v_variant_id := (v_result->'result'->>'variant_id')::uuid;
  if not exists (select 1 from public.commerce_products where id=v_product_id and status='draft') then
    raise exception 'Approved product was not created as a private draft listing';
  end if;
  if not exists (select 1 from public.commerce_inventory_levels
    where workspace_id='fa190000-0000-4000-8000-000000000101'
      and variant_id=v_variant_id and location_id='fa190000-0000-4000-8000-000000000401'
      and quantity_on_hand=6 and quantity_reserved=0) then
    raise exception 'Approved product opening stock was not created correctly';
  end if;

  v_result := public.decide_commerce_ai_action_approval('fa190000-0000-4000-8000-000000000101',v_update,'approve');
  if v_result->>'status' <> 'approved'
    or not exists (select 1 from public.commerce_products
      where id='fa190000-0000-4000-8000-000000000501'
        and title='Everyday Cotton Shirt' and status='active'
        and description='An updated everyday cotton shirt description.')
    or not exists (select 1 from public.commerce_product_variants
      where id='fa190000-0000-4000-8000-000000000601'
        and sku='SHIRT-NEW-001' and price_minor=12000) then
    raise exception 'Approved full product update did not use Commerce product validation';
  end if;

  v_result := public.decide_commerce_ai_action_approval('fa190000-0000-4000-8000-000000000101',v_category_assign,'approve');
  if v_result->>'status' <> 'approved'
    or not exists (select 1 from public.commerce_products
      where id='fa190000-0000-4000-8000-000000000501'
        and category_id='fa190000-0000-4000-8000-000000000402' and category='Apparel') then
    raise exception 'Approved product category assignment did not use Commerce taxonomy validation';
  end if;

  v_result := public.decide_commerce_ai_action_approval('fa190000-0000-4000-8000-000000000101',v_reorder,'approve');
  if v_result->>'status' <> 'approved'
    or not exists (select 1 from public.commerce_inventory_reorder_rules
      where workspace_id='fa190000-0000-4000-8000-000000000101'
        and variant_id='fa190000-0000-4000-8000-000000000601'
        and location_id='fa190000-0000-4000-8000-000000000401'
        and reorder_point=5 and target_quantity=20 and lead_time_days=7
        and preferred_supplier_name='Northstar Supplies' and is_active) then
    raise exception 'Approved replenishment rule did not use Commerce reorder-rule validation';
  end if;

  v_result := public.decide_commerce_ai_action_approval('fa190000-0000-4000-8000-000000000101',v_delivery_rate,'approve');
  if v_result->>'status' <> 'approved'
    or not exists (select 1 from public.commerce_store_delivery_rates
      where workspace_id='fa190000-0000-4000-8000-000000000101'
        and store_id='fa190000-0000-4000-8000-000000000301'
        and state='LAGOS' and delivery_fee_minor=185000
        and estimated_days_min=2 and estimated_days_max=4 and is_active) then
    raise exception 'Approved delivery-rate change did not use Commerce delivery validation';
  end if;

  perform public.update_commerce_product(
    'fa190000-0000-4000-8000-000000000101',
    'fa190000-0000-4000-8000-000000000501',
    'fa190000-0000-4000-8000-000000000601',
    'Everyday Cotton Shirt','An updated everyday cotton shirt description.',
    'active','SHIRT-NEW-001',13000
  );
  begin
    perform public.decide_commerce_ai_action_approval(
      'fa190000-0000-4000-8000-000000000101',v_stale_price,'approve'
    );
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Stale price proposal unexpectedly overwrote a newer price'; end if;
  if (select price_minor from public.commerce_product_variants where id='fa190000-0000-4000-8000-000000000601') <> 13000 then
    raise exception 'Stale proposal changed the latest product price';
  end if;
  if not exists (select 1 from public.commerce_ai_action_approvals
    where id=v_stale_price and status='pending' and executed_at is null) then
    raise exception 'Stale proposal should remain pending for rejection or fresh review';
  end if;
end;
$$;

reset role;

rollback;
