-- State-based delivery pricing is visible to shoppers, editable only by operators,
-- and added to payment totals inside the server-side guest-order transaction.

begin;

insert into auth.users(
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
)
values
  ('d6600000-0000-4000-8000-000000000001','authenticated','authenticated','delivery-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now());

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('d6600000-0000-4000-8000-000000000101','Delivery Test','delivery-test','d6600000-0000-4000-8000-000000000001','NGN');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values ('d6600000-0000-4000-8000-000000000101','d6600000-0000-4000-8000-000000000001','owner');

insert into public.commerce_stores(id,workspace_id,name,slug,status)
values ('d6600000-0000-4000-8000-000000000201','d6600000-0000-4000-8000-000000000101','Delivery Test Store','main','active');

insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values ('d6600000-0000-4000-8000-000000000301','d6600000-0000-4000-8000-000000000101','online_store','Online Store','active');

insert into public.commerce_inventory_locations(id,workspace_id,name)
values ('d6600000-0000-4000-8000-000000000401','d6600000-0000-4000-8000-000000000101','Main');

insert into public.commerce_products(id,workspace_id,title,description,status)
values ('d6600000-0000-4000-8000-000000000501','d6600000-0000-4000-8000-000000000101','Delivery Test Product','Test product','active');

insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values ('d6600000-0000-4000-8000-000000000601','d6600000-0000-4000-8000-000000000101','d6600000-0000-4000-8000-000000000501','DELIVERY-001','Default',250000,'NGN');

insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values ('d6600000-0000-4000-8000-000000000101','d6600000-0000-4000-8000-000000000601','d6600000-0000-4000-8000-000000000401',10,0);

set local role authenticated;
select set_config('request.jwt.claim.sub','d6600000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"d6600000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_rate_id uuid;
begin
  v_rate_id := public.save_commerce_store_delivery_rate(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000201',
    'LAGOS',125000,1,3,true
  );
  if v_rate_id is null then raise exception 'Merchant could not save a state delivery rate'; end if;
end;
$$;

reset role;
set local role anon;

do $$
declare v_rates jsonb;
begin
  v_rates := public.get_commerce_store_delivery_rates('delivery-test','main');
  if jsonb_array_length(v_rates) <> 1 then
    raise exception 'Public storefront did not receive exactly one active delivery zone';
  end if;
  if v_rates->0->>'state' <> 'LAGOS'
    or (v_rates->0->>'delivery_fee_minor')::bigint <> 125000
    or (v_rates->0->>'estimated_days_max')::integer <> 3 then
    raise exception 'Public delivery zone details were incorrect';
  end if;
  if has_table_privilege('anon','public.commerce_store_delivery_rates','select') then
    raise exception 'Anonymous shoppers can directly read merchant delivery-rate rows';
  end if;
end;
$$;

reset role;
set local role service_role;

do $$
declare
  v_order jsonb;
  v_order_id uuid;
  v_attempt_id uuid;
  v_fee bigint;
  v_total bigint;
  v_reserved integer;
  v_uncovered jsonb;
  v_count integer;
begin
  v_order := public.create_guest_commerce_order(
    'delivery-test','main','Test Buyer','buyer@example.invalid','+2348000000000',
    jsonb_build_array(jsonb_build_object('variant_id','d6600000-0000-4000-8000-000000000601','quantity',2)),
    'delivery-order-0001',
    repeat('d',64),
    'paystack',
    'commerce_' || repeat('d',32),
    'LAGOS'
  );

  if v_order->>'error' is not null then
    raise exception 'Covered-state guest checkout failed: %',v_order->>'error';
  end if;

  v_order_id := (v_order->>'order_id')::uuid;
  v_attempt_id := (v_order->>'payment_attempt_id')::uuid;
  v_fee := (v_order->>'delivery_fee_minor')::bigint;
  v_total := (v_order->>'amount_minor')::bigint;

  if v_fee <> 125000 or v_total <> 625000 then
    raise exception 'Expected ₦2,500 subtotal + ₦1,250 delivery = ₦3,750 (minor units: 625000)';
  end if;

  if (select delivery_fee_minor from public.commerce_orders where id=v_order_id) <> 125000
    or (select total_minor from public.commerce_orders where id=v_order_id) <> 625000
    or (select amount_minor from public.commerce_payment_attempts where id=v_attempt_id) <> 625000 then
    raise exception 'Order and payment attempt totals did not include the delivery charge';
  end if;

  select quantity_reserved into v_reserved
  from public.commerce_inventory_levels
  where workspace_id='d6600000-0000-4000-8000-000000000101'
    and variant_id='d6600000-0000-4000-8000-000000000601'
    and location_id='d6600000-0000-4000-8000-000000000401';
  if v_reserved <> 2 then raise exception 'Covered-state checkout did not reserve stock'; end if;

  v_uncovered := public.create_guest_commerce_order(
    'delivery-test','main','Another Buyer','buyer2@example.invalid','+2348000000001',
    jsonb_build_array(jsonb_build_object('variant_id','d6600000-0000-4000-8000-000000000601','quantity',1)),
    'delivery-order-0002',
    repeat('e',64),
    'paystack',
    'commerce_' || repeat('e',32),
    'RIVERS'
  );

  if v_uncovered->>'error' <> 'delivery_unavailable' then
    raise exception 'Checkout must reject a state without a configured delivery zone';
  end if;
  select count(*) into v_count from public.commerce_orders where idempotency_key='delivery-order-0002';
  if v_count <> 0 then raise exception 'Uncovered-state checkout created an order'; end if;
end;
$$;

reset role;
rollback;
