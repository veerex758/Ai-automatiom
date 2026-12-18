begin;

insert into auth.users(id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('d4400000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-returns-test@example.invalid','',now(),
  '{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('d4400000-0000-4000-8000-000000000101','Returns Test Workspace','returns-test-workspace','d4400000-0000-4000-8000-000000000001','NGN');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values ('d4400000-0000-4000-8000-000000000101','d4400000-0000-4000-8000-000000000001','owner');

insert into public.commerce_inventory_locations(id,workspace_id,name)
values ('d4400000-0000-4000-8000-000000000401','d4400000-0000-4000-8000-000000000101','Main location');

insert into public.commerce_products(id,workspace_id,title,status)
values ('d4400000-0000-4000-8000-000000000201','d4400000-0000-4000-8000-000000000101','Return test product','active');

insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values ('d4400000-0000-4000-8000-000000000202','d4400000-0000-4000-8000-000000000101',
  'd4400000-0000-4000-8000-000000000201','RET-001','Default',2500,'NGN');

insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values ('d4400000-0000-4000-8000-000000000101','d4400000-0000-4000-8000-000000000202',
  'd4400000-0000-4000-8000-000000000401',10,0);

insert into public.commerce_orders(id,workspace_id,order_number,idempotency_key,status,payment_status,currency,subtotal_minor,total_minor)
values ('d4400000-0000-4000-8000-000000000501','d4400000-0000-4000-8000-000000000101',
  'RET-TEST-001','returns-test-order-001','fulfilled','paid','NGN',5000,5000);

insert into public.commerce_order_items(id,workspace_id,order_id,variant_id,location_id,title_snapshot,sku_snapshot,quantity,unit_price_minor)
values ('d4400000-0000-4000-8000-000000000601','d4400000-0000-4000-8000-000000000101',
  'd4400000-0000-4000-8000-000000000501','d4400000-0000-4000-8000-000000000202',
  'd4400000-0000-4000-8000-000000000401','Return test product','RET-001',2,2500);

insert into public.commerce_payment_attempts(id,workspace_id,order_id,provider,provider_reference,amount_minor,currency,status,verified_at)
values ('d4400000-0000-4000-8000-000000000701','d4400000-0000-4000-8000-000000000101',
  'd4400000-0000-4000-8000-000000000501','paystack','returns-paystack-reference',5000,'NGN','succeeded',now());

set local role authenticated;
select set_config('request.jwt.claim.sub','d4400000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"d4400000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_refund uuid;
  v_duplicate uuid;
  v_partial uuid;
  v_return uuid;
  v_balance bigint;
  v_status text;
  v_stock integer;
  v_refund_reference text;
begin
  v_refund := public.create_commerce_refund_request(
    'd4400000-0000-4000-8000-000000000101',
    'd4400000-0000-4000-8000-000000000501',
    'd4400000-0000-4000-8000-000000000701',
    1000,
    'Customer returned one item',
    'returns-refund-idem-001'
  );
  v_duplicate := public.create_commerce_refund_request(
    'd4400000-0000-4000-8000-000000000101',
    'd4400000-0000-4000-8000-000000000501',
    'd4400000-0000-4000-8000-000000000701',
    1000,
    'Customer returned one item',
    'returns-refund-idem-001'
  );
  if v_refund <> v_duplicate then raise exception 'Refund idempotency key created a duplicate'; end if;
  select provider_refund_reference into v_refund_reference
  from public.commerce_refund_requests where id = v_refund;
  if v_refund_reference is null or v_refund_reference not like 'cmr_%' then
    raise exception 'Stable provider refund reference was not generated';
  end if;

  begin
    perform public.create_commerce_refund_request(
      'd4400000-0000-4000-8000-000000000101',
      'd4400000-0000-4000-8000-000000000501',
      'd4400000-0000-4000-8000-000000000701',
      2000,
      'Different amount with same idempotency key',
      'returns-refund-idem-001'
    );
    raise exception 'Idempotency key reuse with a different payload was accepted';
  exception when unique_violation then null;
  end;

  begin
    perform public.create_commerce_refund_request(
      'd4400000-0000-4000-8000-000000000101',
      'd4400000-0000-4000-8000-000000000501',
      'd4400000-0000-4000-8000-000000000701',
      5000,
      'Over-refund attempt',
      'returns-refund-idem-over'
    );
    raise exception 'Refund exceeding original payment balance was accepted';
  exception when check_violation then null;
  end;

  begin
    perform public.update_commerce_refund_submission(v_refund,'succeeded','12345','provider-ref');
    raise exception 'Authenticated merchant updated provider refund outcome directly';
  exception when insufficient_privilege then null;
  end;

  v_return := public.create_commerce_return_request(
    'd4400000-0000-4000-8000-000000000101',
    'd4400000-0000-4000-8000-000000000601',
    1,
    'Item arrived damaged'
  );

  begin
    perform public.create_commerce_return_request(
      'd4400000-0000-4000-8000-000000000101',
      'd4400000-0000-4000-8000-000000000601',
      2,
      'Request more units than were purchased'
    );
    raise exception 'Return request exceeded unreturned line quantity';
  exception when check_violation then null;
  end;

  perform public.transition_commerce_return_request(
    'd4400000-0000-4000-8000-000000000101', v_return, 'approved', false
  );
  perform public.transition_commerce_return_request(
    'd4400000-0000-4000-8000-000000000101', v_return, 'received', true
  );

  select quantity_on_hand into v_stock from public.commerce_inventory_levels
  where workspace_id='d4400000-0000-4000-8000-000000000101'
    and variant_id='d4400000-0000-4000-8000-000000000202'
    and location_id='d4400000-0000-4000-8000-000000000401';
  if v_stock <> 11 then raise exception 'Received return did not restock inventory exactly once'; end if;

  begin
    perform public.transition_commerce_return_request(
      'd4400000-0000-4000-8000-000000000101', v_return, 'received', true
    );
    raise exception 'Already received return was processed twice';
  exception when check_violation then null;
  end;
end;
$$;

reset role;
set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);

do $$
declare
  v_partial uuid;
  v_full uuid;
  v_status text;
begin
  select id into v_partial from public.commerce_refund_requests
  where idempotency_key='returns-refund-idem-001';
  if public.update_commerce_refund_submission(v_partial,'processing','12345','provider-ref') is not true then
    raise exception 'Provider refund submission was not recorded';
  end if;
  if public.update_commerce_refund_submission(v_partial,'succeeded','12345','provider-ref') is not true then
    raise exception 'Provider-confirmed partial refund was not recorded';
  end if;

  select payment_status into v_status from public.commerce_orders
  where id='d4400000-0000-4000-8000-000000000501';
  if v_status <> 'paid' then raise exception 'Partial refund incorrectly marked the entire order refunded'; end if;

  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','d4400000-0000-4000-8000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"d4400000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);
  v_full := public.create_commerce_refund_request(
    'd4400000-0000-4000-8000-000000000101',
    'd4400000-0000-4000-8000-000000000501',
    'd4400000-0000-4000-8000-000000000701',
    4000,
    'Complete the remaining refund',
    'returns-refund-idem-002'
  );

  reset role;
  set local role service_role;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  perform public.update_commerce_refund_submission(v_full,'processing','12346','provider-ref-2');
  perform public.update_commerce_refund_submission(v_full,'succeeded','12346','provider-ref-2');

  select payment_status into v_status from public.commerce_orders
  where id='d4400000-0000-4000-8000-000000000501';
  if v_status <> 'refunded' then raise exception 'Full provider-confirmed refund did not update order payment status'; end if;
end;
$$;

reset role;
rollback;
