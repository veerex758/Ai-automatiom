begin;

insert into auth.users(id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('d5500000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-storefront-test@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('d5500000-0000-4000-8000-000000000101','Storefront Test','storefront-test','d5500000-0000-4000-8000-000000000001','NGN');
insert into public.commerce_workspace_members(workspace_id,user_id,role)
values ('d5500000-0000-4000-8000-000000000101','d5500000-0000-4000-8000-000000000001','owner');
insert into public.commerce_stores(id,workspace_id,name,slug,status)
values ('d5500000-0000-4000-8000-000000000201','d5500000-0000-4000-8000-000000000101','Test Store','main','active');
insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values ('d5500000-0000-4000-8000-000000000301','d5500000-0000-4000-8000-000000000101','online_store','Online Store','active');
insert into public.commerce_inventory_locations(id,workspace_id,name)
values ('d5500000-0000-4000-8000-000000000401','d5500000-0000-4000-8000-000000000101','Main');
insert into public.commerce_products(id,workspace_id,title,description,status)
values ('d5500000-0000-4000-8000-000000000501','d5500000-0000-4000-8000-000000000101','Guest Checkout Product','Public description','active');
insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values ('d5500000-0000-4000-8000-000000000601','d5500000-0000-4000-8000-000000000501','d5500000-0000-4000-8000-000000000501','GUEST-001','Default',250000,'NGN');
insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values ('d5500000-0000-4000-8000-000000000101','d5500000-0000-4000-8000-000000000601','d5500000-0000-4000-8000-000000000401',100,0);

set local role anon;

do $$
declare
  v_catalog jsonb;
  v_status jsonb;
  v_order_result jsonb;
  v_duplicate jsonb;
  v_order_id uuid;
  v_attempt_id uuid;
  v_public_token text;
  v_reserved integer;
  v_attempt_count integer;
  v_rate_result jsonb;
  i integer;
begin
  v_catalog := public.get_commerce_storefront('storefront-test','main');
  if v_catalog is null then raise exception 'Public storefront catalogue did not resolve'; end if;
  if v_catalog->'products'->0->>'title' <> 'Guest Checkout Product' then
    raise exception 'Expected active catalogue product was not returned';
  end if;
  if v_catalog::text ilike '%commerce-storefront-test@example.invalid%' then
    raise exception 'Public catalogue exposed customer PII';
  end if;

  if has_table_privilege('anon','public.commerce_orders','select') then
    raise exception 'Anonymous callers can directly select merchant orders';
  end if;
  if has_table_privilege('anon','public.commerce_customers','select') then
    raise exception 'Anonymous callers can directly select merchant customers';
  end if;

  begin
    perform public.create_guest_commerce_order(
      'storefront-test','main','Test Buyer','buyer@example.invalid','+2348000000000',
      '[{"variant_id":"d5500000-0000-4000-8000-000000000601","quantity":1}]'::jsonb,
      'guest-order-key-0001',
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'paystack',
      'commerce_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    );
    raise exception 'Anonymous browser role directly created a guest order';
  exception when insufficient_privilege then null;
  end;

  reset role;
  set local role service_role;

  v_order_result := public.create_guest_commerce_order(
    'storefront-test','main','Test Buyer','buyer@example.invalid','+2348000000000',
    '[{"variant_id":"d5500000-0000-4000-8000-000000000601","quantity":2}]'::jsonb,
    'guest-order-key-0001',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'paystack',
    'commerce_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  );

  if (v_order_result->>'existing')::boolean is true then
    raise exception 'Initial guest order was incorrectly marked as existing';
  end if;

  v_order_id := (v_order_result->>'order_id')::uuid;
  v_attempt_id := (v_order_result->>'payment_attempt_id')::uuid;
  v_public_token := v_order_result->>'public_token';

  if v_order_result->>'amount_minor' <> '500000' or v_order_result->>'currency' <> 'NGN' then
    raise exception 'Guest checkout did not calculate total from stored catalogue prices';
  end if;

  select quantity_reserved into v_reserved
  from public.commerce_inventory_levels
  where workspace_id='d5500000-0000-4000-8000-000000000101'
    and variant_id='d5500000-0000-4000-8000-000000000601'
    and location_id='d5500000-0000-4000-8000-000000000401';

  if v_reserved <> 2 then raise exception 'Guest order did not reserve stock exactly once'; end if;

  v_duplicate := public.create_guest_commerce_order(
    'storefront-test','main','Test Buyer','buyer@example.invalid','+2348000000000',
    '[{"variant_id":"d5500000-0000-4000-8000-000000000601","quantity":2}]'::jsonb,
    'guest-order-key-0001',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'paystack',
    'commerce_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  );

  if (v_duplicate->>'existing')::boolean is not true
    or (v_duplicate->>'order_id')::uuid <> v_order_id
    or (v_duplicate->>'payment_attempt_id')::uuid <> v_attempt_id then
    raise exception 'Guest checkout idempotency returned a different order or attempt';
  end if;

  -- A public status capability returns no customer contact fields.
  reset role;
  set local role anon;
  v_status := public.get_guest_commerce_order_status(v_public_token);
  if v_status->>'order_number' is null then raise exception 'Public order status is unavailable'; end if;
  if v_status ? 'email' or v_status ? 'phone' or v_status ? 'customer_id' then
    raise exception 'Public order status disclosed customer identifiers';
  end if;

  reset role;
  set local role service_role;

  -- Rate limit is per hashed client IP key, not per checkout idempotency key.
  for i in 1..10 loop
    v_rate_result := public.create_guest_commerce_order(
      'storefront-test','main','Rate Buyer','ratebuyer@example.invalid','+2348111111111',
      '[{"variant_id":"d5500000-0000-4000-8000-000000000601","quantity":1}]'::jsonb,
      'rate-order-key-' || lpad(i::text,4,'0'),
      'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      'flutterwave',
      'commerce_' || lpad(to_hex(i),32,'0')
    );
    if v_rate_result ? 'error' then raise exception 'Rate limit triggered before ten requests'; end if;
  end loop;

  v_rate_result := public.create_guest_commerce_order(
    'storefront-test','main','Rate Buyer','ratebuyer@example.invalid','+2348111111111',
    '[{"variant_id":"d5500000-0000-4000-8000-000000000601","quantity":1}]'::jsonb,
    'rate-order-key-0011',
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    'flutterwave',
    'commerce_' || lpad(to_hex(11),32,'0')
  );
  if v_rate_result->>'error' <> 'rate_limited' then
    raise exception 'Guest checkout rate limit did not block the eleventh attempt';
  end if;

  if public.fail_guest_commerce_payment_initialization(v_attempt_id) is not true then
    raise exception 'Guest payment failure recovery did not update the attempt';
  end if;
end;
$$;

reset role;
rollback;
