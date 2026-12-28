-- Phase 3: transactional SMS outbox lifecycle.
-- No provider network call is made; accepted message IDs are synthetic test values.
begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values('fa275000-0000-4000-8000-000000000001','authenticated','authenticated',
 'phase3-notification-owner@example.invalid','',now(),
 '{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict(id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values('fa275000-0000-4000-8000-000000000101','Phase 3 Notifications','phase3-notifications',
 'fa275000-0000-4000-8000-000000000001','NGN')
on conflict(id) do nothing;

insert into public.commerce_stores(id,workspace_id,name,slug,status)
values('fa275000-0000-4000-8000-000000000201','fa275000-0000-4000-8000-000000000101',
 'Notification Test Store','main','active')
on conflict(id) do nothing;

insert into public.commerce_orders(
 id,workspace_id,store_id,order_number,idempotency_key,status,payment_status,currency,subtotal_minor,total_minor,public_token
) values
 ('fa275000-0000-4000-8000-000000000301','fa275000-0000-4000-8000-000000000101',
  'fa275000-0000-4000-8000-000000000201','P3-NOTIFY-OPTIN','p3-notify-optin-key','pending','pending','NGN',250000,250000,repeat('a',32)),
 ('fa275000-0000-4000-8000-000000000302','fa275000-0000-4000-8000-000000000101',
  'fa275000-0000-4000-8000-000000000201','P3-NOTIFY-OPTOUT','p3-notify-optout-key','pending','pending','NGN',250000,250000,repeat('b',32));

insert into public.commerce_order_addresses(
 workspace_id,order_id,recipient_name,phone,address_line1,city,region,country_code,transactional_sms_opt_in
) values
 ('fa275000-0000-4000-8000-000000000101','fa275000-0000-4000-8000-000000000301',
  'Consented Buyer','+2348012345678','10 Test Road','Kano','KANO','NG',true),
 ('fa275000-0000-4000-8000-000000000101','fa275000-0000-4000-8000-000000000302',
  'Opted Out Buyer','+2348023456789','20 Test Road','Kano','KANO','NG',false);

-- Payment transition creates one event; replaying paid status does not create another.
update public.commerce_orders set payment_status='paid'
where id='fa275000-0000-4000-8000-000000000301';
update public.commerce_orders set payment_status='paid'
where id='fa275000-0000-4000-8000-000000000301';

-- The same paid transition for an opted-out buyer creates only a suppressed record.
update public.commerce_orders set payment_status='paid'
where id='fa275000-0000-4000-8000-000000000302';

do $fn$
declare
 v_count integer;
begin
 select count(*) into v_count
 from public.commerce_transactional_notification_outbox
 where order_id='fa275000-0000-4000-8000-000000000301'
   and notification_type='payment_confirmed';
 if v_count<>1 then raise exception 'Paid order did not create exactly one deduplicated notification'; end if;
 if not exists(
   select 1 from public.commerce_transactional_notification_outbox
   where order_id='fa275000-0000-4000-8000-000000000301'
     and notification_type='payment_confirmed' and status='pending'
 ) then raise exception 'Consented customer notification was not queued'; end if;
 if not exists(
   select 1 from public.commerce_transactional_notification_outbox
   where order_id='fa275000-0000-4000-8000-000000000302'
     and notification_type='payment_confirmed' and status='suppressed'
     and suppressed_reason='customer_opted_out'
 ) then raise exception 'Non-consented customer notification was not suppressed'; end if;
end;
$fn$;

insert into public.commerce_shipping_origins(
 id,workspace_id,store_id,contact_name,phone,email,address_line1,city,region,package_category_id,
 package_length_cm,package_width_cm,package_height_cm
) values(
 'fa275000-0000-4000-8000-000000000401','fa275000-0000-4000-8000-000000000101',
 'fa275000-0000-4000-8000-000000000201','Notification Store','+2348000000000',
 'dispatch@example.invalid','10 Test Street','Kano','KANO',1,20,15,10
);

insert into public.commerce_shipping_quotes(
 id,workspace_id,store_id,origin_workspace_id,origin_id,provider_request_token,sender_address_code,
 receiver_address_code,courier_options,package_snapshot,cart_fingerprint,destination_fingerprint,
 expires_at,provider_token_expires_at,order_id,status
) values(
 'fa275000-0000-4000-8000-000000000402','fa275000-0000-4000-8000-000000000101',
 'fa275000-0000-4000-8000-000000000201','fa275000-0000-4000-8000-000000000101',
 'fa275000-0000-4000-8000-000000000401','p3-notify-quote-token',1,2,
 '[{"courier_id":"test-courier","service_code":"standard","service_type":"pickup"}]'::jsonb,
 '{"package":"test"}'::jsonb,repeat('1',64),repeat('2',64),now()+interval '1 day',now()+interval '6 days',
 'fa275000-0000-4000-8000-000000000301','consumed'
);

insert into public.commerce_shipments(
 id,workspace_id,origin_workspace_id,store_id,order_id,shipping_quote_id,idempotency_key,
 courier_id,courier_name,service_code,service_type,currency,customer_fee_minor,provider_cost_minor,status
) values(
 'fa275000-0000-4000-8000-000000000403','fa275000-0000-4000-8000-000000000101',
 'fa275000-0000-4000-8000-000000000101','fa275000-0000-4000-8000-000000000201',
 'fa275000-0000-4000-8000-000000000301','fa275000-0000-4000-8000-000000000402',
 'p3-notify-shipment-key','test-courier','Test Courier','standard','pickup','NGN',10000,8000,'booking'
);

-- Complete a provider-accepted booking through the real validated shipment RPC.
set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
do $fn$
begin
 if not public.complete_commerce_shipment_booking(
   'fa275000-0000-4000-8000-000000000403',
   'shipbubble-p3-notify-shipment-001',
   'TRACK-P3-NOTIFY',
   null,
   'Test Courier',
   'confirmed'
 ) then raise exception 'Verified courier booking did not transition to booked'; end if;
end;
$fn$;

-- Force the shipment job to be first for deterministic queue acceptance tests.
update public.commerce_transactional_notification_outbox
set next_attempt_at=now()-interval '1 minute'
where order_id='fa275000-0000-4000-8000-000000000301'
  and notification_type='shipment_booked';

update public.commerce_transactional_notification_outbox
set next_attempt_at=now()+interval '1 day',max_attempts=2
where order_id='fa275000-0000-4000-8000-000000000301'
  and notification_type='payment_confirmed';

set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);

do $fn$
declare
 v_job record;
 v_ok boolean;
 v_state text;
 v_count integer;
begin
 -- The shipment notification can be claimed and acknowledged with the provider ID.
 select * into strict v_job
 from public.claim_commerce_transactional_notifications('p3-notify-worker-ship',1)
 where notification_type='shipment_booked';
 v_ok:=public.complete_commerce_transactional_notification(
   v_job.id,'p3-notify-worker-ship','termii-p3-shipment-message'
 );
 if v_ok is not true then raise exception 'Shipment notification completion failed'; end if;
 if not exists(
   select 1 from public.commerce_transactional_notification_outbox
   where id=v_job.id and status='sent' and provider='termii'
     and provider_message_id='termii-p3-shipment-message' and sent_at is not null
 ) then raise exception 'Provider message ID and sent timestamp were not persisted'; end if;
 if public.complete_commerce_transactional_notification(
   v_job.id,'p3-notify-worker-ship','termii-p3-duplicate-message'
 ) is not false then raise exception 'Duplicate notification completion was accepted'; end if;

 -- Payment confirmation enters retry on provider failure, then dead-letters at max attempts.
 update public.commerce_transactional_notification_outbox
 set next_attempt_at=now()-interval '1 minute'
 where order_id='fa275000-0000-4000-8000-000000000301'
   and notification_type='payment_confirmed';
 select * into strict v_job
 from public.claim_commerce_transactional_notifications('p3-notify-worker-pay-a',5)
 where notification_type='payment_confirmed';
 v_state:=public.fail_commerce_transactional_notification(v_job.id,'p3-notify-worker-pay-a','termii_rejected');
 if v_state<>'retry' then raise exception 'First provider failure must be retried, got %',v_state; end if;
 update public.commerce_transactional_notification_outbox set next_attempt_at=now()-interval '1 minute'
 where id=v_job.id;
 select * into strict v_job
 from public.claim_commerce_transactional_notifications('p3-notify-worker-pay-b',5)
 where notification_type='payment_confirmed';
 v_state:=public.fail_commerce_transactional_notification(v_job.id,'p3-notify-worker-pay-b','termii_rejected');
 if v_state<>'dead_letter' then raise exception 'Second provider failure must dead-letter, got %',v_state; end if;

 select count(*) into v_count
 from public.commerce_transactional_notification_outbox
 where order_id='fa275000-0000-4000-8000-000000000301'
   and notification_type='payment_confirmed' and status='dead_letter';
 if v_count<>1 then raise exception 'Notification dead-letter state was not persisted'; end if;
end;
$fn$;

reset role;
do $fn$
begin
 if has_table_privilege('anon','public.commerce_transactional_notification_outbox','select')
   or has_table_privilege('authenticated','public.commerce_transactional_notification_outbox','select')
   or has_function_privilege('anon','public.claim_commerce_transactional_notifications(text,integer)','execute')
   or has_function_privilege('authenticated','public.claim_commerce_transactional_notifications(text,integer)','execute') then
   raise exception 'Browser roles gained direct access to notification delivery internals';
 end if;
end;
$fn$;

rollback;
