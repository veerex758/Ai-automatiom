-- Two-account dropshipping acceptance: supplier -> two resellers -> guest buyer.
-- Covers shared source-stock reservations, retry-safe cancellation, supplier tracking
-- and scoped delivery-address access. All fixtures roll back.

begin;

insert into auth.users(
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
)
values
  ('e2200000-0000-4000-8000-000000000001','authenticated','authenticated','supplier@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('e2200000-0000-4000-8000-000000000002','authenticated','authenticated','reseller-a@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('e2200000-0000-4000-8000-000000000003','authenticated','authenticated','reseller-b@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now());

insert into public.commerce_workspaces(id,name,slug,default_currency,created_by)
values
  ('e2200000-0000-4000-8000-000000000101','Abuja Wholesale','abuja-wholesale','NGN','e2200000-0000-4000-8000-000000000001'),
  ('e2200000-0000-4000-8000-000000000102','Reseller A','reseller-a-store','NGN','e2200000-0000-4000-8000-000000000002'),
  ('e2200000-0000-4000-8000-000000000103','Reseller B','reseller-b-store','NGN','e2200000-0000-4000-8000-000000000003');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
  ('e2200000-0000-4000-8000-000000000101','e2200000-0000-4000-8000-000000000001','owner'),
  ('e2200000-0000-4000-8000-000000000102','e2200000-0000-4000-8000-000000000002','owner'),
  ('e2200000-0000-4000-8000-000000000103','e2200000-0000-4000-8000-000000000003','owner');

insert into public.commerce_stores(id,workspace_id,name,slug,status)
values
  ('e2200000-0000-4000-8000-000000000201','e2200000-0000-4000-8000-000000000102','Reseller A Store','main','active'),
  ('e2200000-0000-4000-8000-000000000202','e2200000-0000-4000-8000-000000000103','Reseller B Store','main','active');

insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values
  ('e2200000-0000-4000-8000-000000000301','e2200000-0000-4000-8000-000000000102','online_store','Online store','active'),
  ('e2200000-0000-4000-8000-000000000302','e2200000-0000-4000-8000-000000000103','online_store','Online store','active');

insert into public.commerce_inventory_locations(id,workspace_id,name)
values
  ('e2200000-0000-4000-8000-000000000401','e2200000-0000-4000-8000-000000000101','Supplier warehouse Abuja'),
  ('e2200000-0000-4000-8000-000000000402','e2200000-0000-4000-8000-000000000102','Reseller A virtual stock'),
  ('e2200000-0000-4000-8000-000000000403','e2200000-0000-4000-8000-000000000103','Reseller B virtual stock');

insert into public.commerce_products(id,workspace_id,title,description,status)
values ('e2200000-0000-4000-8000-000000000501','e2200000-0000-4000-8000-000000000101','Wireless Headphones','Supplier product description','active');

insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values ('e2200000-0000-4000-8000-000000000601','e2200000-0000-4000-8000-000000000101',
  'e2200000-0000-4000-8000-000000000501','SUP-HEADPHONES','Black',500000,'NGN');

insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values ('e2200000-0000-4000-8000-000000000101','e2200000-0000-4000-8000-000000000601',
  'e2200000-0000-4000-8000-000000000401',5,0);

-- Supplier account enables the Abuja supplier profile and publishes an offer.
set local role authenticated;
select set_config('request.jwt.claim.sub','e2200000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"e2200000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_listing uuid;
begin
  perform public.save_commerce_dropship_profile(
    'e2200000-0000-4000-8000-000000000101','Abuja Wholesale Hub','FCT','Abuja',1,3,
    'Nationwide dispatch from Abuja.',true
  );
  v_listing := public.publish_commerce_dropship_listing(
    'e2200000-0000-4000-8000-000000000101',
    'e2200000-0000-4000-8000-000000000501',
    'e2200000-0000-4000-8000-000000000601',
    'e2200000-0000-4000-8000-000000000401',
    500000
  );
  if v_listing is null then raise exception 'Supplier listing was not published'; end if;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','e2200000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"e2200000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);
do $$
declare v_catalog jsonb;
begin
  v_catalog := public.get_commerce_dropship_catalog('Wireless','FCT');
  if jsonb_array_length(v_catalog) <> 1 then
    raise exception 'Authenticated reseller catalogue did not return the enabled supplier offer';
  end if;
  if v_catalog->0->>'supplier_name' <> 'Abuja Wholesale Hub'
    or v_catalog->0->>'city' <> 'Abuja'
    or v_catalog->0->>'currency' <> 'NGN' then
    raise exception 'Dropship catalogue returned incomplete local supplier information';
  end if;
  if v_catalog::text ilike '%e2200000-0000-4000-8000-000000000001%' then
    raise exception 'Supplier catalogue exposed an Auth UUID';
  end if;

  if has_function_privilege('anon','public.get_commerce_dropship_catalog(text,text)','execute') then
    raise exception 'Anonymous shoppers can read supplier wholesale offers';
  end if;
end;
$$;

-- Reseller A imports the supplier offer and chooses a retail price of ₦8,000.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','e2200000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"e2200000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_listing uuid;
  v_product uuid;
  v_variant uuid;
  v_count integer;
begin
  select (offer->>'listing_id')::uuid into v_listing
  from jsonb_array_elements(public.get_commerce_dropship_catalog('Wireless','FCT')) offer
  limit 1;
  if v_listing is null then raise exception 'Supplier listing was not available to fixture'; end if;

  v_product := public.import_commerce_dropship_listing(
    'e2200000-0000-4000-8000-000000000102',v_listing,
    'e2200000-0000-4000-8000-000000000402',800000
  );
  select id into v_variant from public.commerce_product_variants
  where product_id=v_product and workspace_id='e2200000-0000-4000-8000-000000000102';
  if v_variant is null then raise exception 'Reseller A product variant was not created'; end if;

  select count(*) into v_count from public.commerce_dropship_imports
  where reseller_workspace_id='e2200000-0000-4000-8000-000000000102'
    and reseller_variant_id=v_variant
    and wholesale_unit_price_minor=500000;
  if v_count <> 1 then raise exception 'Reseller A import did not preserve supplier cost'; end if;

  -- The supplier's private listing table is not directly visible to reseller A.
  select count(*) into v_count from public.commerce_dropship_listings;
  if v_count <> 0 then raise exception 'Reseller A can directly read supplier listing rows'; end if;
end;
$$;

-- Reseller B imports the same source SKU, creating a second storefront mirror.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','e2200000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"e2200000-0000-4000-8000-000000000003","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_listing uuid; v_product uuid;
begin
  select (offer->>'listing_id')::uuid into v_listing
  from jsonb_array_elements(public.get_commerce_dropship_catalog('Wireless','FCT')) offer
  limit 1;
  v_product := public.import_commerce_dropship_listing(
    'e2200000-0000-4000-8000-000000000103',v_listing,
    'e2200000-0000-4000-8000-000000000403',850000
  );
  if v_product is null then raise exception 'Reseller B import failed'; end if;
end;
$$;

-- Confirm a reseller storefront can show the imported product while its source stock exists.
reset role;
set local role anon;
do $$
declare v_catalog jsonb;
begin
  v_catalog := public.get_commerce_storefront('reseller-a-store','main');
  if v_catalog is null or jsonb_array_length(v_catalog->'products') <> 1 then
    raise exception 'Imported product was not published in the reseller storefront catalogue';
  end if;
end;
$$;

-- First unpaid customer checkout reserves source stock; mirrors update across resellers.
reset role;
set local role service_role;
do $$
declare
  v_variant_a uuid;
  v_variant_b uuid;
  v_order jsonb;
  v_second jsonb;
  v_reserved integer;
  v_a_on_hand integer;
begin
  select reseller_variant_id into v_variant_a from public.commerce_dropship_imports
  where reseller_workspace_id='e2200000-0000-4000-8000-000000000102';
  select reseller_variant_id into v_variant_b from public.commerce_dropship_imports
  where reseller_workspace_id='e2200000-0000-4000-8000-000000000103';

  v_order := public.create_guest_commerce_order(
    'reseller-a-store','main','Buyer A','buyer-a@example.invalid','+2348000000004',
    jsonb_build_array(jsonb_build_object('variant_id',v_variant_a,'quantity',4)),
    'dropship-order-a-0001',
    repeat('a',64),
    'paystack','commerce_' || repeat('1',32)
  );
  if v_order ? 'error' then raise exception 'Reseller A guest checkout failed: %',v_order->>'error'; end if;

  select quantity_reserved into v_reserved from public.commerce_inventory_levels
  where workspace_id='e2200000-0000-4000-8000-000000000101'
    and variant_id='e2200000-0000-4000-8000-000000000601'
    and location_id='e2200000-0000-4000-8000-000000000401';
  if v_reserved <> 4 then raise exception 'Supplier stock was not reserved for reseller A'; end if;

  select quantity_on_hand into v_a_on_hand from public.commerce_inventory_levels
  where workspace_id='e2200000-0000-4000-8000-000000000102'
    and variant_id=v_variant_a and location_id='e2200000-0000-4000-8000-000000000402';
  if v_a_on_hand <> 5 then
    raise exception 'Reseller stock mirror changed unexpectedly while reserving supplier stock';
  end if;

  -- The public store catalogue evaluates the live supplier balance rather than
  -- trusting a reseller's copied stock value.
  if jsonb_array_length((public.get_commerce_storefront('reseller-b-store','main')->'products'->0)->'variants') <> 1 then
    raise exception 'The final remaining supplier unit should still be visible in reseller B storefront';
  end if;

  -- A second reseller cannot sell two units when only one is left at the supplier.
  begin
    v_second := public.create_guest_commerce_order(
      'reseller-b-store','main','Buyer B','buyer-b@example.invalid','+2348000000005',
      jsonb_build_array(jsonb_build_object('variant_id',v_variant_b,'quantity',2)),
      'dropship-order-b-0001',
      repeat('b',64),
      'paystack','commerce_' || repeat('2',32)
    );
    raise exception 'Second reseller oversold shared supplier stock';
  exception when check_violation then
    null;
  end;
end;
$$;

-- The reseller cancels the unpaid order; the supplier reservation is released once.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','e2200000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"e2200000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_order_id uuid;
begin
  select id into v_order_id from public.commerce_orders
  where workspace_id='e2200000-0000-4000-8000-000000000102'
    and idempotency_key='dropship-order-a-0001';
  perform public.update_commerce_order_status('e2200000-0000-4000-8000-000000000102',v_order_id,'cancelled');
end;
$$;

reset role;
set local role service_role;
do $$
declare v_reserved integer;
begin
  select quantity_reserved into v_reserved from public.commerce_inventory_levels
  where workspace_id='e2200000-0000-4000-8000-000000000101'
    and variant_id='e2200000-0000-4000-8000-000000000601'
    and location_id='e2200000-0000-4000-8000-000000000401';
  if v_reserved <> 0 then raise exception 'Cancellation did not release supplier stock'; end if;

  if (select f.status from public.commerce_dropship_fulfilments f
      join public.commerce_orders o on o.id=f.order_id and o.workspace_id=f.reseller_workspace_id
      where o.idempotency_key='dropship-order-a-0001') <> 'cancelled' then
    raise exception 'Cancelled order did not close its supplier fulfilment task';
  end if;

  if jsonb_array_length((public.get_commerce_storefront('reseller-b-store','main')->'products'->0)->'variants') <> 1 then
    raise exception 'Cancelled supplier reservation did not restore public availability';
  end if;
end;
$$;

-- A new customer order is paid only through the server-side verified gateway RPC.
reset role;
set local role service_role;
do $$
declare
  v_variant uuid;
  v_order jsonb;
  v_paid boolean;
begin
  select reseller_variant_id into v_variant from public.commerce_dropship_imports
  where reseller_workspace_id='e2200000-0000-4000-8000-000000000102';

  v_order := public.create_guest_commerce_order(
    'reseller-a-store','main','Buyer A','buyer-a@example.invalid','+2348000000004',
    jsonb_build_array(jsonb_build_object('variant_id',v_variant,'quantity',2)),
    'dropship-order-a-0002',
    repeat('c',64),
    'paystack','commerce_' || repeat('3',32)
  );
  if v_order ? 'error' then raise exception 'Paid dropship test order failed'; end if;

  perform public.attach_guest_commerce_delivery_address(
    (v_order->>'order_id')::uuid,
    v_order->>'public_token',
    jsonb_build_object(
      'recipient_name','Buyer A','phone','+2348000000004',
      'address_line1','12 Garki District Road','city','Abuja','region','FCT','country_code','NG'
    )
  );

  v_paid := public.process_commerce_payment_webhook_v2(
    'paystack','dropship-payment-event-001',
    v_order->>'provider_reference','succeeded',
    (v_order->>'amount_minor')::bigint,'NGN',repeat('c',64)
  );
  if v_paid is not true then raise exception 'Verified supplier payment was not applied'; end if;
end;
$$;

-- Inspect the handoff under trusted service role first, to separate trigger creation
-- from the supplier's row-level visibility check.
reset role;
set local role service_role;

do $$
declare
  v_order_id uuid;
  v_fulfilment_id uuid;
  v_status text;
begin
  select id into v_order_id from public.commerce_orders
  where workspace_id='e2200000-0000-4000-8000-000000000102'
    and idempotency_key='dropship-order-a-0002';
  select id,status into v_fulfilment_id,v_status
  from public.commerce_dropship_fulfilments
  where order_id=v_order_id;

  if v_fulfilment_id is null then
    raise exception 'Order-item trigger failed to create the supplier fulfilment task';
  end if;
  if v_status <> 'awaiting_supplier' then
    raise exception 'Payment did not advance the supplier task; current status: %',v_status;
  end if;
end;
$$;

-- A reseller cannot impersonate the supplier to release supplier-origin shipment booking.
-- Booking authorization requires membership in the actual supplier workspace; the
-- reseller also has no direct INSERT access to quote/shipments tables.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','e2200000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"e2200000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $
declare v_fulfilment_id uuid;
begin
  select id into v_fulfilment_id
  from public.commerce_dropship_fulfilments
  where supplier_workspace_id='e2200000-0000-4000-8000-000000000101'
    and reseller_workspace_id='e2200000-0000-4000-8000-000000000102'
    and order_number=(select order_number from public.commerce_orders
      where workspace_id='e2200000-0000-4000-8000-000000000102'
        and idempotency_key='dropship-order-a-0002')
  limit 1;

  if v_fulfilment_id is null then
    raise exception 'Reseller could not resolve its supplier fulfilment task';
  end if;

  begin
    perform public.request_commerce_dropship_shipment_booking(
      'e2200000-0000-4000-8000-000000000101',
      v_fulfilment_id
    );
    raise exception 'Reseller impersonated supplier and released shipment booking';
  exception when insufficient_privilege then
    null;
  end;

  if has_table_privilege('authenticated','public.commerce_shipping_quotes','INSERT')
    or has_table_privilege('authenticated','public.commerce_shipments','INSERT') then
    raise exception 'Reseller can bypass server-side shipping quote or shipment creation';
  end if;
end;
$;

-- Reseller cannot close a paid dropship order before its supplier has delivered.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','e2200000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"e2200000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_order_id uuid;
begin
  select id into v_order_id from public.commerce_orders
  where workspace_id='e2200000-0000-4000-8000-000000000102'
    and idempotency_key='dropship-order-a-0002';
  perform public.update_commerce_order_status('e2200000-0000-4000-8000-000000000102',v_order_id,'confirmed');
  perform public.update_commerce_order_status('e2200000-0000-4000-8000-000000000102',v_order_id,'processing');
  begin
    perform public.update_commerce_order_status('e2200000-0000-4000-8000-000000000102',v_order_id,'fulfilled');
    raise exception 'Reseller fulfilled before supplier delivery';
  exception when check_violation then
    null;
  end;
end;
$$;

-- Supplier sees only its assigned dropship fulfilment and the shipping address needed for it.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','e2200000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"e2200000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_order_id uuid;
  v_fulfilment uuid;
  v_count integer;
begin
  -- Supplier RLS intentionally hides reseller commerce_orders. Resolve the task
  -- through the supplier-visible fulfilment row, then use its order_id to check
  -- the specifically assigned delivery-address policy.
  select f.order_id, f.id into v_order_id, v_fulfilment
  from public.commerce_dropship_fulfilments f
  where f.supplier_workspace_id='e2200000-0000-4000-8000-000000000101'
    and f.reseller_workspace_id='e2200000-0000-4000-8000-000000000102'
    and f.status='awaiting_supplier'
  order by f.created_at desc
  limit 1;

  if v_fulfilment is null then raise exception 'Supplier fulfilment task was not created'; end if;
  if (select status from public.commerce_dropship_fulfilments where id=v_fulfilment) <> 'awaiting_supplier' then
    raise exception 'Verified payment did not release fulfilment to supplier';
  end if;

  select count(*) into v_count from public.commerce_order_addresses where order_id=v_order_id;
  if v_count <> 1 then raise exception 'Assigned supplier cannot access the delivery address it needs to ship'; end if;
  select count(*) into v_count from public.commerce_customers;
  if v_count <> 0 then raise exception 'Supplier can read the reseller customer table'; end if;
  select count(*) into v_count from public.commerce_orders;
  if v_count <> 0 then raise exception 'Supplier can read reseller orders'; end if;
  select count(*) into v_count from public.commerce_dropship_imports;
  if v_count <> 0 then raise exception 'Supplier can read reseller import records'; end if;

  perform public.update_commerce_dropship_fulfilment(
    'e2200000-0000-4000-8000-000000000101',v_fulfilment,'accepted'
  );
  perform public.update_commerce_dropship_fulfilment(
    'e2200000-0000-4000-8000-000000000101',v_fulfilment,'packed'
  );
  begin
    perform public.update_commerce_dropship_fulfilment(
      'e2200000-0000-4000-8000-000000000101',v_fulfilment,'shipped',null,null,null
    );
    raise exception 'Supplier shipped without carrier or tracking reference';
  exception when invalid_parameter_value then null;
  end;
  perform public.update_commerce_dropship_fulfilment(
    'e2200000-0000-4000-8000-000000000101',v_fulfilment,'shipped','GIG Logistics','GIG-TEST-001'
  );
  perform public.update_commerce_dropship_fulfilment(
    'e2200000-0000-4000-8000-000000000101',v_fulfilment,'delivered'
  );
end;
$$;

-- Reseller cannot mark the order fulfilled before the supplier delivers it.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','e2200000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"e2200000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_order_id uuid;
begin
  select id into v_order_id from public.commerce_orders
  where workspace_id='e2200000-0000-4000-8000-000000000102'
    and idempotency_key='dropship-order-a-0002';
  -- Supplier has marked the fulfilment delivered, so reseller closure now succeeds.
  perform public.update_commerce_order_status('e2200000-0000-4000-8000-000000000102',v_order_id,'fulfilled');
end;
$$;

do $$
declare v_on_hand integer; v_reserved integer;
begin
  select quantity_on_hand,quantity_reserved into v_on_hand,v_reserved
  from public.commerce_inventory_levels
  where workspace_id='e2200000-0000-4000-8000-000000000101'
    and variant_id='e2200000-0000-4000-8000-000000000601'
    and location_id='e2200000-0000-4000-8000-000000000401';
  if v_on_hand <> 3 or v_reserved <> 0 then
    raise exception 'Supplier source stock was not consumed on completed fulfilment';
  end if;
end;
$$;

reset role;
rollback;
