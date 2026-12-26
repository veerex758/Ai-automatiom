begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
  ('e9900000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-cashier-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('e9900000-0000-4000-8000-000000000002','authenticated','authenticated','commerce-cashier-user@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('e9900000-0000-4000-8000-000000000101','Cashier Role Test','cashier-role-test','e9900000-0000-4000-8000-000000000001','NGN');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
  ('e9900000-0000-4000-8000-000000000101','e9900000-0000-4000-8000-000000000001','owner'),
  ('e9900000-0000-4000-8000-000000000101','e9900000-0000-4000-8000-000000000002','cashier');

insert into public.commerce_stores(id,workspace_id,name,slug,status)
values ('e9900000-0000-4000-8000-000000000201','e9900000-0000-4000-8000-000000000101','Private Web Store','private-store','active');

insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values
  ('e9900000-0000-4000-8000-000000000301','e9900000-0000-4000-8000-000000000101','pos','Counter','active'),
  ('e9900000-0000-4000-8000-000000000302','e9900000-0000-4000-8000-000000000101','online_store','Web store','active');

insert into public.commerce_inventory_locations(id,workspace_id,name)
values ('e9900000-0000-4000-8000-000000000401','e9900000-0000-4000-8000-000000000101','Counter');

insert into public.commerce_customers(id,workspace_id,full_name,email,phone)
values ('e9900000-0000-4000-8000-000000000901','e9900000-0000-4000-8000-000000000101','Private Buyer','buyer@example.invalid','+2348000000000');

insert into public.commerce_products(id,workspace_id,title,status)
values ('e9900000-0000-4000-8000-000000000501','e9900000-0000-4000-8000-000000000101','Cashier Test Product','active');

insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values ('e9900000-0000-4000-8000-000000000601','e9900000-0000-4000-8000-000000000101','e9900000-0000-4000-8000-000000000501','CASH-001','Default',1000,'NGN');

insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values ('e9900000-0000-4000-8000-000000000101','e9900000-0000-4000-8000-000000000601','e9900000-0000-4000-8000-000000000401',10,0);

insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
values (
  'e9900000-0000-4000-8000-000000000101',
  'e9900000-0000-4000-8000-000000000001',
  'test.owner_event',
  'workspace',
  'e9900000-0000-4000-8000-000000000101',
  '{}'::jsonb
);

set local role authenticated;
select set_config('request.jwt.claim.sub','e9900000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"e9900000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_owner_order uuid;
begin
  v_owner_order := public.place_commerce_multi_line_order(
    'e9900000-0000-4000-8000-000000000101',
    '[{"variant_id":"e9900000-0000-4000-8000-000000000601","quantity":1}]'::jsonb,
    'e9900000-0000-4000-8000-000000000401',
    'e9900000-0000-4000-8000-000000000301',
    null,
    'owner-transfer-01',
    'bank_transfer'
  );
  perform set_config('test.cashier.owner_order', v_owner_order::text, true);
end;
$$;

-- Authenticated merchants can read permitted delivery snapshots but cannot
-- insert them directly. Seed this private fixture as the privileged test session.
reset role;
do $$
declare
  v_owner_order uuid := current_setting('test.cashier.owner_order', true)::uuid;
begin
  insert into public.commerce_order_addresses(
    workspace_id, order_id, recipient_name, phone, address_line1, city, region, country_code
  )
  values (
    'e9900000-0000-4000-8000-000000000101',
    v_owner_order,
    'Private Recipient',
    '+2348000000000',
    '1 Private Road',
    'Lokoja',
    'Kogi',
    'NG'
  );
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub','e9900000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"e9900000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_owner_order uuid := current_setting('test.cashier.owner_order', true)::uuid;
  v_cashier_order uuid;
  v_count integer;
  v_attempt record;
  v_denied boolean;
begin
  v_cashier_order := public.place_commerce_multi_line_order_with_cash_tender(
    'e9900000-0000-4000-8000-000000000101',
    '[{"variant_id":"e9900000-0000-4000-8000-000000000601","quantity":1}]'::jsonb,
    'e9900000-0000-4000-8000-000000000401',
    'e9900000-0000-4000-8000-000000000301',
    null,
    'cashier-sale-001',
    1500
  );

  select pa.* into v_attempt
  from public.commerce_payment_attempts pa
  where pa.workspace_id = 'e9900000-0000-4000-8000-000000000101'
    and pa.order_id = v_cashier_order
    and pa.provider = 'cash';

  if not found or v_attempt.status <> 'succeeded'
    or v_attempt.cash_tendered_minor <> 1500
    or v_attempt.cash_change_minor <> 500 then
    raise exception 'Cashier sale did not record the cash received and correct change';
  end if;

  if not exists (
    select 1 from public.commerce_orders o
    where o.id = v_cashier_order and o.created_by = auth.uid()
      and o.payment_status = 'paid'
  ) then
    raise exception 'Cashier order does not retain cashier attribution or verified cash-paid status';
  end if;

  select count(*) into v_count from public.commerce_orders;
  if v_count <> 1 then raise exception 'Cashier can read another operator''s order'; end if;

  select count(*) into v_count from public.commerce_order_items;
  if v_count <> 1 then raise exception 'Cashier can read another operator''s order items'; end if;

  select count(*) into v_count from public.commerce_payment_attempts;
  if v_count <> 1 then raise exception 'Cashier can read another operator''s payment attempts'; end if;

  select count(*) into v_count from public.commerce_customers;
  if v_count <> 0 then raise exception 'Cashier can read the customer directory'; end if;

  select count(*) into v_count from public.commerce_products;
  if v_count <> 1 then raise exception 'Cashier cannot read products needed for POS'; end if;

  select count(*) into v_count from public.commerce_product_variants;
  if v_count <> 1 then raise exception 'Cashier cannot read variants needed for POS'; end if;

  select count(*) into v_count from public.commerce_inventory_locations;
  if v_count <> 1 then raise exception 'Cashier cannot read the POS inventory location'; end if;

  select count(*) into v_count from public.commerce_inventory_levels;
  if v_count <> 1 then raise exception 'Cashier cannot read POS stock availability'; end if;

  select count(*) into v_count from public.commerce_order_addresses;
  if v_count <> 0 then raise exception 'Cashier can read delivery addresses'; end if;

  select count(*) into v_count from public.commerce_sales_channels;
  if v_count <> 1 then raise exception 'Cashier can read non-POS sales channels'; end if;

  select count(*) into v_count from public.commerce_workspace_members;
  if v_count <> 1 then raise exception 'Cashier can read other team memberships'; end if;

  select count(*) into v_count from public.commerce_stores;
  if v_count <> 0 then raise exception 'Cashier can read store administration records'; end if;

  v_denied := false;
  begin
    perform public.get_or_create_commerce_customer(
      'e9900000-0000-4000-8000-000000000101',
      'Unapproved Buyer',
      null,
      '+2348000000001'
    );
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'Cashier modified or probed the customer directory through the WhatsApp RPC'; end if;

  select count(*) into v_count from public.commerce_audit_logs;
  if v_count <> 0 then raise exception 'Cashier can read workspace audit history'; end if;

  -- Direct table writes must also be blocked, even if the browser action is bypassed.
  update public.commerce_products
  set title = 'Unauthorised cashier edit'
  where id = 'e9900000-0000-4000-8000-000000000501';

  update public.commerce_product_variants
  set price_minor = 1
  where id = 'e9900000-0000-4000-8000-000000000601';

  update public.commerce_inventory_locations
  set name = 'Unauthorised cashier location'
  where id = 'e9900000-0000-4000-8000-000000000401';

  update public.commerce_sales_channels
  set display_name = 'Unauthorised cashier channel'
  where id = 'e9900000-0000-4000-8000-000000000301';

  v_denied := false;
  begin
    perform public.place_commerce_multi_line_order(
      'e9900000-0000-4000-8000-000000000101',
      '[{"variant_id":"e9900000-0000-4000-8000-000000000601","quantity":1}]'::jsonb,
      'e9900000-0000-4000-8000-000000000401',
      'e9900000-0000-4000-8000-000000000301',
      null,
      'cashier-bank-transfer',
      'bank_transfer'
    );
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'Cashier created a non-cash order'; end if;

  v_denied := false;
  begin
    perform public.place_commerce_multi_line_order_with_cash_tender(
      'e9900000-0000-4000-8000-000000000101',
      '[{"variant_id":"e9900000-0000-4000-8000-000000000601","quantity":1}]'::jsonb,
      'e9900000-0000-4000-8000-000000000401',
      'e9900000-0000-4000-8000-000000000301',
      null,
      'owner-transfer-01',
      1500
    );
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'Cashier reused another operator''s order idempotency key'; end if;

  v_denied := false;
  begin
    perform public.update_commerce_order_status(
      'e9900000-0000-4000-8000-000000000101',
      v_cashier_order,
      'confirmed'
    );
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'Cashier changed an order state'; end if;

  v_denied := false;
  begin
    perform public.create_commerce_payment_retry(
      'e9900000-0000-4000-8000-000000000101',
      v_cashier_order,
      'paystack'
    );
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'Cashier created a gateway payment retry'; end if;
end;
$$;

reset role;

do $$
begin
  if not exists (
    select 1 from public.commerce_products
    where id = 'e9900000-0000-4000-8000-000000000501'
      and title = 'Cashier Test Product'
  ) then raise exception 'Cashier modified a catalogue product directly'; end if;

  if not exists (
    select 1 from public.commerce_product_variants
    where id = 'e9900000-0000-4000-8000-000000000601'
      and price_minor = 1000
  ) then raise exception 'Cashier modified variant pricing directly'; end if;

  if not exists (
    select 1 from public.commerce_inventory_locations
    where id = 'e9900000-0000-4000-8000-000000000401'
      and name = 'Counter'
  ) then raise exception 'Cashier modified an inventory location directly'; end if;

  if not exists (
    select 1 from public.commerce_sales_channels
    where id = 'e9900000-0000-4000-8000-000000000301'
      and display_name = 'Counter'
  ) then raise exception 'Cashier modified a sales channel directly'; end if;
end;
$$;

rollback;
