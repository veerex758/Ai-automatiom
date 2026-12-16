-- Shipbubble shipment acceptance: quote persistence, one-time booking,
-- failure reconciliation, tenant boundaries and privacy of public order tracking.
-- Fixtures and all shipment changes are rolled back.

begin;

insert into auth.users(
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
)
values
  ('f1100000-0000-4000-8000-000000000001','authenticated','authenticated','ship-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('f1100000-0000-4000-8000-000000000002','authenticated','authenticated','ship-staff@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('f1100000-0000-4000-8000-000000000003','authenticated','authenticated','other-tenant@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now());

insert into public.commerce_workspaces(id,name,slug,default_currency,created_by)
values
  ('f1100000-0000-4000-8000-000000000101','Shipbubble Test Shop','shipbubble-test','NGN','f1100000-0000-4000-8000-000000000001'),
  ('f1100000-0000-4000-8000-000000000102','Other Tenant','other-tenant','NGN','f1100000-0000-4000-8000-000000000003');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
  ('f1100000-0000-4000-8000-000000000101','f1100000-0000-4000-8000-000000000001','owner'),
  ('f1100000-0000-4000-8000-000000000101','f1100000-0000-4000-8000-000000000002','staff'),
  ('f1100000-0000-4000-8000-000000000102','f1100000-0000-4000-8000-000000000003','owner');

insert into public.commerce_orders(
  id,workspace_id,order_number,idempotency_key,status,payment_status,
  currency,subtotal_minor,total_minor,public_token
)
values
  ('f1100000-0000-4000-8000-000000000201','f1100000-0000-4000-8000-000000000101',
   'NG-TEST-001','shipbubble-order-001','confirmed','paid','NGN',250000,250000,
   'f1100000000000000000000000000001'),
  ('f1100000-0000-4000-8000-000000000202','f1100000-0000-4000-8000-000000000101',
   'NG-TEST-002','shipbubble-order-002','processing','paid','NGN',500000,500000,
   'f1100000000000000000000000000002');

insert into public.commerce_order_addresses(
  workspace_id,order_id,recipient_name,phone,address_line1,city,region,country_code
)
values
  ('f1100000-0000-4000-8000-000000000101','f1100000-0000-4000-8000-000000000201',
   'Buyer One','+2348011111111','10 Example Road','Lagos','Lagos','NG'),
  ('f1100000-0000-4000-8000-000000000101','f1100000-0000-4000-8000-000000000202',
   'Buyer Two','+2348022222222','20 Sample Avenue','Abuja','FCT','NG');

set local role authenticated;
select set_config('request.jwt.claim.sub','f1100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"f1100000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_first_shipment uuid;
  v_second_shipment uuid;
  v_book jsonb;
  v_visible jsonb;
  v_status jsonb;
  v_count integer;
begin
  if has_table_privilege('authenticated','public.commerce_shipments','select')
    or has_table_privilege('anon','public.commerce_shipments','select') then
    raise exception 'Shipment rows must not be directly selectable by API roles';
  end if;

  if not exists (
    select 1 from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'commerce_shipments' and c.relrowsecurity
  ) then
    raise exception 'Shipment records must have RLS enabled';
  end if;

  v_first_shipment := public.save_commerce_shipment_quote(
    'f1100000-0000-4000-8000-000000000101',
    'f1100000-0000-4000-8000-000000000201',
    'sb_private_request_token_order_one',
    '[{"courier_id":"17","courier_name":"Courier One","service_code":"courier-one","service_type":"pickup","customer_price_minor":183000,"provider_charge_minor":40000,"currency":"NGN","pickup_eta":"Tomorrow","delivery_eta":"1-2 days"}]'::jsonb,
    987001,987002,current_date + 1,3,1.25,
    '{"length":30,"width":20,"height":12}'::jsonb
  );

  if v_first_shipment is null then
    raise exception 'First Shipbubble quote was not persisted';
  end if;

  v_visible := public.get_commerce_shipments('f1100000-0000-4000-8000-000000000101');
  if jsonb_array_length(v_visible) <> 1
    or v_visible->0->>'id' <> v_first_shipment::text
    or v_visible::text ilike '%sb_private_request_token_order_one%'
    or v_visible::text ilike '%sender_address_code%'
    or v_visible::text ilike '%receiver_address_code%' then
    raise exception 'Merchant shipment summary is missing quote data or exposes private provider fields';
  end if;

  v_book := public.begin_commerce_shipment_booking(
    'f1100000-0000-4000-8000-000000000101',
    v_first_shipment,'courier-one','17'
  );

  if v_book->>'request_token' <> 'sb_private_request_token_order_one'
    or v_book->'selected_quote'->>'service_code' <> 'courier-one' then
    raise exception 'Booking claim did not return the stored provider request and selected quote';
  end if;

  perform public.mark_commerce_shipment_booking_unknown(
    'f1100000-0000-4000-8000-000000000101',v_first_shipment
  );

  v_visible := public.get_commerce_shipments('f1100000-0000-4000-8000-000000000101');
  if jsonb_array_length(v_visible) <> 1
    or v_visible->0->>'id' <> v_first_shipment::text
    or v_visible->0->>'status' <> 'booking_unknown' then
    raise exception 'Ambiguous booking outcome was not marked for manual reconciliation';
  end if;

  begin
    perform public.begin_commerce_shipment_booking(
      'f1100000-0000-4000-8000-000000000101',
      v_first_shipment,'courier-one','17'
    );
    raise exception 'A booking with an unknown outcome must not be retried automatically';
  exception when check_violation then
    null;
  end;

  v_second_shipment := public.save_commerce_shipment_quote(
    'f1100000-0000-4000-8000-000000000101',
    'f1100000-0000-4000-8000-000000000202',
    'sb_private_request_token_order_two',
    '[{"courier_id":"22","courier_name":"Courier Two","service_code":"courier-two","service_type":"pickup","customer_price_minor":250000,"provider_charge_minor":80000,"currency":"NGN","pickup_eta":"Tomorrow","delivery_eta":"2 days"}]'::jsonb,
    987003,987004,current_date + 1,3,2.5,
    '{"length":40,"width":25,"height":18}'::jsonb
  );

  v_book := public.begin_commerce_shipment_booking(
    'f1100000-0000-4000-8000-000000000101',
    v_second_shipment,'courier-two','22'
  );

  if v_book->>'request_token' <> 'sb_private_request_token_order_two' then
    raise exception 'Second booking claim returned the wrong provider request token';
  end if;

  if public.complete_commerce_shipment_booking(
    'f1100000-0000-4000-8000-000000000101',
    v_second_shipment,'SB-EXT-ORDER-002','TRACK-002',
    'https://tracking.example.invalid/track/SB-EXT-ORDER-002'
  ) is not true then
    raise exception 'Confirmed courier booking could not be persisted';
  end if;

  select public.get_guest_commerce_order_status('f1100000000000000000000000000002')
    into v_status;

  if v_status->'shipment'->>'status' <> 'booked'
    or v_status->'shipment'->>'courier_name' <> 'Courier Two'
    or v_status->'shipment'->>'tracking_reference' <> 'TRACK-002'
    or v_status->'shipment'->>'tracking_url' <> 'https://tracking.example.invalid/track/SB-EXT-ORDER-002' then
    raise exception 'Private buyer order status did not expose the confirmed shipment tracking details';
  end if;

  if v_status::text ilike '%sb_private_request_token_order_two%'
    or v_status::text ilike '%sender_address_code%'
    or v_status::text ilike '%receiver_address_code%'
    or v_status::text ilike '%Buyer Two%'
    or v_status::text ilike '%+2348022222222%' then
    raise exception 'Public order status exposed provider credentials or delivery PII';
  end if;

  select public.get_guest_commerce_order_status('f1100000000000000000000000000001')
    into v_status;
  if v_status ? 'shipment' and v_status->'shipment' <> 'null'::jsonb then
    raise exception 'A shipment with an unknown booking outcome must not be shown as confirmed to the buyer';
  end if;
end;
$$;

-- Staff cannot create quotes or read shipment summaries.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','f1100000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"f1100000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
begin
  begin
    perform public.get_commerce_shipments('f1100000-0000-4000-8000-000000000101');
    raise exception 'Staff must not read shipment management details';
  exception when insufficient_privilege then
    null;
  end;

  begin
    perform public.save_commerce_shipment_quote(
      'f1100000-0000-4000-8000-000000000101',
      'f1100000-0000-4000-8000-000000000201',
      'sb_another_private_request_token',
      '[{"courier_id":"17","courier_name":"Courier One","service_code":"courier-one","service_type":"pickup","customer_price_minor":183000,"provider_charge_minor":40000,"currency":"NGN"}]'::jsonb,
      987001,987002,current_date + 1,3,1.25,
      '{"length":30,"width":20,"height":12}'::jsonb
    );
    raise exception 'Staff must not create Shipbubble quotes';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

-- An unrelated tenant cannot read another workspace's shipment records.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','f1100000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"f1100000-0000-4000-8000-000000000003","role":"authenticated","aud":"authenticated"}',true);

do $$
begin
  begin
    perform public.get_commerce_shipments('f1100000-0000-4000-8000-000000000101');
    raise exception 'An unrelated tenant must not read shipment summaries';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

reset role;
rollback;
