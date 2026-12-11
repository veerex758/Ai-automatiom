begin;

insert into auth.users(id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('d4400000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-payment-init@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by)
values ('d4400000-0000-4000-8000-000000000101','Payment Init Test','payment-init-test','d4400000-0000-4000-8000-000000000001');
insert into public.commerce_workspace_members(workspace_id,user_id,role)
values ('d4400000-0000-4000-8000-000000000101','d4400000-0000-4000-8000-000000000001','owner');
insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values ('d4400000-0000-4000-8000-000000000301','d4400000-0000-4000-8000-000000000101','pos','Init Test POS','active');
insert into public.commerce_inventory_locations(id,workspace_id,name)
values ('d4400000-0000-4000-8000-000000000401','d4400000-0000-4000-8000-000000000101','Main');
insert into public.commerce_products(id,workspace_id,title,status)
values ('d4400000-0000-4000-8000-000000000201','d4400000-0000-4000-8000-000000000101','Test Product','active');
insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values ('d4400000-0000-4000-8000-000000000202','d4400000-0000-4000-8000-000000000101','d4400000-0000-4000-8000-000000000201','PAY-INIT-01','Default',5000,'NGN');
insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values ('d4400000-0000-4000-8000-000000000101','d4400000-0000-4000-8000-000000000202','d4400000-0000-4000-8000-000000000401',5,0);

set local role authenticated;
select set_config('request.jwt.claim.sub','d4400000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"d4400000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_order uuid;
  v_first_attempt uuid;
  v_retry uuid;
  v_failed boolean;
  v_attempt_status text;
  v_order_payment_status text;
begin
  v_order := public.place_commerce_order(
    'd4400000-0000-4000-8000-000000000101',
    'd4400000-0000-4000-8000-000000000202',
    'd4400000-0000-4000-8000-000000000401',
    'd4400000-0000-4000-8000-000000000301',
    null,1,'payment-init-key-001','paystack'
  );

  v_first_attempt := public.attach_commerce_payment_reference(
    'd4400000-0000-4000-8000-000000000101',
    v_order,'paystack','commerce_payment_init_test'
  );

  v_failed := public.fail_commerce_payment_initialization(
    'd4400000-0000-4000-8000-000000000101',v_order,'paystack'
  );
  if v_failed is not true then raise exception 'Gateway rejection did not close the pending attempt'; end if;

  select status into v_attempt_status
  from public.commerce_payment_attempts where id=v_first_attempt;
  select payment_status into v_order_payment_status
  from public.commerce_orders where id=v_order;
  if v_attempt_status <> 'failed' or v_order_payment_status <> 'failed' then
    raise exception 'Payment rejection did not update both attempt and order state';
  end if;

  v_retry := public.create_commerce_payment_retry(
    'd4400000-0000-4000-8000-000000000101',v_order,'flutterwave'
  );
  if v_retry is null then raise exception 'Failed attempt could not be retried with another provider'; end if;

  v_failed := public.fail_commerce_payment_initialization(
    'd4400000-0000-4000-8000-000000000101',v_order,'flutterwave'
  );
  if v_failed is not false then raise exception 'An unreferenced retry was incorrectly marked as gateway-rejected'; end if;

  select payment_status into v_order_payment_status
  from public.commerce_orders where id=v_order;
  if v_order_payment_status <> 'pending' then
    raise exception 'New retry should leave payment pending until provider response';
  end if;
end;
$$;

reset role;
rollback;
