begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('d7700000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-retry-test@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('d7700000-0000-4000-8000-000000000101','Guest Retry Test','guest-retry-test','d7700000-0000-4000-8000-000000000001','NGN');
insert into public.commerce_workspace_members(workspace_id,user_id,role)
values ('d7700000-0000-4000-8000-000000000101','d7700000-0000-4000-8000-000000000001','owner');
insert into public.commerce_stores(id,workspace_id,name,slug,status)
values ('d7700000-0000-4000-8000-000000000201','d7700000-0000-4000-8000-000000000101','Retry Store','main','active');
insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values ('d7700000-0000-4000-8000-000000000301','d7700000-0000-4000-8000-000000000101','online_store','Online Store','active');
insert into public.commerce_inventory_locations(id,workspace_id,name)
values ('d7700000-0000-4000-8000-000000000401','d7700000-0000-4000-8000-000000000101','Main');
insert into public.commerce_products(id,workspace_id,title,status)
values ('d7700000-0000-4000-8000-000000000501','d7700000-0000-4000-8000-000000000101','Retry Item','active');
insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values ('d7700000-0000-4000-8000-000000000601','d7700000-0000-4000-8000-000000000101','d7700000-0000-4000-8000-000000000501','RETRY-001','Default',125000,'NGN');
insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values ('d7700000-0000-4000-8000-000000000101','d7700000-0000-4000-8000-000000000601','d7700000-0000-4000-8000-000000000401',5,0);

set local role service_role;

do $$
declare
  v_order jsonb;
  v_retry jsonb;
  v_duplicate jsonb;
  v_order_id uuid;
  v_first_attempt uuid;
  v_retry_attempt uuid;
  v_token text;
  v_customer_email text;
  v_attempts integer;
  v_pending integer;
  v_status jsonb;
  v_environment text;
  v_mismatch jsonb;
begin
  v_order := public.create_guest_commerce_order(
    'guest-retry-test','main','Retry Buyer','retrybuyer@example.invalid','+2348123456789',
    '[{"variant_id":"d7700000-0000-4000-8000-000000000601","quantity":1}]'::jsonb,
    'guest-retry-order-01',
    'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
    'paystack',
    'commerce-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  );

  v_order_id := (v_order->>'order_id')::uuid;
  v_first_attempt := (v_order->>'payment_attempt_id')::uuid;
  v_token := v_order->>'public_token';

  if public.fail_guest_commerce_payment_initialization(v_first_attempt) is not true then
    raise exception 'Could not mark the first guest payment as failed';
  end if;

  v_retry := public.create_guest_commerce_payment_retry(
    v_token,
    'flutterwave',
    'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
    'commerce-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    'sandbox'
  );

  if (v_retry->>'existing')::boolean is true then
    raise exception 'First retry should create a new payment attempt';
  end if;
  if (v_retry->>'order_id')::uuid <> v_order_id then
    raise exception 'Payment retry created a new order instead of reusing the original';
  end if;
  v_retry_attempt := (v_retry->>'payment_attempt_id')::uuid;
  if v_retry_attempt = v_first_attempt then
    raise exception 'Payment retry reused the failed attempt ID';
  end if;
  if v_retry->>'provider_environment' is distinct from 'sandbox' then
    raise exception 'Retry result did not preserve the configured sandbox environment';
  end if;
  select provider_environment into v_environment
  from public.commerce_payment_attempts
  where id=v_retry_attempt and workspace_id='d7700000-0000-4000-8000-000000000101';
  if v_environment is distinct from 'sandbox' then
    raise exception 'Retry payment attempt did not persist the configured sandbox environment';
  end if;
  v_customer_email := v_retry->>'customer_email';
  if v_customer_email <> 'retrybuyer@example.invalid' then
    raise exception 'Server-only retry did not return the order email to the server';
  end if;

  v_duplicate := public.create_guest_commerce_payment_retry(
    v_token,
    'paystack',
    'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    'commerce-cccccccccccccccccccccccccccccccc',
    'sandbox'
  );

  if (v_duplicate->>'existing')::boolean is not true
    or (v_duplicate->>'payment_attempt_id')::uuid <> v_retry_attempt then
    raise exception 'Duplicate retry did not return the existing pending attempt';
  end if;

  v_mismatch := public.create_guest_commerce_payment_retry(
    v_token,
    'paystack',
    'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
    'commerce-eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
    'production'
  );
  if v_mismatch->>'error' is distinct from 'payment_environment_mismatch' then
    raise exception 'Retry accepted a payment environment different from the existing pending attempt';
  end if;

  select count(*), count(*) filter (where status='pending')
  into v_attempts, v_pending
  from public.commerce_payment_attempts
  where workspace_id='d7700000-0000-4000-8000-000000000101'
    and order_id=v_order_id;

  if v_attempts <> 2 or v_pending <> 1 then
    raise exception 'Expected exactly two attempts and one pending attempt, got %, %',v_attempts,v_pending;
  end if;

  select payment_status into v_customer_email
  from public.commerce_orders where id=v_order_id;
  if v_customer_email <> 'pending' then
    raise exception 'Order did not return to pending payment state';
  end if;

  reset role;
  set local role anon;
  v_status := public.get_guest_commerce_order_status(v_token);
  if v_status->>'order_number' is null
    or v_status ? 'email'
    or v_status ? 'phone' then
    raise exception 'Public order status is missing or leaks customer contact data';
  end if;

  begin
    perform public.create_guest_commerce_payment_retry(
      v_token,'paystack',
      'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
      'commerce-dddddddddddddddddddddddddddddddd',
      'sandbox'
    );
    raise exception 'Anonymous role can invoke guest payment retry';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
rollback;
