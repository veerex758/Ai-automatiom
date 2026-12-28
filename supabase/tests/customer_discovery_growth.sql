-- Phase 1/2 customer discovery, opt-in, share links, coupons and review privacy.
-- Disposable CI database only.
begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
  ('fa260000-0000-4000-8000-000000000001','authenticated','authenticated','growth-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('fa260000-0000-4000-8000-000000000002','authenticated','authenticated','growth-outsider@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict(id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values
  ('fa260000-0000-4000-8000-000000000101','Growth Test','growth-test','fa260000-0000-4000-8000-000000000001','NGN'),
  ('fa260000-0000-4000-8000-000000000102','Growth Other','growth-other','fa260000-0000-4000-8000-000000000002','NGN')
on conflict(id) do nothing;

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
  ('fa260000-0000-4000-8000-000000000101','fa260000-0000-4000-8000-000000000001','owner'),
  ('fa260000-0000-4000-8000-000000000102','fa260000-0000-4000-8000-000000000002','owner')
on conflict(workspace_id,user_id) do update set role=excluded.role;

insert into public.commerce_stores(id,workspace_id,name,slug,status)
values
  ('fa260000-0000-4000-8000-000000000201','fa260000-0000-4000-8000-000000000101','Growth Store','main','active'),
  ('fa260000-0000-4000-8000-000000000202','fa260000-0000-4000-8000-000000000102','Other Store','main','active')
on conflict(id) do nothing;

insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values
  ('fa260000-0000-4000-8000-000000000301','fa260000-0000-4000-8000-000000000101','online_store','Online Store','active'),
  ('fa260000-0000-4000-8000-000000000302','fa260000-0000-4000-8000-000000000102','online_store','Online Store','active')
on conflict(id) do nothing;

insert into public.commerce_inventory_locations(id,workspace_id,name)
values
  ('fa260000-0000-4000-8000-000000000401','fa260000-0000-4000-8000-000000000101','Main'),
  ('fa260000-0000-4000-8000-000000000402','fa260000-0000-4000-8000-000000000102','Main')
on conflict(id) do nothing;

insert into public.commerce_products(id,workspace_id,title,description,status,category)
values
  ('fa260000-0000-4000-8000-000000000501','fa260000-0000-4000-8000-000000000101','Growth Test Product','A product for discovery tests','active','Footwear'),
  ('fa260000-0000-4000-8000-000000000502','fa260000-0000-4000-8000-000000000102','Other Tenant Product','Must remain private','active','Footwear')
on conflict(id) do nothing;

insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values
  ('fa260000-0000-4000-8000-000000000601','fa260000-0000-4000-8000-000000000101','fa260000-0000-4000-8000-000000000501','GROWTH-001','Default',100000,'NGN'),
  ('fa260000-0000-4000-8000-000000000602','fa260000-0000-4000-8000-000000000102','fa260000-0000-4000-8000-000000000502','OTHER-001','Default',100000,'NGN')
on conflict(id) do nothing;

insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values
  ('fa260000-0000-4000-8000-000000000101','fa260000-0000-4000-8000-000000000601','fa260000-0000-4000-8000-000000000401',5,0),
  ('fa260000-0000-4000-8000-000000000102','fa260000-0000-4000-8000-000000000602','fa260000-0000-4000-8000-000000000402',5,0)
on conflict do nothing;

do $fn$
declare v_slug text;
begin
  select public_slug into v_slug from public.commerce_products where id='fa260000-0000-4000-8000-000000000501';
  if v_slug is null or v_slug not like 'growth-test-product-%' then
    raise exception 'Product public slug was not generated deterministically: %',v_slug;
  end if;
end;
$fn$;

-- Before opt-in, active inventory must not leak into Discover.
set local role anon;
do $fn$
declare v_count integer;
begin
  select count(*) into v_count from public.get_commerce_discovery(null,null,'newest',48,0)
  where product_id='fa260000-0000-4000-8000-000000000501';
  if v_count<>0 then raise exception 'A merchant product was discoverable before explicit opt-in'; end if;
end;
$fn$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','fa260000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"fa260000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $fn$
begin
  perform public.set_commerce_store_discovery_opt_in(
    'fa260000-0000-4000-8000-000000000101',
    'fa260000-0000-4000-8000-000000000201',
    true
  );
end;
$fn$;

select set_config('commerce_test.product_slug',
  (select public_slug from public.commerce_products where id='fa260000-0000-4000-8000-000000000501'),true);

-- Location data reuses the merchant's dispatch origin and configured delivery rate.
reset role;
set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
insert into public.commerce_shipping_origins(
  workspace_id,store_id,contact_name,phone,email,address_line1,city,region,
  package_category_id,package_length_cm,package_width_cm,package_height_cm
) values (
  'fa260000-0000-4000-8000-000000000101',
  'fa260000-0000-4000-8000-000000000201',
  'Growth Dispatch','+2348000000001','dispatch@growth-test.invalid',
  '100 Test Way','Kano','KANO',1,25,20,10
);
insert into public.commerce_store_delivery_rates(
  workspace_id,store_id,state,delivery_fee_minor,estimated_days_min,estimated_days_max,is_active
) values (
  'fa260000-0000-4000-8000-000000000101',
  'fa260000-0000-4000-8000-000000000201',
  'KANO',120000,1,2,true
);

reset role;
set local role anon;
do $fn$
declare
  v_count integer;
  v_stores integer;
  v_product jsonb;
begin
  select count(*) into v_count from public.get_commerce_discovery(null,null,'newest',48,0)
  where product_id='fa260000-0000-4000-8000-000000000501';
  if v_count<>1 then raise exception 'Opted-in active product missing from public discovery'; end if;

  select count(*) into v_stores from public.get_commerce_discovery_stores(null,24)
  where store_id='fa260000-0000-4000-8000-000000000201';
  if v_stores<>1 then raise exception 'Opted-in store missing from store discovery'; end if;

  select public.get_commerce_public_product('growth-test','main',current_setting('commerce_test.product_slug'))
  into v_product;
  if v_product->'product'->>'title'<>'Growth Test Product' then
    raise exception 'Direct product page did not return the eligible product';
  end if;
  if v_product::text ilike '%growth-owner@example.invalid%' or v_product::text ilike '%growth-outsider@example.invalid%' then
    raise exception 'Public product projection leaked customer or tenant identity data';
  end if;
end;
$fn$;

-- City means configured merchant dispatch city; state means an active delivery zone.
do $fn$
declare
  v_count integer;
  v_projection jsonb;
begin
  select count(*) into v_count
  from public.get_commerce_discovery_by_location(null,null,'newest',48,0,'kano','KANO')
  where product_id='fa260000-0000-4000-8000-000000000501';
  if v_count<>1 then raise exception 'Matching dispatch city and active delivery state did not return the eligible product'; end if;

  select count(*) into v_count
  from public.get_commerce_discovery_by_location(null,null,'newest',48,0,'Abuja','FCT')
  where product_id='fa260000-0000-4000-8000-000000000501';
  if v_count<>0 then raise exception 'Discovery returned a store outside its configured dispatch/delivery location'; end if;

  select count(*) into v_count
  from public.get_commerce_discovery_stores_by_location(null,'Kano','KANO',24)
  where store_id='fa260000-0000-4000-8000-000000000201';
  if v_count<>1 then raise exception 'Location-filtered store discovery did not return its eligible merchant'; end if;

  select count(*) into v_count
  from public.get_commerce_discovery_by_location(null,null,'newest',48,0,'Kano','FCT')
  where product_id='fa260000-0000-4000-8000-000000000501';
  if v_count<>0 then raise exception 'Product was returned without a configured delivery rate for the requested state'; end if;

  select count(*) into v_count
  from public.get_commerce_discovery_by_location(null,null,'newest',48,0,'Abuja','KANO')
  where product_id='fa260000-0000-4000-8000-000000000501';
  if v_count<>0 then raise exception 'Product was returned for a city with no configured dispatch origin'; end if;

  select to_jsonb(d) into v_projection
  from public.get_commerce_discovery_by_location(null,null,'newest',48,0,'Kano','KANO') d
  where d.product_id='fa260000-0000-4000-8000-000000000501'
  limit 1;
  if v_projection::text ilike '%100 Test Way%' or v_projection ? 'address_line1' then
    raise exception 'Public location filtering leaked a merchant pickup street address';
  end if;

end;
$fn$;

reset role;
set local role service_role;
update public.commerce_store_delivery_rates set is_active=false
where workspace_id='fa260000-0000-4000-8000-000000000101'
  and store_id='fa260000-0000-4000-8000-000000000201' and state='KANO';
reset role;
set local role anon;
do $fn$
declare v_count integer;
begin
  select count(*) into v_count
  from public.get_commerce_discovery_by_location(null,null,'newest',48,0,null,'KANO')
  where product_id='fa260000-0000-4000-8000-000000000501';
  if v_count<>0 then raise exception 'Inactive delivery zones remained visible in public discovery'; end if;
end;
$fn$;

-- A non-member cannot change a store's discovery visibility.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','fa260000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"fa260000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);
do $fn$
begin
  begin
    perform public.set_commerce_store_discovery_opt_in(
      'fa260000-0000-4000-8000-000000000101',
      'fa260000-0000-4000-8000-000000000201',
      false
    );
    raise exception 'Cross-tenant owner disabled another workspace discovery listing';
  exception when insufficient_privilege then null;
  end;
end;
$fn$;

-- Create a tracked public link and resolve it through the safe internal redirect contract.
reset role;
set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
insert into public.commerce_store_share_links(
  id,workspace_id,store_id,token,target_type,campaign_name,source,medium,campaign,created_by
) values (
  'fa260000-0000-4000-8000-000000000701',
  'fa260000-0000-4000-8000-000000000101',
  'fa260000-0000-4000-8000-000000000201',
  repeat('a',48),'store','Launch campaign','whatsapp','social','launch',
  'fa260000-0000-4000-8000-000000000001'
);
do $fn$
declare v_link jsonb; v_clicks integer;
begin
  v_link:=public.resolve_commerce_share_link(repeat('a',48));
  if v_link->>'ok'<>'true' or v_link->>'workspace_slug'<>'growth-test' or v_link->>'store_slug'<>'main' then
    raise exception 'Tracked share link did not resolve to the intended public store';
  end if;
  select count(*) into v_clicks from public.commerce_marketing_events
  where share_link_id='fa260000-0000-4000-8000-000000000701' and event_type='share_link_clicked';
  if v_clicks<>0 then raise exception 'Share-link redirect tracked a visitor before analytics consent'; end if;
end;
$fn$;

-- Coupon usage reservation is idempotent and enforces the configured cap.
insert into public.commerce_coupons(
  id,workspace_id,store_id,code,discount_type,value,usage_limit,minimum_subtotal_minor
) values (
  'fa260000-0000-4000-8000-000000000801',
  'fa260000-0000-4000-8000-000000000101',
  'fa260000-0000-4000-8000-000000000201',
  'LAUNCH10','percentage',1000,1,0
);
do $fn$
declare
  v_preview jsonb;
  v_first jsonb;
  v_replay jsonb;
  v_second jsonb;
begin
  v_preview:=public.preview_commerce_coupon('growth-test','main','LAUNCH10',
    '[{"variant_id":"fa260000-0000-4000-8000-000000000601","quantity":1}]'::jsonb);
  if v_preview->>'valid'<>'true' or (v_preview->>'discount_minor')::bigint<>10000 then
    raise exception 'Coupon preview did not calculate 10 percent from server catalogue price: %',v_preview;
  end if;

  v_first:=public.reserve_commerce_coupon('growth-test','main','LAUNCH10',
    '[{"variant_id":"fa260000-0000-4000-8000-000000000601","quantity":1}]'::jsonb,
    'growth-checkout-idempotency-01');
  if v_first->>'valid'<>'true' then raise exception 'First coupon reservation failed: %',v_first; end if;

  v_replay:=public.reserve_commerce_coupon('growth-test','main','LAUNCH10',
    '[{"variant_id":"fa260000-0000-4000-8000-000000000601","quantity":1}]'::jsonb,
    'growth-checkout-idempotency-01');
  if v_replay->>'valid'<>'true' or v_replay->>'redemption_id'<>v_first->>'redemption_id' then
    raise exception 'Repeated reservation did not return the original redemption';
  end if;

  v_second:=public.reserve_commerce_coupon('growth-test','main','LAUNCH10',
    '[{"variant_id":"fa260000-0000-4000-8000-000000000601","quantity":1}]'::jsonb,
    'growth-checkout-idempotency-02');
  if v_second->>'valid'<>'false' or v_second->>'error'<>'coupon_limit_reached' then
    raise exception 'Coupon usage limit was exceeded by a second checkout: %',v_second;
  end if;
end;
$fn$;

-- Coupon preview brute-force protection is server-only and bounded.
do $fn$
declare v_allowed boolean; i integer;
begin
  for i in 1..20 loop
    v_allowed:=public.consume_commerce_coupon_preview_rate_limit(repeat('b',64),20);
    if v_allowed is not true then raise exception 'Coupon preview rate limit blocked an allowed request at attempt %',i; end if;
  end loop;
  v_allowed:=public.consume_commerce_coupon_preview_rate_limit(repeat('b',64),20);
  if v_allowed is not false then raise exception 'Coupon preview exceeded configured request limit'; end if;
end;
$fn$;

-- Review submission must fail without a valid paid/delivered guest order token.
do $fn$
declare v_review jsonb;
begin
  v_review:=public.submit_guest_commerce_product_review(repeat('0',32),
    'fa260000-0000-4000-8000-000000000601',5,null,'Synthetic invalid order review');
  if v_review->>'ok'<>'false' then raise exception 'Review accepted without a paid delivered order'; end if;
end;
$fn$;

-- New growth records cannot be read directly by anonymous users or regular customers.
reset role;
do $fn$
begin
  if has_table_privilege('anon','public.commerce_store_share_links','select')
    or has_table_privilege('anon','public.commerce_marketing_events','select')
    or has_table_privilege('anon','public.commerce_order_attributions','select')
    or has_table_privilege('anon','public.commerce_coupons','select')
    or has_table_privilege('anon','public.commerce_coupon_redemptions','select')
    or has_table_privilege('anon','public.commerce_product_reviews','select') then
    raise exception 'Anonymous access leaked into private merchant growth tables';
  end if;
  if has_table_privilege('authenticated','public.commerce_store_share_links','select')
    or has_table_privilege('authenticated','public.commerce_marketing_events','select')
    or has_table_privilege('authenticated','public.commerce_order_attributions','select')
    or has_table_privilege('authenticated','public.commerce_coupons','select')
    or has_table_privilege('authenticated','public.commerce_coupon_redemptions','select')
    or has_table_privilege('authenticated','public.commerce_product_reviews','select') then
    raise exception 'Authenticated browser access bypasses the server-scoped growth services';
  end if;
  if not has_table_privilege('service_role','public.commerce_product_reviews','select') then
    raise exception 'Trusted application service cannot access growth records';
  end if;
  if has_function_privilege('anon','public.consume_commerce_coupon_preview_rate_limit(text,integer)','execute')
    or has_function_privilege('authenticated','public.consume_commerce_coupon_preview_rate_limit(text,integer)','execute')
    or not has_function_privilege('service_role','public.consume_commerce_coupon_preview_rate_limit(text,integer)','execute') then
    raise exception 'Coupon preview rate-limit RPC is not server-only';
  end if;
  if has_function_privilege('anon','public.reserve_commerce_coupon(text,text,text,jsonb,text)','execute')
    or has_function_privilege('authenticated','public.reserve_commerce_coupon(text,text,text,jsonb,text)','execute')
    or not has_function_privilege('service_role','public.reserve_commerce_coupon(text,text,text,jsonb,text)','execute') then
    raise exception 'Coupon reservation RPC is not server-only';
  end if;
end;
$fn$;

rollback;
