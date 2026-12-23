begin;

insert into auth.users(id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('d3300000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'commerce-order-test@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id, name, slug, created_by)
values ('d3300000-0000-4000-8000-000000000101', 'Order Test Workspace', 'order-test-workspace', 'd3300000-0000-4000-8000-000000000001');
insert into public.commerce_workspace_members(workspace_id, user_id, role)
values ('d3300000-0000-4000-8000-000000000101', 'd3300000-0000-4000-8000-000000000001', 'owner');
insert into public.commerce_sales_channels(id, workspace_id, kind, display_name, status)
values ('d3300000-0000-4000-8000-000000000301', 'd3300000-0000-4000-8000-000000000101', 'pos', 'Test POS', 'active');
insert into public.commerce_inventory_locations(id, workspace_id, name)
values ('d3300000-0000-4000-8000-000000000401', 'd3300000-0000-4000-8000-000000000101', 'Test location');
insert into public.commerce_products(id, workspace_id, title, status)
values ('d3300000-0000-4000-8000-000000000201', 'd3300000-0000-4000-8000-000000000101', 'Test item', 'active');
insert into public.commerce_product_variants(id, workspace_id, product_id, sku, title, price_minor, currency)
values ('d3300000-0000-4000-8000-000000000202', 'd3300000-0000-4000-8000-000000000101',
'd3300000-0000-4000-8000-000000000201', 'TEST-001', 'Default', 1500, 'NGN');
insert into public.commerce_inventory_levels(workspace_id, variant_id, location_id, quantity_on_hand, quantity_reserved)
values ('d3300000-0000-4000-8000-000000000101', 'd3300000-0000-4000-8000-000000000202',
'd3300000-0000-4000-8000-000000000401', 10, 0);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'd3300000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"d3300000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}', true);

do $$
declare
  v_cash_order uuid;
  v_duplicate_order uuid;
  v_gateway_order uuid;
  v_failed_order uuid;
  v_payment_attempt uuid;
  v_new_retry uuid;
  v_webhook_result boolean;
  v_count integer;
  v_on_hand integer;
  v_reserved integer;
  v_retry_debug jsonb;
begin
  -- Cash POS transaction is idempotent and reserves stock once.
  v_cash_order := public.place_commerce_order(
    'd3300000-0000-4000-8000-000000000101',
    'd3300000-0000-4000-8000-000000000202',
    'd3300000-0000-4000-8000-000000000401',
    'd3300000-0000-4000-8000-000000000301',
    null, 2, 'cash-order-key-001', 'cash'
  );
  v_duplicate_order := public.place_commerce_order(
    'd3300000-0000-4000-8000-000000000101',
    'd3300000-0000-4000-8000-000000000202',
    'd3300000-0000-4000-8000-000000000401',
    'd3300000-0000-4000-8000-000000000301',
    null, 2, 'cash-order-key-001', 'cash'
  );
  if v_cash_order <> v_duplicate_order then raise exception 'Idempotent retry returned a different order'; end if;
  select quantity_on_hand, quantity_reserved into v_on_hand, v_reserved
  from public.commerce_inventory_levels
  where workspace_id='d3300000-0000-4000-8000-000000000101'
    and variant_id='d3300000-0000-4000-8000-000000000202'
    and location_id='d3300000-0000-4000-8000-000000000401';
  if v_on_hand <> 10 or v_reserved <> 2 then raise exception 'Duplicate order changed stock more than once'; end if;

  perform public.update_commerce_order_status('d3300000-0000-4000-8000-000000000101', v_cash_order, 'confirmed');
  perform public.update_commerce_order_status('d3300000-0000-4000-8000-000000000101', v_cash_order, 'processing');
  perform public.update_commerce_order_status('d3300000-0000-4000-8000-000000000101', v_cash_order, 'fulfilled');

  select quantity_on_hand, quantity_reserved into v_on_hand, v_reserved
  from public.commerce_inventory_levels
  where workspace_id='d3300000-0000-4000-8000-000000000101'
    and variant_id='d3300000-0000-4000-8000-000000000202'
    and location_id='d3300000-0000-4000-8000-000000000401';
  if v_on_hand <> 8 or v_reserved <> 0 then raise exception 'Fulfilment did not decrement inventory correctly'; end if;

  -- Unpaid gateway orders cannot be fulfilled.
  v_gateway_order := public.place_commerce_order(
    'd3300000-0000-4000-8000-000000000101',
    'd3300000-0000-4000-8000-000000000202',
    'd3300000-0000-4000-8000-000000000401',
    'd3300000-0000-4000-8000-000000000301',
    null, 2, 'gateway-order-key-02', 'paystack'
  );
  perform public.update_commerce_order_status('d3300000-0000-4000-8000-000000000101', v_gateway_order, 'confirmed');
  perform public.update_commerce_order_status('d3300000-0000-4000-8000-000000000101', v_gateway_order, 'processing');
  begin
    perform public.update_commerce_order_status('d3300000-0000-4000-8000-000000000101', v_gateway_order, 'fulfilled');
    raise exception 'Unpaid order was fulfilled';
  exception when check_violation then null;
  end;

  v_payment_attempt := public.attach_commerce_payment_reference(
    'd3300000-0000-4000-8000-000000000101', v_gateway_order, 'paystack', 'test-paystack-ref-002'
  );

  reset role;
  set local role service_role;
  v_webhook_result := public.process_commerce_payment_webhook(
    'paystack', 'test-event-002', 'test-paystack-ref-002', 'succeeded', 3000, 'NGN',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  );
  if v_webhook_result is not true then raise exception 'Valid gateway event was not applied'; end if;
  v_webhook_result := public.process_commerce_payment_webhook(
    'paystack', 'test-event-002', 'test-paystack-ref-002', 'succeeded', 3000, 'NGN',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  );
  if v_webhook_result is not false then raise exception 'Duplicate gateway event was processed twice'; end if;

  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', 'd3300000-0000-4000-8000-000000000001', true);
  perform set_config('request.jwt.claims', '{"sub":"d3300000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}', true);
  perform public.update_commerce_order_status('d3300000-0000-4000-8000-000000000101', v_gateway_order, 'fulfilled');

  select quantity_on_hand, quantity_reserved into v_on_hand, v_reserved
  from public.commerce_inventory_levels
  where workspace_id='d3300000-0000-4000-8000-000000000101'
    and variant_id='d3300000-0000-4000-8000-000000000202'
    and location_id='d3300000-0000-4000-8000-000000000401';
  if v_on_hand <> 6 or v_reserved <> 0 then raise exception 'Paid order fulfilment did not settle stock'; end if;

  -- Failed gateway payments can be retried, but only one pending attempt is allowed.
  v_failed_order := public.place_commerce_order(
    'd3300000-0000-4000-8000-000000000101',
    'd3300000-0000-4000-8000-000000000202',
    'd3300000-0000-4000-8000-000000000401',
    'd3300000-0000-4000-8000-000000000301',
    null, 1, 'failed-order-key-03', 'flutterwave'
  );
  perform public.attach_commerce_payment_reference(
    'd3300000-0000-4000-8000-000000000101', v_failed_order, 'flutterwave', 'test-flw-ref-003'
  );

  reset role;
  set local role service_role;
  v_webhook_result := public.process_commerce_payment_webhook(
    'flutterwave', 'test-flw-event-003', 'test-flw-ref-003', 'failed', 1500, 'NGN',
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  );
  if v_webhook_result is not true then raise exception 'Failed payment event not recorded'; end if;

  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', 'd3300000-0000-4000-8000-000000000001', true);
  perform set_config('request.jwt.claims', '{"sub":"d3300000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}', true);
  select jsonb_build_object(
    'status',o.status,
    'payment_status',o.payment_status,
    'reservation_expires_at',o.reservation_expires_at,
    'recovery_status',o.reservation_recovery_status,
    'attempts',coalesce((
      select jsonb_agg(jsonb_build_object('status',pa.status,'provider_reference',pa.provider_reference))
      from public.commerce_payment_attempts pa
      where pa.workspace_id=o.workspace_id and pa.order_id=o.id
    ),'[]'::jsonb)
  ) into v_retry_debug
  from public.commerce_orders o
  where o.id=v_failed_order and o.workspace_id='d3300000-0000-4000-8000-000000000101';
  raise notice 'Payment retry fixture: %',v_retry_debug;

  v_new_retry := public.create_commerce_payment_retry(
    'd3300000-0000-4000-8000-000000000101', v_failed_order, 'flutterwave'
  );
  if v_new_retry is null then raise exception 'Payment retry did not create a new attempt'; end if;

  begin
    perform public.create_commerce_payment_retry(
      'd3300000-0000-4000-8000-000000000101', v_failed_order, 'paystack'
    );
    raise exception 'A second provider attempt was created while one was pending';
  exception when sqlstate '55000' then null;
  end;

  -- Cannot reduce stock beneath the active reservation.
  begin
    perform public.adjust_commerce_inventory(
      'd3300000-0000-4000-8000-000000000101',
      'd3300000-0000-4000-8000-000000000202',
      'd3300000-0000-4000-8000-000000000401',
      -7,
      'test over-adjustment'
    );
    raise exception 'Inventory adjustment breached reservation';
  exception when check_violation then null;
  end;
  perform public.update_commerce_order_status('d3300000-0000-4000-8000-000000000101', v_failed_order, 'cancelled');
end;
$$;

reset role;
rollback;
