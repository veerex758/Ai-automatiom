-- Tenant isolation, payment gate, shipment event deduplication and privacy checks
-- for the checkout-owned shipment model. Every fixture is rolled back.

begin;

insert into auth.users(
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
)
values
 ('f2200000-0000-4000-8000-000000000001','authenticated','authenticated','supplier-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('f2200000-0000-4000-8000-000000000002','authenticated','authenticated','reseller-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('f2200000-0000-4000-8000-000000000003','authenticated','authenticated','other-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('f2200000-0000-4000-8000-000000000004','authenticated','authenticated','reseller-staff@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now());

insert into public.commerce_workspaces(id,name,slug,default_currency,created_by)
values
 ('f2200000-0000-4000-8000-000000000101','Supplier Workspace','supplier-workspace','NGN','f2200000-0000-4000-8000-000000000001'),
 ('f2200000-0000-4000-8000-000000000102','Reseller Workspace','reseller-workspace','NGN','f2200000-0000-4000-8000-000000000002'),
 ('f2200000-0000-4000-8000-000000000103','Other Workspace','other-workspace','NGN','f2200000-0000-4000-8000-000000000003');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
 ('f2200000-0000-4000-8000-000000000101','f2200000-0000-4000-8000-000000000001','owner'),
 ('f2200000-0000-4000-8000-000000000102','f2200000-0000-4000-8000-000000000002','owner'),
 ('f2200000-0000-4000-8000-000000000102','f2200000-0000-4000-8000-000000000004','staff'),
 ('f2200000-0000-4000-8000-000000000103','f2200000-0000-4000-8000-000000000003','owner');

insert into public.commerce_stores(id,workspace_id,name,slug,status)
values ('f2200000-0000-4000-8000-000000000201','f2200000-0000-4000-8000-000000000102','Reseller Store','main','active');

insert into public.commerce_orders(
 id,workspace_id,order_number,idempotency_key,status,payment_status,currency,subtotal_minor,total_minor,public_token
)
values
 ('f2200000-0000-4000-8000-000000000301','f2200000-0000-4000-8000-000000000102','NG-SHIP-001','ship-test-001','confirmed','pending','NGN',250000,270000,'f2200000000000000000000000000001'),
 ('f2200000-0000-4000-8000-000000000302','f2200000-0000-4000-8000-000000000102','NG-SHIP-002','ship-test-002','confirmed','paid','NGN',500000,525000,'f2200000000000000000000000000002');

insert into public.commerce_order_addresses(
 workspace_id,order_id,recipient_name,phone,address_line1,city,region,country_code
)
values
 ('f2200000-0000-4000-8000-000000000102','f2200000-0000-4000-8000-000000000301','Test Buyer One','+2348011111111','10 Example Road','Lagos','LAGOS','NG'),
 ('f2200000-0000-4000-8000-000000000102','f2200000-0000-4000-8000-000000000302','Test Buyer Two','+2348022222222','20 Sample Avenue','Abuja','FCT','NG');

insert into public.commerce_shipping_origins(
 id,workspace_id,store_id,contact_name,phone,email,address_line1,city,region,package_category_id,
 package_length_cm,package_width_cm,package_height_cm
)
values
 ('f2200000-0000-4000-8000-000000000401','f2200000-0000-4000-8000-000000000101',null,'Supplier Dispatch','+2348033333333','dispatch@supplier.invalid','5 Warehouse Road','Abuja','FCT',3,30,20,12),
 ('f2200000-0000-4000-8000-000000000402','f2200000-0000-4000-8000-000000000102','f2200000-0000-4000-8000-000000000201','Reseller Dispatch','+2348044444444','dispatch@reseller.invalid','9 Market Road','Lagos','LAGOS',3,25,18,10);

insert into public.commerce_shipping_quotes(
 id,workspace_id,store_id,origin_workspace_id,origin_id,provider_request_token,sender_address_code,receiver_address_code,
 courier_options,package_snapshot,cart_fingerprint,destination_fingerprint,expires_at,provider_token_expires_at,
 status,selected_courier_id,selected_service_code,selected_courier_name,selected_service_type,
 customer_fee_minor,provider_cost_minor,order_id,consumed_at
)
values
 ('f2200000-0000-4000-8000-000000000501','f2200000-0000-4000-8000-000000000102','f2200000-0000-4000-8000-000000000201',
  'f2200000-0000-4000-8000-000000000102','f2200000-0000-4000-8000-000000000402','test-quote-reseller-001',987001,987002,
  '[{"courier_id":"17","courier_name":"Courier One","service_code":"courier-one","service_type":"pickup","currency":"NGN","customer_price_minor":20000,"provider_cost_minor":18000}]',
  '{"package":{"weight_kg":1}}',repeat('a',64),repeat('b',64),now()+interval '10 minutes',now()+interval '6 days',
  'consumed','17','courier-one','Courier One','pickup',20000,18000,'f2200000-0000-4000-8000-000000000301',now()),
 ('f2200000-0000-4000-8000-000000000502','f2200000-0000-4000-8000-000000000102','f2200000-0000-4000-8000-000000000201',
  'f2200000-0000-4000-8000-000000000101','f2200000-0000-4000-8000-000000000401','test-quote-supplier-002',987003,987004,
  '[{"courier_id":"22","courier_name":"Supplier Courier","service_code":"supplier-service","service_type":"pickup","currency":"NGN","customer_price_minor":25000,"provider_cost_minor":20000}]',
  '{"package":{"weight_kg":1.5}}',repeat('c',64),repeat('d',64),now()+interval '10 minutes',now()+interval '6 days',
  'consumed','22','supplier-service','Supplier Courier','pickup',25000,20000,'f2200000-0000-4000-8000-000000000302',now());

insert into public.commerce_shipments(
 id,workspace_id,origin_workspace_id,store_id,order_id,shipping_quote_id,idempotency_key,courier_id,courier_name,
 service_code,service_type,customer_fee_minor,provider_cost_minor,status
)
values
 ('f2200000-0000-4000-8000-000000000601','f2200000-0000-4000-8000-000000000102','f2200000-0000-4000-8000-000000000102',
  'f2200000-0000-4000-8000-000000000201','f2200000-0000-4000-8000-000000000301','f2200000-0000-4000-8000-000000000501',
  'ship-test-order-001','17','Courier One','courier-one','pickup',20000,18000,'awaiting_payment'),
 ('f2200000-0000-4000-8000-000000000602','f2200000-0000-4000-8000-000000000102','f2200000-0000-4000-8000-000000000101',
  'f2200000-0000-4000-8000-000000000201','f2200000-0000-4000-8000-000000000302','f2200000-0000-4000-8000-000000000502',
  'ship-test-order-002','22','Supplier Courier','supplier-service','pickup',25000,20000,'awaiting_supplier');

-- Only a verified paid transition releases merchant-origin shipments.
set local role service_role;
update public.commerce_orders set payment_status='paid'
where id='f2200000-0000-4000-8000-000000000301';
do $$
declare v_status text;
begin
 select status into v_status from public.commerce_shipments where id='f2200000-0000-4000-8000-000000000601';
 if v_status <> 'booking_pending' then raise exception 'Verified payment did not queue the merchant-origin shipment'; end if;
end $$;

-- Supplier-origin booking remains waiting for supplier packing.
do $$
declare v_status text;
begin
 select status into v_status from public.commerce_shipments where id='f2200000-0000-4000-8000-000000000602';
 if v_status <> 'awaiting_supplier' then raise exception 'Supplier-origin shipment should wait for supplier packing'; end if;
end $$;

-- Provider events are deduplicated. A provider-delivered report must not bypass recipient handoff.
update public.commerce_shipments
set provider_shipment_id='SB-TEST-EXT-002',status='out_for_delivery',tracking_reference='TRACK-002',
    tracking_url='https://tracking.example.invalid/track/SB-TEST-EXT-002'
where id='f2200000-0000-4000-8000-000000000602';

select public.record_commerce_shipment_event(
 'f2200000-0000-4000-8000-000000000602',repeat('e',64),'SB-EVENT-BOOKED','booked','booked',
 'Lagos','Older event',now()-interval '1 day','TRACK-002',
 'https://tracking.example.invalid/track/SB-TEST-EXT-002','Supplier Courier'
);
select public.record_commerce_shipment_event(
 'f2200000-0000-4000-8000-000000000602',repeat('e',64),'SB-EVENT-BOOKED','booked','booked',
 'Lagos','Duplicate older event',now()-interval '1 day','TRACK-002',
 'https://tracking.example.invalid/track/SB-TEST-EXT-002','Supplier Courier'
);
do $$
declare v_count integer; v_status text;
begin
 select count(*) into v_count from public.commerce_shipment_events
 where shipment_id='f2200000-0000-4000-8000-000000000602' and event_fingerprint=repeat('e',64);
 select status into v_status from public.commerce_shipments where id='f2200000-0000-4000-8000-000000000602';
 if v_count <> 1 then raise exception 'Duplicate provider shipment event was not deduplicated'; end if;
 if v_status <> 'out_for_delivery' then raise exception 'Out-of-order older carrier event changed the out-for-delivery state'; end if;
end $$;

-- A provider-delivered event is evidence only until the recipient verifies the SMS code.
select public.record_commerce_shipment_event(
 'f2200000-0000-4000-8000-000000000602',repeat('f',64),'SB-EVENT-DELIVERED','delivered','delivered',
 'Abuja','Delivered by courier',now(),'TRACK-002',
 'https://tracking.example.invalid/track/SB-TEST-EXT-002','Supplier Courier'
);
do $otp_test$
declare v_status text; v_reported timestamptz; v_verified timestamptz;
begin
 select status,provider_delivered_at,handoff_verified_at into v_status,v_reported,v_verified
 from public.commerce_shipments where id='f2200000-0000-4000-8000-000000000602';
 if v_status <> 'out_for_delivery' then raise exception 'Provider delivery bypassed handoff OTP'; end if;
 if v_reported is null or v_verified is not null then raise exception 'Provider delivery evidence or pending handoff state is incorrect'; end if;
end $otp_test$;

-- Ensure service-only RPC role claims are present in the local SQL test session.
select set_config('request.jwt.claims','{"role":"service_role"}',true);

-- Service-only OTP issuance and verification: one invalid attempt is consumed, then a valid code completes delivery.
select public.issue_commerce_shipment_handoff_otp(
 'f2200000-0000-4000-8000-000000000102',
 'f2200000-0000-4000-8000-000000000602',
 repeat('c',64),
 now()+interval '15 minutes'
);
do $otp_test$
declare v_result jsonb;
begin
 v_result:=public.verify_commerce_shipment_handoff_otp(
  'f2200000-0000-4000-8000-000000000102',
  'f2200000-0000-4000-8000-000000000602',
  repeat('0',64)
 );
 if v_result->>'status' <> 'invalid' then raise exception 'Incorrect handoff code was not rejected'; end if;
end $otp_test$;
select public.verify_commerce_shipment_handoff_otp(
 'f2200000-0000-4000-8000-000000000102',
 'f2200000-0000-4000-8000-000000000602',
 repeat('c',64)
);
do $otp_test$
declare v_status text; v_verified timestamptz; v_events integer;
begin
 select status,handoff_verified_at into v_status,v_verified
 from public.commerce_shipments where id='f2200000-0000-4000-8000-000000000602';
 select count(*) into v_events from public.commerce_shipment_events where shipment_id='f2200000-0000-4000-8000-000000000602';
 if v_status <> 'delivered' or v_verified is null then raise exception 'Valid handoff code did not confirm delivery'; end if;
 if v_events <> 3 then raise exception 'Handoff verification event was not appended to shipment history'; end if;
end $otp_test$;

-- The order-level fulfilled state is also blocked while a shipment awaits handoff.
do $otp_test$
begin
  begin
    update public.commerce_orders set status='fulfilled'
    where id='f2200000-0000-4000-8000-000000000301';
    raise exception 'Order was marked fulfilled before delivery handoff';
  exception when check_violation then
    null;
  end;
end $otp_test$;

-- Five invalid attempts lock a code and cannot complete delivery.
update public.commerce_shipments set status='out_for_delivery',provider_shipment_id='SB-TEST-EXT-001'
where id='f2200000-0000-4000-8000-000000000601';
select public.issue_commerce_shipment_handoff_otp(
 'f2200000-0000-4000-8000-000000000102',
 'f2200000-0000-4000-8000-000000000601',
 repeat('a',64),
 now()+interval '15 minutes'
);
do $otp_test$
declare v_result jsonb; i integer;
begin
 for i in 1..5 loop
  v_result:=public.verify_commerce_shipment_handoff_otp(
   'f2200000-0000-4000-8000-000000000102',
   'f2200000-0000-4000-8000-000000000601',
   repeat('0',64)
  );
 end loop;
 if v_result->>'status' <> 'locked' then raise exception 'Five invalid handoff attempts did not lock the code'; end if;
 v_result:=public.verify_commerce_shipment_handoff_otp(
  'f2200000-0000-4000-8000-000000000102',
  'f2200000-0000-4000-8000-000000000601',
  repeat('a',64)
 );
 if v_result->>'status' <> 'locked' then raise exception 'Locked handoff code was accepted'; end if;
end $otp_test$;
do $otp_test$
declare v_status text; v_verified timestamptz; v_attempts integer;
begin
 select s.status,s.handoff_verified_at,o.attempts into v_status,v_verified,v_attempts
 from public.commerce_shipments s
 join public.commerce_shipment_handoff_otps o on o.shipment_id=s.id
 where s.id='f2200000-0000-4000-8000-000000000601';
 if v_status <> 'out_for_delivery' or v_verified is not null or v_attempts <> 5 then
  raise exception 'Locked OTP altered shipment delivery state';
 end if;
end $otp_test$;

-- Browser roles cannot read the OTP store or call handoff issuance/verification.
reset role;
do $otp_test$
begin
 if has_table_privilege('anon','public.commerce_shipment_handoff_otps','SELECT')
  or has_table_privilege('authenticated','public.commerce_shipment_handoff_otps','SELECT') then
  raise exception 'Browser roles must not read handoff OTP records';
 end if;
 if has_function_privilege('anon','public.issue_commerce_shipment_handoff_otp(uuid,uuid,text,timestamptz)','EXECUTE')
  or has_function_privilege('authenticated','public.issue_commerce_shipment_handoff_otp(uuid,uuid,text,timestamptz)','EXECUTE') then
  raise exception 'Browser roles must not issue handoff OTPs';
 end if;
 if has_function_privilege('anon','public.verify_commerce_shipment_handoff_otp(uuid,uuid,text)','EXECUTE')
  or has_function_privilege('authenticated','public.verify_commerce_shipment_handoff_otp(uuid,uuid,text)','EXECUTE') then
  raise exception 'Browser roles must not verify handoff OTPs';
 end if;
end $otp_test$;
set local role service_role;

-- Authenticated reseller owner can read its own shipment and quote.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','f2200000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"f2200000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);
do $$
declare v_shipments integer; v_quotes integer;
begin
 select count(*) into v_shipments from public.commerce_shipments where workspace_id='f2200000-0000-4000-8000-000000000102';
 select count(*) into v_quotes from public.commerce_shipping_quotes where workspace_id='f2200000-0000-4000-8000-000000000102';
 if v_shipments <> 2 or v_quotes <> 2 then raise exception 'Reseller owner cannot read its own shipping records'; end if;
end $$;

-- Supplier owner can see the shipment originating in its workspace, but not reseller quotes.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','f2200000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"f2200000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);
do $$
declare v_shipments integer; v_quotes integer; v_events integer;
begin
 select count(*) into v_shipments from public.commerce_shipments where id='f2200000-0000-4000-8000-000000000602';
 select count(*) into v_quotes from public.commerce_shipping_quotes;
 select count(*) into v_events from public.commerce_shipment_events where shipment_id='f2200000-0000-4000-8000-000000000602';
 if v_shipments <> 1 then raise exception 'Supplier owner cannot read its assigned source shipment'; end if;
 if v_quotes <> 0 then raise exception 'Supplier owner must not read reseller customer courier quotes'; end if;
 if v_events <> 3 then raise exception 'Supplier owner cannot read the source shipment event history'; end if;
end $$;

-- Reseller staff and unrelated workspace cannot read shipment management records.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','f2200000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"sub":"f2200000-0000-4000-8000-000000000004","role":"authenticated","aud":"authenticated"}',true);
do $$
declare v_count integer;
begin
 select count(*) into v_count from public.commerce_shipments;
 if v_count <> 0 then raise exception 'Ordinary reseller staff can read courier management records'; end if;
end $$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','f2200000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"f2200000-0000-4000-8000-000000000003","role":"authenticated","aud":"authenticated"}',true);
do $$
declare v_count integer;
begin
 select count(*) into v_count from public.commerce_shipments;
 if v_count <> 0 then raise exception 'An unrelated tenant can read another tenant shipment'; end if;
end $$;

-- Anonymous/browser roles cannot access the private tracking RPC or worker secrets directly.
reset role;
do $$
begin
 if has_function_privilege('anon','public.get_guest_commerce_shipment_tracking(text)','EXECUTE') then
  raise exception 'Anonymous role must not access the service-only shipment tracking RPC';
 end if;
 if has_function_privilege('authenticated','public.commerce_get_worker_secret(text)','EXECUTE') then
  raise exception 'Authenticated role must not read worker secrets';
 end if;
end $$;

rollback;
