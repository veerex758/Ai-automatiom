-- Phase 4: relevance search, same-store recommendations and opt-in product feed.
begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values('fa272000-0000-4000-8000-000000000001','authenticated','authenticated','phase4-owner@example.invalid','',now(),
  '{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict(id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values('fa272000-0000-4000-8000-000000000101','Phase 4 Test','phase4-test','fa272000-0000-4000-8000-000000000001','NGN')
on conflict(id) do nothing;

insert into public.commerce_stores(id,workspace_id,name,slug,status,discovery_enabled)
values('fa272000-0000-4000-8000-000000000201','fa272000-0000-4000-8000-000000000101','Phase 4 Store','main','active',true)
on conflict(id) do nothing;

insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values('fa272000-0000-4000-8000-000000000301','fa272000-0000-4000-8000-000000000101','online_store','Online Store','active')
on conflict(id) do nothing;

insert into public.commerce_inventory_locations(id,workspace_id,name)
values('fa272000-0000-4000-8000-000000000401','fa272000-0000-4000-8000-000000000101','Main')
on conflict(id) do nothing;

insert into public.commerce_products(id,workspace_id,title,description,status,category,tags,media_object_path)
values
  ('fa272000-0000-4000-8000-000000000501','fa272000-0000-4000-8000-000000000101',
   'Phase Four Running Trainer','Lightweight daily running shoe','active','Footwear',array['running','trainer','shoe'],'fa272000-0000-4000-8000-000000000101/fa272000-0000-4000-8000-000000000501/11111111-1111-4111-8111-111111111111.jpg'),
  ('fa272000-0000-4000-8000-000000000502','fa272000-0000-4000-8000-000000000101',
   'Phase Four Trail Shoe','Trail grip running shoe','active','Footwear',array['running','trail','shoe'],null)
on conflict(id) do nothing;

insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values
  ('fa272000-0000-4000-8000-000000000601','fa272000-0000-4000-8000-000000000101',
   'fa272000-0000-4000-8000-000000000501','P4-RUN-01','Default',650000,'NGN'),
  ('fa272000-0000-4000-8000-000000000602','fa272000-0000-4000-8000-000000000101',
   'fa272000-0000-4000-8000-000000000502','P4-TRAIL-01','Default',700000,'NGN')
on conflict(id) do nothing;

insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values
  ('fa272000-0000-4000-8000-000000000101','fa272000-0000-4000-8000-000000000601','fa272000-0000-4000-8000-000000000401',7,0),
  ('fa272000-0000-4000-8000-000000000101','fa272000-0000-4000-8000-000000000602','fa272000-0000-4000-8000-000000000401',4,0)
on conflict do nothing;

do $fn$
begin
  if not exists(
    select 1 from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='commerce_private'
      and p.proname='commerce_discovery_tags_vector'
      and p.provolatile='i'
  ) then
    raise exception 'Discovery tag search helper must be immutable for safe expression indexing';
  end if;
  if not exists(
    select 1 from pg_indexes
    where schemaname='public' and indexname='commerce_products_discovery_search_idx'
  ) then
    raise exception 'Weighted product discovery search index was not created';
  end if;
end;
$fn$;

insert into public.commerce_shipping_origins(
  id,workspace_id,store_id,contact_name,phone,email,address_line1,city,region,package_category_id,
  package_length_cm,package_width_cm,package_height_cm
) values (
  'fa272000-0000-4000-8000-000000000901',
  'fa272000-0000-4000-8000-000000000101',
  'fa272000-0000-4000-8000-000000000201',
  'Phase Four Dispatch','+2348000000000','phase4-dispatch@example.invalid',
  '10 Market Road','Kano','KANO',1,20,15,10
) on conflict(id) do nothing;

insert into public.commerce_store_delivery_rates(
  workspace_id,store_id,state,delivery_fee_minor,estimated_days_min,estimated_days_max,is_active
) values(
  'fa272000-0000-4000-8000-000000000101',
  'fa272000-0000-4000-8000-000000000201',
  'KANO',250000,1,3,true
) on conflict(store_id,state) do update
  set delivery_fee_minor=excluded.delivery_fee_minor,is_active=true;

update public.commerce_growth_program_settings
set google_feed_enabled=true,google_feed_country='NG',google_feed_currency='NGN'
where workspace_id='fa272000-0000-4000-8000-000000000101';

select set_config('commerce_test.phase4_product_slug',
  (select public_slug from public.commerce_products where id='fa272000-0000-4000-8000-000000000501'),true);

set local role anon;
do $fn$
declare
  v_count integer;
  v_slug text:=current_setting('commerce_test.phase4_product_slug');
  v_first uuid;
begin
  select count(*) into v_count
  from public.get_commerce_discovery('Phase Four Running Trainer',null,'relevance',48,0)
  where product_id='fa272000-0000-4000-8000-000000000501';
  if v_count<>1 then raise exception 'Exact/title-prefix full-text discovery did not return expected product'; end if;

  select count(*) into v_count
  from public.get_commerce_discovery('trail',null,'relevance',48,0)
  where product_id='fa272000-0000-4000-8000-000000000502';
  if v_count<>1 then raise exception 'Description and product-tag terms are not searchable'; end if;

  select count(*) into v_count
  from public.get_commerce_discovery(null,'footwear','popular',48,0);
  if v_count<>2 then raise exception 'Category and popularity discovery did not include both eligible products'; end if;

  select count(*) into v_count
  from public.get_commerce_discovery_by_location(
    'Phase Four Running Trainr',null,'relevance',48,0,'Kano','KANO'
  )
  where product_id='fa272000-0000-4000-8000-000000000501';
  if v_count<>1 then raise exception 'Typo-tolerant discovery or the configured city/state filters failed'; end if;

  select count(*) into v_count
  from public.get_commerce_discovery_by_location(
    'Phase Four Running Trainer',null,'relevance',48,0,'Lagos','KANO'
  );
  if v_count<>0 then raise exception 'Location discovery returned a store outside its configured dispatch city'; end if;

  select count(*) into v_count
  from public.get_commerce_discovery_by_location(
    'Phase Four Running Trainer',null,'relevance',48,0,'Kano','LAGOS'
  );
  if v_count<>0 then raise exception 'Location discovery returned a store outside its configured delivery-state coverage'; end if;

  select count(*) into v_count
  from public.get_commerce_discovery_stores_by_location('Phase 4 Stroe','Kano','KANO',24)
  where store_id='fa272000-0000-4000-8000-000000000201';
  if v_count<>1 then raise exception 'Typo-tolerant store discovery failed inside its configured service zone'; end if;

  select product_id into v_first
  from public.get_commerce_product_recommendations('phase4-test','main',v_slug,8)
  limit 1;
  if v_first<>'fa272000-0000-4000-8000-000000000502' then
    raise exception 'Same-store category/tag recommendation did not rank the related product first: %',v_first;
  end if;
end;
$fn$;

reset role;
set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
do $fn$
declare
  v_count integer;
  v_currency text;
  v_price bigint;
  v_image text;
begin
  select count(*),min(currency),min(price_minor),min(image_path)
  into v_count,v_currency,v_price,v_image
  from public.get_commerce_google_feed_records('phase4-test','main')
  where variant_id='fa272000-0000-4000-8000-000000000601';
  if v_count<>1 or v_currency<>'NGN' or v_price<>650000 or v_image is null then
    raise exception 'Enabled Nigeria/NGN feed did not return the expected active variant';
  end if;

  update public.commerce_growth_program_settings set google_feed_enabled=false
  where workspace_id='fa272000-0000-4000-8000-000000000101';
  select count(*) into v_count from public.get_commerce_google_feed_records('phase4-test','main');
  if v_count<>0 then raise exception 'Disabled Google feed continued exporting product variants'; end if;
end;
$fn$;

reset role;
do $fn$
begin
  if has_function_privilege('anon','public.get_commerce_google_feed_records(text,text)','execute')
    or has_function_privilege('authenticated','public.get_commerce_google_feed_records(text,text)','execute')
    or not has_function_privilege('service_role','public.get_commerce_google_feed_records(text,text)','execute') then
    raise exception 'Merchant product feed records RPC must remain service-role only';
  end if;
end;
$fn$;

rollback;
