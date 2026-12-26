begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('d9900000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-payment-test@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('d9900000-0000-4000-8000-000000000101','Payment Verification Test','payment-verification-test','d9900000-0000-4000-8000-000000000001','NGN');

insert into public.commerce_orders(
  id,workspace_id,order_number,idempotency_key,status,payment_status,currency,subtotal_minor,total_minor
)
values (
  'd9900000-0000-4000-8000-000000000201',
  'd9900000-0000-4000-8000-000000000101',
  'PAY-TEST-001','payment-verification-test-001','pending','pending','NGN',12500,12500
),(
  'd9900000-0000-4000-8000-000000000202',
  'd9900000-0000-4000-8000-000000000101',
  'PAY-TEST-002','payment-verification-test-002','pending','pending','NGN',9900,9900
);

insert into public.commerce_payment_attempts(
  id,workspace_id,order_id,provider,provider_reference,amount_minor,currency,status
)
values (
  'd9900000-0000-4000-8000-000000000301',
  'd9900000-0000-4000-8000-000000000101',
  'd9900000-0000-4000-8000-000000000201',
  'paystack','commerce-payment-test-reference',12500,'NGN','pending'
),(
  'd9900000-0000-4000-8000-000000000302',
  'd9900000-0000-4000-8000-000000000101',
  'd9900000-0000-4000-8000-000000000202',
  'paystack','commerce-payment-test-reference-002',9900,'NGN','pending'
);

set local role service_role;

do $$
declare
  v_result boolean;
  v_payment_status text;
  v_order_payment_status text;
begin
  -- A signed but underpaid event is not sufficient to fulfil the order.
  v_result := public.process_commerce_payment_webhook_v2(
    'paystack','payment-test-event-underpaid','commerce-payment-test-reference',
    'succeeded',12499,'NGN',repeat('a',64)
  );
  if v_result is not false then raise exception 'Underpaid webhook should not be processed'; end if;

  select status into v_payment_status from public.commerce_payment_attempts
  where id='d9900000-0000-4000-8000-000000000301';
  select payment_status into v_order_payment_status from public.commerce_orders
  where id='d9900000-0000-4000-8000-000000000201';
  if v_payment_status <> 'pending' or v_order_payment_status <> 'pending' then
    raise exception 'Underpaid webhook changed payment or order state';
  end if;

  begin
    perform public.process_commerce_payment_webhook_v2(
      'paystack','payment-test-event-null-status','commerce-payment-test-reference',
      null,12500,'NGN',repeat('c',64)
    );
    raise exception 'NULL payment status must be rejected';
  exception when invalid_parameter_value then
    null;
  end;

  -- Correctly verified amount and currency are accepted once.
  v_result := public.process_commerce_payment_webhook_v2(
    'paystack','payment-test-event-correct','commerce-payment-test-reference',
    'succeeded',12500,'NGN',repeat('b',64)
  );
  if v_result is not true then raise exception 'Correctly verified payment was not applied'; end if;

  -- Provider retries are idempotent.
  v_result := public.process_commerce_payment_webhook_v2(
    'paystack','payment-test-event-correct','commerce-payment-test-reference',
    'succeeded',12500,'NGN',repeat('b',64)
  );
  if v_result is not false then raise exception 'Duplicate webhook should be ignored'; end if;

  select status into v_payment_status from public.commerce_payment_attempts
  where id='d9900000-0000-4000-8000-000000000301';
  select payment_status into v_order_payment_status from public.commerce_orders
  where id='d9900000-0000-4000-8000-000000000201';
  if v_payment_status <> 'succeeded' or v_order_payment_status <> 'paid' then
    raise exception 'Verified payment did not update order state';
  end if;

  -- A later success must be able to supersede a previously recorded failure
  -- for the same provider transaction (eventual provider status propagation).
  v_result := public.process_commerce_payment_webhook_v2(
    'paystack','payment-test-event-initial-failure','commerce-payment-test-reference-002',
    'failed',9900,'NGN',repeat('d',64)
  );
  if v_result is not true then raise exception 'Initial failed payment event was not recorded'; end if;

  v_result := public.process_commerce_payment_webhook_v2(
    'paystack','payment-test-event-final-success','commerce-payment-test-reference-002',
    'succeeded',9900,'NGN',repeat('e',64)
  );
  if v_result is not true then raise exception 'Later successful payment event was not applied'; end if;

  select status into v_payment_status from public.commerce_payment_attempts
  where id='d9900000-0000-4000-8000-000000000302';
  select payment_status into v_order_payment_status from public.commerce_orders
  where id='d9900000-0000-4000-8000-000000000202';
  if v_payment_status <> 'succeeded' or v_order_payment_status <> 'paid' then
    raise exception 'Payment state did not recover from failed to succeeded';
  end if;
end;
$$;

reset role;
rollback;
