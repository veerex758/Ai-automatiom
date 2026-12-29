-- Phase 3 end-to-end database lifecycle:
-- paid order -> affiliate/referral accrual -> delivery/return-window eligibility
-- -> manual settlement -> partial refund/return reversal -> idempotent reconcile.
begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
 ('fa273000-0000-4000-8000-000000000001','authenticated','authenticated','growth-lifecycle-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict(id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values('fa273000-0000-4000-8000-000000000101','Growth Lifecycle Test','growth-lifecycle-test',
 'fa273000-0000-4000-8000-000000000001','NGN')
on conflict(id) do nothing;

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values('fa273000-0000-4000-8000-000000000101','fa273000-0000-4000-8000-000000000001','owner')
on conflict(workspace_id,user_id) do update set role='owner';

insert into public.commerce_stores(id,workspace_id,name,slug,status)
values('fa273000-0000-4000-8000-000000000201','fa273000-0000-4000-8000-000000000101',
 'Growth Lifecycle Store','main','active')
on conflict(id) do nothing;

insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values('fa273000-0000-4000-8000-000000000301','fa273000-0000-4000-8000-000000000101',
 'online_store','Online Store','active')
on conflict(id) do nothing;

insert into public.commerce_inventory_locations(id,workspace_id,name)
values('fa273000-0000-4000-8000-000000000401','fa273000-0000-4000-8000-000000000101','Main')
on conflict(id) do nothing;

insert into public.commerce_products(id,workspace_id,title,description,status,category)
values('fa273000-0000-4000-8000-000000000501','fa273000-0000-4000-8000-000000000101',
 'Growth Lifecycle Product','Synthetic item for affiliate and referral ledger regression','active','Footwear')
on conflict(id) do nothing;

insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values('fa273000-0000-4000-8000-000000000601','fa273000-0000-4000-8000-000000000101',
 'fa273000-0000-4000-8000-000000000501','P3-LIFECYCLE-001','Default',100000,'NGN')
on conflict(id) do nothing;

insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values('fa273000-0000-4000-8000-000000000101','fa273000-0000-4000-8000-000000000601',
 'fa273000-0000-4000-8000-000000000401',10,0)
on conflict(variant_id,location_id) do update set quantity_on_hand=10,quantity_reserved=0;

insert into public.commerce_customers(id,workspace_id,full_name,email,phone)
values
 ('fa273000-0000-4000-8000-000000000011','fa273000-0000-4000-8000-000000000101','Referrer Customer','p3-referrer@example.invalid','+2348011111111'),
 ('fa273000-0000-4000-8000-000000000012','fa273000-0000-4000-8000-000000000101','Referred Customer','p3-referred@example.invalid','+2348022222222'),
 ('fa273000-0000-4000-8000-000000000013','fa273000-0000-4000-8000-000000000101','Duplicate Identity','p3-duplicate@example.invalid','+2348033333333')
on conflict(id) do nothing;

insert into public.commerce_growth_program_settings(
 workspace_id,affiliate_program_enabled,affiliate_default_commission_bps,
 affiliate_attribution_window_days,affiliate_return_window_days,
 referral_program_enabled,referral_inviter_reward_minor,referral_referred_reward_minor,referral_return_window_days
) values (
 'fa273000-0000-4000-8000-000000000101',true,500,30,30,true,1000,500,14
)
on conflict(workspace_id) do update set
 affiliate_program_enabled=true,affiliate_default_commission_bps=500,
 affiliate_attribution_window_days=30,affiliate_return_window_days=30,
 referral_program_enabled=true,referral_inviter_reward_minor=1000,
 referral_referred_reward_minor=500,referral_return_window_days=14;

insert into public.commerce_affiliates(
 id,workspace_id,display_name,handle,channel,commission_bps,attribution_window_days,return_window_days,status,created_by,approved_by,approved_at
) values(
 'fa273000-0000-4000-8000-000000000701','fa273000-0000-4000-8000-000000000101',
 'Approved Phase Three Creator','p3-lifecycle-creator','creator',750,30,30,'active',
 'fa273000-0000-4000-8000-000000000001','fa273000-0000-4000-8000-000000000001',now()
)
on conflict(id) do nothing;

insert into public.commerce_store_share_links(
 id,workspace_id,store_id,token,target_type,campaign_name,source,medium,campaign,
 affiliate_id,affiliate_commission_bps,affiliate_attribution_window_days,affiliate_return_window_days,created_by
) values(
 'fa273000-0000-4000-8000-000000000702','fa273000-0000-4000-8000-000000000101',
 'fa273000-0000-4000-8000-000000000201',repeat('d',48),'store','Phase Three creator launch',
 'creator','social','phase-three-lifecycle','fa273000-0000-4000-8000-000000000701',750,30,30,
 'fa273000-0000-4000-8000-000000000001'
)
on conflict(id) do nothing;

insert into public.commerce_referral_codes(
 id,workspace_id,store_id,code,owner_type,owner_customer_id,status,created_by
) values(
 'fa273000-0000-4000-8000-000000000801','fa273000-0000-4000-8000-000000000101',
 'fa273000-0000-4000-8000-000000000201','P3REFERRAL1','customer',
 'fa273000-0000-4000-8000-000000000011','active','fa273000-0000-4000-8000-000000000001'
)
on conflict(id) do nothing;

insert into public.commerce_orders(
 id,workspace_id,customer_id,channel_id,store_id,order_number,idempotency_key,
 status,payment_status,currency,subtotal_minor,total_minor,public_token,created_at,updated_at
) values(
 'fa273000-0000-4000-8000-000000000901','fa273000-0000-4000-8000-000000000101',
 'fa273000-0000-4000-8000-000000000012','fa273000-0000-4000-8000-000000000301',
 'fa273000-0000-4000-8000-000000000201','P3-LIFECYCLE-ORDER-001','p3-lifecycle-order-key-001',
 'fulfilled','pending','NGN',500000,600000,repeat('a',32),now()-interval '41 days',now()-interval '41 days'
);

insert into public.commerce_order_items(
 id,workspace_id,order_id,variant_id,location_id,title_snapshot,sku_snapshot,quantity,unit_price_minor
) values(
 'fa273000-0000-4000-8000-000000000911','fa273000-0000-4000-8000-000000000101',
 'fa273000-0000-4000-8000-000000000901','fa273000-0000-4000-8000-000000000601',
 'fa273000-0000-4000-8000-000000000401','Growth Lifecycle Product','P3-LIFECYCLE-001',5,100000
);

insert into public.commerce_payment_attempts(
 id,workspace_id,order_id,provider,provider_reference,amount_minor,currency,status,verified_at,provider_environment
) values(
 'fa273000-0000-4000-8000-000000000921','fa273000-0000-4000-8000-000000000101',
 'fa273000-0000-4000-8000-000000000901','paystack','p3-lifecycle-provider-reference-001',
 600000,'NGN','succeeded',now(),'sandbox'
);

insert into public.commerce_shipping_origins(
 id,workspace_id,store_id,contact_name,phone,email,address_line1,city,region,package_category_id,
 package_length_cm,package_width_cm,package_height_cm
) values(
 'fa273000-0000-4000-8000-000000000931','fa273000-0000-4000-8000-000000000101',
 'fa273000-0000-4000-8000-000000000201','Lifecycle Store','+2348000000000',
 'dispatch@example.invalid','10 Test Road','Kano','KANO',1,20,15,10
);

insert into public.commerce_shipping_quotes(
 id,workspace_id,store_id,origin_workspace_id,origin_id,provider_request_token,sender_address_code,
 receiver_address_code,courier_options,package_snapshot,cart_fingerprint,destination_fingerprint,
 expires_at,provider_token_expires_at,order_id,status
) values(
 'fa273000-0000-4000-8000-000000000941','fa273000-0000-4000-8000-000000000101',
 'fa273000-0000-4000-8000-000000000201','fa273000-0000-4000-8000-000000000101',
 'fa273000-0000-4000-8000-000000000931','p3-lifecycle-quote-token',1,2,
 '[{"courier_id":"test-courier","service_code":"standard","service_type":"pickup"}]'::jsonb,
 '{"package":"test"}'::jsonb,repeat('1',64),repeat('2',64),now()+interval '1 day',now()+interval '6 days',
 'fa273000-0000-4000-8000-000000000901','consumed'
);

insert into public.commerce_shipments(
 id,workspace_id,origin_workspace_id,store_id,order_id,shipping_quote_id,idempotency_key,
 courier_id,courier_name,service_code,service_type,currency,customer_fee_minor,provider_cost_minor,status,
 updated_at
) values(
 'fa273000-0000-4000-8000-000000000951','fa273000-0000-4000-8000-000000000101',
 'fa273000-0000-4000-8000-000000000101','fa273000-0000-4000-8000-000000000201',
 'fa273000-0000-4000-8000-000000000901','fa273000-0000-4000-8000-000000000941',
 'p3-lifecycle-shipment-001','test-courier','Test Courier','standard','pickup','NGN',100000,80000,
 'delivered',now()-interval '40 days'
);

insert into public.commerce_shipment_events(
 workspace_id,origin_workspace_id,shipment_id,provider,event_fingerprint,provider_status,normalized_status,happened_at
) values(
 'fa273000-0000-4000-8000-000000000101','fa273000-0000-4000-8000-000000000101',
 'fa273000-0000-4000-8000-000000000951','shipbubble',repeat('e',64),'delivered','delivered',now()-interval '40 days'
);

-- A real click must precede the order; the server RPC copies the affiliate rate and
-- return-window terms from the link into the immutable order attribution.
insert into public.commerce_marketing_events(
 workspace_id,store_id,share_link_id,event_type,visitor_hash,occurred_at
) values(
 'fa273000-0000-4000-8000-000000000101','fa273000-0000-4000-8000-000000000201',
 'fa273000-0000-4000-8000-000000000702','share_link_clicked',repeat('c',64),now()-interval '42 days'
);

set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);

do $fn$
declare
 v_attached boolean;
 v_self boolean;
 v_duplicate boolean;
begin
 v_attached:=public.attach_commerce_order_attribution(
   repeat('a',32),repeat('d',48),'fa273000-0000-4000-8000-000000000901',repeat('c',64)
 );
 if not v_attached then raise exception 'Valid creator click did not attach order attribution'; end if;

 if not public.attach_commerce_referral_attribution(
   repeat('a',32),'P3REFERRAL1',repeat('a',64),repeat('b',64)
 ) then raise exception 'Eligible customer referral did not attach to the order'; end if;
 -- The share link terms remain 30 days even when the partner changes their terms later.
 update public.commerce_affiliates
 set commission_bps=1500,return_window_days=60
 where id='fa273000-0000-4000-8000-000000000701';
 if not exists(
   select 1 from public.commerce_order_attributions
   where order_id='fa273000-0000-4000-8000-000000000901'
     and affiliate_commission_bps=750 and affiliate_return_window_days=30
 ) then raise exception 'Order attribution did not preserve the share link rate and return-window snapshot'; end if;

 -- Self-referral and duplicate-identity attempts must be rejected.
 insert into public.commerce_orders(
   id,workspace_id,customer_id,channel_id,store_id,order_number,idempotency_key,
   status,payment_status,currency,subtotal_minor,total_minor,public_token
 ) values
   ('fa273000-0000-4000-8000-000000000902','fa273000-0000-4000-8000-000000000101',
    'fa273000-0000-4000-8000-000000000011','fa273000-0000-4000-8000-000000000301',
    'fa273000-0000-4000-8000-000000000201','P3-LIFECYCLE-SELF','p3-lifecycle-self-key',
    'pending','pending','NGN',100000,100000,repeat('b',32)),
   ('fa273000-0000-4000-8000-000000000903','fa273000-0000-4000-8000-000000000101',
    'fa273000-0000-4000-8000-000000000013','fa273000-0000-4000-8000-000000000301',
    'fa273000-0000-4000-8000-000000000201','P3-LIFECYCLE-DUPLICATE','p3-lifecycle-duplicate-key',
    'pending','pending','NGN',100000,100000,repeat('f',32)),
   ('fa273000-0000-4000-8000-000000000904','fa273000-0000-4000-8000-000000000101',
    'fa273000-0000-4000-8000-000000000011','fa273000-0000-4000-8000-000000000301',
    'fa273000-0000-4000-8000-000000000201','P3-LIFECYCLE-CYCLE','p3-lifecycle-cycle-key',
    'pending','pending','NGN',100000,100000,repeat('c',32));

 v_self:=public.attach_commerce_referral_attribution(
   repeat('b',32),'P3REFERRAL1',repeat('d',64),repeat('f',64)
 );
 if v_self then raise exception 'Referral programme accepted a customer referring themselves'; end if;

 v_duplicate:=public.attach_commerce_referral_attribution(
   repeat('f',32),'P3REFERRAL1',repeat('a',64),repeat('d',64)
 );
 if v_duplicate then raise exception 'Referral programme accepted a duplicate referred email identity'; end if;

 insert into public.commerce_referral_codes(
   id,workspace_id,store_id,code,owner_type,owner_customer_id,status,created_by
 ) values(
   'fa273000-0000-4000-8000-000000000802','fa273000-0000-4000-8000-000000000101',
   'fa273000-0000-4000-8000-000000000201','P3REFERRAL2','customer',
   'fa273000-0000-4000-8000-000000000012','active','fa273000-0000-4000-8000-000000000001'
 );
 if public.attach_commerce_referral_attribution(
   repeat('c',32),'P3REFERRAL2',repeat('e',64),repeat('f',64)
 ) then raise exception 'Referral programme accepted a circular referral between the same two customers'; end if;
end;
$fn$;

-- The paid-order trigger, not this test, creates the commission and reward ledgers.
update public.commerce_orders
set payment_status='paid',updated_at=now()
where id='fa273000-0000-4000-8000-000000000901';

-- The reward is created at the verified-paid transition. Later programme edits
-- must not change the already-accrued reward's return-window snapshot.
update public.commerce_growth_program_settings
set referral_return_window_days=45
where workspace_id='fa273000-0000-4000-8000-000000000101';

do $fn$
declare
 v_commission public.commerce_affiliate_commissions%rowtype;
 v_reward_count integer;
 v_ledger_count integer;
 v_code jsonb;
begin
 select * into strict v_commission from public.commerce_affiliate_commissions
 where order_id='fa273000-0000-4000-8000-000000000901';
 if v_commission.base_minor<>500000 or v_commission.commission_bps<>750
   or v_commission.commission_minor<>37500 or v_commission.return_window_days<>30 then
   raise exception 'Paid order did not accrue the commission from its immutable link terms: %',row_to_json(v_commission);
 end if;

 select count(*) into v_reward_count from public.commerce_referral_rewards
 where order_id='fa273000-0000-4000-8000-000000000901' and return_window_days=14;
 if v_reward_count<>2 then raise exception 'Expected both referral rewards with the original 14-day return window, got %',v_reward_count; end if;

 select count(*) into v_ledger_count from public.commerce_affiliate_commission_ledger
 where order_id='fa273000-0000-4000-8000-000000000901' and entry_type='accrual';
 if v_ledger_count<>1 then raise exception 'Affiliate accrual was not written exactly once'; end if;
 select count(*) into v_ledger_count from public.commerce_referral_reward_ledger
 where order_id='fa273000-0000-4000-8000-000000000901' and entry_type='accrual';
 if v_ledger_count<>2 then raise exception 'Referral accruals were not written exactly once each'; end if;

 v_code:=public.create_commerce_referral_code_for_customer(
   repeat('a',32),'P3CUSTOMER01',repeat('a',64),repeat('b',64)
 );
 if v_code->>'ok'<>'true' or v_code->>'code'<>'P3REFERRAL2' then
   raise exception 'Delivered paid customer did not reuse their existing referral code: %',v_code;
 end if;
 v_code:=public.create_commerce_referral_code_for_customer(
   repeat('a',32),'P3CUSTOMER02',repeat('a',64),repeat('b',64)
 );
 if v_code->>'ok'<>'true' or v_code->>'code'<>'P3REFERRAL2' then
   raise exception 'Customer referral-code retrieval is not idempotent: %',v_code;
 end if;
end;
$fn$;

-- The customer order is delivered 40 days ago. Its recorded link/window terms,
-- not the updated partner/program defaults, make the balances payable.
do $fn$
declare v_result jsonb;
begin
 v_result:=public.reconcile_commerce_growth_ledgers('fa273000-0000-4000-8000-000000000101');
 if v_result->>'affiliate_commissions_reconciled'<>'1'
   or v_result->>'referral_rewards_reconciled'<>'2' then
   raise exception 'Growth reconciliation did not process the expected ledgers: %',v_result;
 end if;
 if (select status from public.commerce_affiliate_commissions where order_id='fa273000-0000-4000-8000-000000000901')<>'payable' then
   raise exception 'Commission did not become payable after its captured return window elapsed';
 end if;
 if exists(select 1 from public.commerce_referral_rewards where order_id='fa273000-0000-4000-8000-000000000901' and status<>'payable') then
   raise exception 'Referral rewards did not become payable after their captured return window elapsed';
 end if;
end;
$fn$;

-- Manual settlement requires an external reference and adds a compensating ledger event.
do $fn$
declare
 v_commission_id uuid;
 v_reward_id uuid;
 v_result boolean;
 v_count integer;
begin
 select id into strict v_commission_id from public.commerce_affiliate_commissions
 where order_id='fa273000-0000-4000-8000-000000000901';
 v_result:=public.issue_commerce_affiliate_commission(
   v_commission_id,'fa273000-0000-4000-8000-000000000101','bank-transfer-p3-commission-001',
   'fa273000-0000-4000-8000-000000000001'
 );
 if not v_result then raise exception 'Eligible affiliate commission could not be settled'; end if;
 v_result:=public.issue_commerce_affiliate_commission(
   v_commission_id,'fa273000-0000-4000-8000-000000000101','bank-transfer-p3-commission-duplicate',
   'fa273000-0000-4000-8000-000000000001'
 );
 if v_result then raise exception 'Affiliate commission settlement was not idempotent'; end if;
 select count(*) into v_count from public.commerce_affiliate_commission_ledger
 where commission_id=v_commission_id and entry_type='payout'
   and external_reference='bank-transfer-p3-commission-001';
 if v_count<>1 then raise exception 'Affiliate payout ledger entry was not recorded exactly once'; end if;

 for v_reward_id in
   select id from public.commerce_referral_rewards where order_id='fa273000-0000-4000-8000-000000000901'
 loop
   v_result:=public.issue_commerce_referral_reward(
     v_reward_id,'fa273000-0000-4000-8000-000000000101',
     'store-credit-p3-'||substr(v_reward_id::text,1,8),
     'fa273000-0000-4000-8000-000000000001'
   );
   if not v_result then raise exception 'Eligible referral reward could not be settled: %',v_reward_id; end if;
 end loop;
end;
$fn$;

-- A partial return and refund reverse a proportional affiliate share and the
-- entire referral award; repeat reconciliation must not duplicate either entry.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','fa273000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"fa273000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $fn$
declare
 v_return_id uuid;
 v_refund_id uuid;
begin
 v_return_id:=public.create_commerce_return_request(
   'fa273000-0000-4000-8000-000000000101','fa273000-0000-4000-8000-000000000911',1,
   'Partial return for commission reversal test'
 );
 perform public.transition_commerce_return_request(
   'fa273000-0000-4000-8000-000000000101',v_return_id,'approved',false
 );
 perform public.transition_commerce_return_request(
   'fa273000-0000-4000-8000-000000000101',v_return_id,'received',false
 );

 v_refund_id:=public.create_commerce_refund_request(
   'fa273000-0000-4000-8000-000000000101',
   'fa273000-0000-4000-8000-000000000901',
   'fa273000-0000-4000-8000-000000000921',
   50000,'Partial refund for referral reversal test','p3-lifecycle-refund-key'
 );
 reset role;
 set local role service_role;
 perform set_config('request.jwt.claims','{"role":"service_role"}',true);
 if not public.update_commerce_refund_submission(v_refund_id,'succeeded','p3-refund-provider-id','p3-refund-provider-reference') then
   raise exception 'Provider-confirmed partial refund transition was rejected';
 end if;
end;
$fn$;

do $fn$
declare v_result jsonb; v_commission public.commerce_affiliate_commissions%rowtype; v_count integer;
begin
 v_result:=public.reconcile_commerce_growth_ledgers('fa273000-0000-4000-8000-000000000101');
 select * into strict v_commission from public.commerce_affiliate_commissions
 where order_id='fa273000-0000-4000-8000-000000000901';
 if v_commission.reversed_minor<>7500 or v_commission.status<>'held' then
   raise exception 'Partial return did not proportionally reverse and hold the paid commission: %',row_to_json(v_commission);
 end if;
 if exists(select 1 from public.commerce_referral_rewards where order_id='fa273000-0000-4000-8000-000000000901' and status<>'reversed') then
   raise exception 'Succeeded partial refund/received return did not reverse referral rewards';
 end if;
 select count(*) into v_count from public.commerce_affiliate_commission_ledger
 where commission_id=v_commission.id and entry_type='reversal' and amount_minor=-7500;
 if v_count<>1 then raise exception 'Proportional affiliate reversal was not written exactly once'; end if;
 select count(*) into v_count from public.commerce_referral_reward_ledger
 where order_id='fa273000-0000-4000-8000-000000000901' and entry_type='reversal';
 if v_count<>2 then raise exception 'Referral reward reversal ledger entries were not written exactly once'; end if;

 perform public.reconcile_commerce_growth_ledgers('fa273000-0000-4000-8000-000000000101');
 select count(*) into v_count from public.commerce_affiliate_commission_ledger
 where commission_id=v_commission.id and entry_type='reversal';
 if v_count<>1 then raise exception 'Repeated reconciliation duplicated the affiliate reversal'; end if;
 select count(*) into v_count from public.commerce_referral_reward_ledger
 where order_id='fa273000-0000-4000-8000-000000000901' and entry_type='reversal';
 if v_count<>2 then raise exception 'Repeated reconciliation duplicated referral reversals'; end if;
end;
$fn$;

-- Customer self-referral and reused identity attempts were rejected above; private
-- growth accounting remains inaccessible to anonymous and authenticated browser roles.
reset role;
do $fn$
begin
 if has_table_privilege('anon','public.commerce_affiliate_commission_ledger','select')
   or has_table_privilege('authenticated','public.commerce_affiliate_commission_ledger','select')
   or has_table_privilege('anon','public.commerce_referral_reward_ledger','select')
   or has_table_privilege('authenticated','public.commerce_referral_reward_ledger','select') then
   raise exception 'Growth ledgers became directly readable by browser roles';
 end if;
 if has_function_privilege('anon','public.issue_commerce_affiliate_commission(uuid,uuid,text,uuid)','execute')
   or has_function_privilege('authenticated','public.issue_commerce_affiliate_commission(uuid,uuid,text,uuid)','execute')
   or has_function_privilege('anon','public.issue_commerce_referral_reward(uuid,uuid,text,uuid)','execute')
   or has_function_privilege('authenticated','public.issue_commerce_referral_reward(uuid,uuid,text,uuid)','execute') then
   raise exception 'Browser roles can directly issue partner balances';
 end if;
end;
$fn$;

rollback;
