begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
 ('d9900000-0000-4000-8000-000000000001','authenticated','authenticated','inventory-ops-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d9900000-0000-4000-8000-000000000002','authenticated','authenticated','inventory-ops-staff@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d9900000-0000-4000-8000-000000000003','authenticated','authenticated','inventory-ops-warehouse@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('d9900000-0000-4000-8000-000000000101','Inventory Operations Test','inventory-operations-test','d9900000-0000-4000-8000-000000000001','NGN');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
 ('d9900000-0000-4000-8000-000000000101','d9900000-0000-4000-8000-000000000001','owner'),
 ('d9900000-0000-4000-8000-000000000101','d9900000-0000-4000-8000-000000000002','staff'),
 ('d9900000-0000-4000-8000-000000000101','d9900000-0000-4000-8000-000000000003','warehouse_operator');

insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values ('d9900000-0000-4000-8000-000000000301','d9900000-0000-4000-8000-000000000101','pos','Inventory Test POS','active');

insert into public.commerce_inventory_locations(id,workspace_id,name)
values
 ('d9900000-0000-4000-8000-000000000401','d9900000-0000-4000-8000-000000000101','Main Warehouse'),
 ('d9900000-0000-4000-8000-000000000402','d9900000-0000-4000-8000-000000000101','Retail Branch');

insert into public.commerce_products(id,workspace_id,title,status)
values ('d9900000-0000-4000-8000-000000000501','d9900000-0000-4000-8000-000000000101','Inventory Test Product','active');

insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values ('d9900000-0000-4000-8000-000000000601','d9900000-0000-4000-8000-000000000101','d9900000-0000-4000-8000-000000000501','INV-OPS-01','Default',2500,'NGN');

insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values
 ('d9900000-0000-4000-8000-000000000101','d9900000-0000-4000-8000-000000000601','d9900000-0000-4000-8000-000000000401',15,0);

set local role authenticated;
select set_config('request.jwt.claim.sub','d9900000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"d9900000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_transfer uuid;
  v_count uuid;
  v_rule uuid;
  v_order uuid;
  v_pending_order uuid;
  v_result record;
  v_status text;
  v_recovery_status text;
  v_on_hand integer;
  v_reserved integer;
  v_recommendation integer;
  v_attempt uuid;
  v_replenishment_rows integer;
begin
  -- A transfer removes stock only on dispatch and adds it only on receipt.
  v_transfer := public.create_commerce_inventory_transfer(
    'd9900000-0000-4000-8000-000000000101',
    'd9900000-0000-4000-8000-000000000401',
    'd9900000-0000-4000-8000-000000000402',
    '[{"variant_id":"d9900000-0000-4000-8000-000000000601","quantity":5}]'::jsonb,
    'Rebalance retail stock'
  );
  if (select status from public.commerce_inventory_transfers where id=v_transfer) <> 'draft' then
    raise exception 'New inventory transfer did not start as draft';
  end if;

  perform public.dispatch_commerce_inventory_transfer('d9900000-0000-4000-8000-000000000101',v_transfer);
  select quantity_on_hand,quantity_reserved into v_on_hand,v_reserved
  from public.commerce_inventory_levels
  where variant_id='d9900000-0000-4000-8000-000000000601'
    and location_id='d9900000-0000-4000-8000-000000000401';
  if v_on_hand <> 10 or v_reserved <> 0 then
    raise exception 'Dispatch did not deduct the source stock exactly once';
  end if;
  if exists (
    select 1 from public.commerce_inventory_levels
    where variant_id='d9900000-0000-4000-8000-000000000601'
      and location_id='d9900000-0000-4000-8000-000000000402'
  ) then
    raise exception 'In-transit stock appeared at the destination before receipt';
  end if;

  begin
    perform public.dispatch_commerce_inventory_transfer('d9900000-0000-4000-8000-000000000101',v_transfer);
    raise exception 'A dispatched transfer was dispatched twice';
  exception when check_violation then null;
  end;

  perform public.receive_commerce_inventory_transfer('d9900000-0000-4000-8000-000000000101',v_transfer);
  select quantity_on_hand,quantity_reserved into v_on_hand,v_reserved
  from public.commerce_inventory_levels
  where variant_id='d9900000-0000-4000-8000-000000000601'
    and location_id='d9900000-0000-4000-8000-000000000402';
  if v_on_hand <> 5 or v_reserved <> 0 then
    raise exception 'Receipt did not add the transferred stock exactly once';
  end if;
  if (select status from public.commerce_inventory_transfers where id=v_transfer) <> 'received' then
    raise exception 'Received transfer state was not persisted';
  end if;

  -- A cycle count writes an immutable snapshot and a variance adjustment.
  v_count := public.record_commerce_inventory_count(
    'd9900000-0000-4000-8000-000000000101',
    'd9900000-0000-4000-8000-000000000402',
    'd9900000-0000-4000-8000-000000000601',
    4,
    'Physical cycle count'
  );
  select quantity_on_hand into v_on_hand
  from public.commerce_inventory_levels
  where variant_id='d9900000-0000-4000-8000-000000000601'
    and location_id='d9900000-0000-4000-8000-000000000402';
  if v_on_hand <> 4 then raise exception 'Cycle count did not reconcile physical stock'; end if;
  if not exists (
    select 1 from public.commerce_inventory_count_lines
    where count_id=v_count and snapshot_on_hand=5 and counted_on_hand=4 and variance=-1
  ) then
    raise exception 'Cycle count snapshot or variance was not retained';
  end if;
  if not exists (
    select 1 from public.commerce_inventory_adjustments
    where variant_id='d9900000-0000-4000-8000-000000000601'
      and location_id='d9900000-0000-4000-8000-000000000402'
      and delta=-1 and reason like 'Cycle count %'
  ) then
    raise exception 'Cycle count did not create an inventory adjustment entry';
  end if;

  begin
    perform public.record_commerce_inventory_count(
      'd9900000-0000-4000-8000-000000000101',
      'd9900000-0000-4000-8000-000000000402',
      'd9900000-0000-4000-8000-000000000601',
      -1,
      'Invalid negative count'
    );
    raise exception 'Negative physical count was accepted';
  exception when invalid_parameter_value then null;
  end;

  -- Replenishment recommendations use available, not merely on-hand, stock.
  v_rule := public.upsert_commerce_inventory_reorder_rule(
    'd9900000-0000-4000-8000-000000000101',
    'd9900000-0000-4000-8000-000000000402',
    'd9900000-0000-4000-8000-000000000601',
    4,12,5,'Local supplier',true
  );
  select recommended_quantity into v_recommendation
  from public.get_commerce_inventory_replenishment('d9900000-0000-4000-8000-000000000101')
  where rule_id=v_rule;
  if v_recommendation <> 8 then
    raise exception 'Replenishment quantity should restore available stock to the target, got %',v_recommendation;
  end if;

  -- Inventory membership alone is insufficient: require the inventory.read
  -- permission before exposing replenishment quantities and supplier choices.
  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','d9900000-0000-4000-8000-000000000002',true);
  perform set_config('request.jwt.claims','{"sub":"d9900000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);
  begin
    perform 1 from public.get_commerce_inventory_replenishment(
      'd9900000-0000-4000-8000-000000000101'
    );
    raise exception 'Ordinary staff read inventory replenishment data without inventory.read';
  exception when insufficient_privilege then null;
  end;

  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','d9900000-0000-4000-8000-000000000003',true);
  perform set_config('request.jwt.claims','{"sub":"d9900000-0000-4000-8000-000000000003","role":"authenticated","aud":"authenticated"}',true);
  select count(*) into v_replenishment_rows
  from public.get_commerce_inventory_replenishment(
    'd9900000-0000-4000-8000-000000000101'
  );
  if v_replenishment_rows <> 1 then
    raise exception 'Warehouse operator with inventory.read could not read replenishment data';
  end if;

  -- Ordinary staff may read inventory, but cannot create transfers or rules.
  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','d9900000-0000-4000-8000-000000000002',true);
  perform set_config('request.jwt.claims','{"sub":"d9900000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);
  begin
    perform public.create_commerce_inventory_transfer(
      'd9900000-0000-4000-8000-000000000101',
      'd9900000-0000-4000-8000-000000000401',
      'd9900000-0000-4000-8000-000000000402',
      '[{"variant_id":"d9900000-0000-4000-8000-000000000601","quantity":1}]'::jsonb,
      null
    );
    raise exception 'Ordinary staff created an inventory transfer';
  exception when insufficient_privilege then null;
  end;

  -- Return to owner and create one failed order whose hold is past expiry.
  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','d9900000-0000-4000-8000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"d9900000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);
  v_order := public.place_commerce_order(
    'd9900000-0000-4000-8000-000000000101',
    'd9900000-0000-4000-8000-000000000601',
    'd9900000-0000-4000-8000-000000000401',
    'd9900000-0000-4000-8000-000000000301',
    null,2,'expired-inventory-order-01','paystack'
  );
  v_attempt := public.attach_commerce_payment_reference(
    'd9900000-0000-4000-8000-000000000101',v_order,'paystack','inventory-expired-ref-01'
  );
  if public.fail_commerce_payment_initialization(
    'd9900000-0000-4000-8000-000000000101',v_order,'paystack'
  ) is not true then raise exception 'Could not mark test payment attempt failed'; end if;
  -- A pending provider attempt, even with an old expiry, must retain the reservation.
  v_pending_order := public.place_commerce_order(
    'd9900000-0000-4000-8000-000000000101',
    'd9900000-0000-4000-8000-000000000601',
    'd9900000-0000-4000-8000-000000000401',
    'd9900000-0000-4000-8000-000000000301',
    null,1,'pending-inventory-order-02','flutterwave'
  );
  reset role;
  -- Authenticated workspace writes intentionally cannot change reservation-control
  -- timestamps; use the test database owner to make both fixtures expired.
  update public.commerce_orders
  set reservation_expires_at=now()-interval '1 minute'
  where id in (v_order,v_pending_order);

  set local role service_role;
  select * into v_result from public.release_expired_commerce_inventory_reservations(50);
  if v_result.released_count <> 1 or v_result.review_count <> 0 then
    raise exception 'Reservation worker should release one failed order and no others, got %, %',
      v_result.released_count,v_result.review_count;
  end if;

  select status,reservation_recovery_status into v_status,v_recovery_status
  from public.commerce_orders where id=v_order;
  if v_status <> 'cancelled' or v_recovery_status <> 'released' then
    raise exception 'Expired failed order was not cancelled with a released reservation';
  end if;
  if (select status from public.commerce_orders where id=v_order) <> 'cancelled' then
    raise exception 'Expired failed order was not cancelled';
  end if;
  select quantity_reserved into v_reserved
  from public.commerce_inventory_levels
  where variant_id='d9900000-0000-4000-8000-000000000601'
    and location_id='d9900000-0000-4000-8000-000000000401';
  if v_reserved <> 1 then
    raise exception 'Reservation recovery released the pending provider order or failed to release the terminal order; remaining reservation %',v_reserved;
  end if;
  if (select reservation_recovery_status from public.commerce_orders where id=v_pending_order) <> 'active' then
    raise exception 'Pending provider payment reservation was incorrectly recovered';
  end if;

  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','d9900000-0000-4000-8000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"d9900000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);
  begin
    perform public.create_commerce_payment_retry(
      'd9900000-0000-4000-8000-000000000101',v_order,'paystack'
    );
    raise exception 'Payment retry was allowed after inventory reservation release';
  exception when check_violation then null;
  end;
end;
$$;

reset role;
rollback;
