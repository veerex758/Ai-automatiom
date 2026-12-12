begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
  ('d8800000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-address-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('d8800000-0000-4000-8000-000000000002','authenticated','authenticated','commerce-address-outsider@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('d8800000-0000-4000-8000-000000000003','authenticated','authenticated','commerce-address-staff@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('d8800000-0000-4000-8000-000000000004','authenticated','authenticated','commerce-address-admin@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('d8800000-0000-4000-8000-000000000005','authenticated','authenticated','commerce-address-manager@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('d8800000-0000-4000-8000-000000000006','authenticated','authenticated','commerce-address-other-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('d8800000-0000-4000-8000-000000000101','Address Test','address-test','d8800000-0000-4000-8000-000000000001','NGN');
insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('d8800000-0000-4000-8000-000000000102','Other Merchant','other-merchant','d8800000-0000-4000-8000-000000000006','NGN');
insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
  ('d8800000-0000-4000-8000-000000000101','d8800000-0000-4000-8000-000000000001','owner'),
  ('d8800000-0000-4000-8000-000000000101','d8800000-0000-4000-8000-000000000003','staff'),
  ('d8800000-0000-4000-8000-000000000101','d8800000-0000-4000-8000-000000000004','admin'),
  ('d8800000-0000-4000-8000-000000000101','d8800000-0000-4000-8000-000000000005','manager'),
  ('d8800000-0000-4000-8000-000000000102','d8800000-0000-4000-8000-000000000006','owner');
insert into public.commerce_stores(id,workspace_id,name,slug,status)
values ('d8800000-0000-4000-8000-000000000201','d8800000-0000-4000-8000-000000000101','Address Store','main','active');
insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values ('d8800000-0000-4000-8000-000000000301','d8800000-0000-4000-8000-000000000101','online_store','Online Store','active');
insert into public.commerce_inventory_locations(id,workspace_id,name)
values ('d8800000-0000-4000-8000-000000000401','d8800000-0000-4000-8000-000000000101','Main');
insert into public.commerce_products(id,workspace_id,title,status)
values ('d8800000-0000-4000-8000-000000000501','d8800000-0000-4000-8000-000000000101','Address Item','active');
insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values ('d8800000-0000-4000-8000-000000000601','d8800000-0000-4000-8000-000000000101','d8800000-0000-4000-8000-000000000501','ADDR-001','Default',75000,'NGN');
insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values ('d8800000-0000-4000-8000-000000000101','d8800000-0000-4000-8000-000000000601','d8800000-0000-4000-8000-000000000401',7,0);

set local role service_role;

do $$
declare
  v_order jsonb;
  v_order_id uuid;
  v_token text;
  v_attached boolean;
begin
  v_order := public.create_guest_commerce_order(
    'address-test','main','Address Buyer','addressbuyer@example.invalid','+2348030000000',
    '[{"variant_id":"d8800000-0000-4000-8000-000000000601","quantity":1}]'::jsonb,
    'guest-address-order-001',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'paystack',
    'commerce_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  );
  v_order_id := (v_order->>'order_id')::uuid;
  v_token := v_order->>'public_token';

  v_attached := public.attach_guest_commerce_delivery_address(
    v_order_id,
    v_token,
    jsonb_build_object(
      'recipient_name','Address Buyer',
      'phone','+2348030000000',
      'address_line1','14 Example Street',
      'address_line2','Near the market',
      'city','Abuja',
      'region','FCT',
      'postal_code','900001',
      'country_code','NG'
    )
  );
  if v_attached is not true then raise exception 'Guest delivery address was not attached'; end if;

  -- Same order token cannot replace the address snapshot after order creation.
  v_attached := public.attach_guest_commerce_delivery_address(
    v_order_id,
    v_token,
    jsonb_build_object(
      'recipient_name','Changed Recipient',
      'phone','+2348999999999',
      'address_line1','99 Different Road',
      'city','Lagos',
      'region','Lagos',
      'country_code','NG'
    )
  );
  if v_attached is not true then raise exception 'Idempotent delivery-address attachment failed'; end if;

  perform set_config('test.guest_public_token', v_token, false);

  if has_function_privilege('anon','public.attach_guest_commerce_delivery_address(uuid,text,jsonb)','execute') then
    raise exception 'Anonymous users can attach guest delivery addresses';
  end if;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','d8800000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"d8800000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_count integer;
  v_recipient text;
  v_line text;
begin
  select count(*), min(recipient_name), min(address_line1)
  into v_count,v_recipient,v_line
  from public.commerce_order_addresses
  where workspace_id='d8800000-0000-4000-8000-000000000101';

  if v_count <> 1 or v_recipient <> 'Address Buyer' or v_line <> '14 Example Street' then
    raise exception 'Workspace owner cannot read the original delivery-address snapshot';
  end if;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','d8800000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"d8800000-0000-4000-8000-000000000003","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_count integer;
begin
  select count(*) into v_count
  from public.commerce_order_addresses
  where workspace_id='d8800000-0000-4000-8000-000000000101';

  if v_count <> 0 then
    raise exception 'Ordinary workspace staff can read full delivery addresses';
  end if;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','d8800000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"d8800000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_count integer;
begin
  select count(*) into v_count from public.commerce_order_addresses;
  if v_count <> 0 then
    raise exception 'Non-member read another workspace delivery address';
  end if;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','d8800000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"sub":"d8800000-0000-4000-8000-000000000004","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_count integer;
begin
  select count(*) into v_count from public.commerce_order_addresses
  where workspace_id='d8800000-0000-4000-8000-000000000101';
  if v_count <> 1 then raise exception 'Workspace admin cannot read the authorized delivery address'; end if;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','d8800000-0000-4000-8000-000000000005',true);
select set_config('request.jwt.claims','{"sub":"d8800000-0000-4000-8000-000000000005","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_count integer;
begin
  select count(*) into v_count from public.commerce_order_addresses
  where workspace_id='d8800000-0000-4000-8000-000000000101';
  if v_count <> 1 then raise exception 'Workspace manager cannot read the authorized delivery address'; end if;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','d8800000-0000-4000-8000-000000000006',true);
select set_config('request.jwt.claims','{"sub":"d8800000-0000-4000-8000-000000000006","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_count integer;
begin
  select count(*) into v_count from public.commerce_order_addresses;
  if v_count <> 0 then raise exception 'A different merchant owner read another workspace delivery address'; end if;
end;
$$;

reset role;
set local role anon;

do $$
declare
  v_status jsonb;
begin
  if has_table_privilege('anon','public.commerce_order_addresses','select') then
    raise exception 'Anonymous users have direct delivery-address table access';
  end if;

  v_status := public.get_guest_commerce_order_status(current_setting('test.guest_public_token', true));
  if v_status ? 'address' or v_status ? 'phone' or v_status ? 'email'
    or v_status ? 'recipient_name' or v_status ? 'address_line1' or v_status ? 'address_line2'
    or v_status ? 'city' or v_status ? 'region' or v_status ? 'postal_code' or v_status ? 'country_code' then
    raise exception 'Public order status exposed delivery or contact details';
  end if;

  v_status := public.get_guest_commerce_order_status('00000000000000000000000000000000');
  if v_status is not null then
    raise exception 'A guessed/altered public token resolved an unrelated order';
  end if;

  begin
    perform count(*) from public.commerce_order_addresses;
    raise exception 'Anonymous users directly queried delivery addresses';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
rollback;
