-- Phase 3: exercise the recovery worker queue state machine without contacting
-- Termii or Resend. Provider IDs are deterministic synthetic acceptance values.
begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values('fa274000-0000-4000-8000-000000000001','authenticated','authenticated',
 'phase3-recovery-worker@example.invalid','',now(),
 '{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict(id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values('fa274000-0000-4000-8000-000000000101','Phase 3 Recovery Worker','phase3-recovery-worker',
 'fa274000-0000-4000-8000-000000000001','NGN')
on conflict(id) do nothing;

insert into public.commerce_stores(id,workspace_id,name,slug,status)
values('fa274000-0000-4000-8000-000000000201','fa274000-0000-4000-8000-000000000101',
 'Phase 3 Recovery Worker Store','main','active')
on conflict(id) do nothing;

insert into public.commerce_customers(id,workspace_id,full_name,email,phone)
values
 ('fa274000-0000-4000-8000-000000000011','fa274000-0000-4000-8000-000000000101','Retry Customer','retry@example.invalid','+2348011111001'),
 ('fa274000-0000-4000-8000-000000000012','fa274000-0000-4000-8000-000000000101','Complete Customer','complete@example.invalid','+2348011111002'),
 ('fa274000-0000-4000-8000-000000000013','fa274000-0000-4000-8000-000000000101','Opt Out Customer','optout@example.invalid','+2348011111003'),
 ('fa274000-0000-4000-8000-000000000014','fa274000-0000-4000-8000-000000000101','Expired Customer','expired@example.invalid','+2348011111004')
on conflict(id) do nothing;

insert into public.commerce_growth_program_settings(
 workspace_id,abandoned_cart_recovery_enabled,abandoned_cart_delay_minutes
) values('fa274000-0000-4000-8000-000000000101',true,15)
on conflict(workspace_id) do update
 set abandoned_cart_recovery_enabled=true,abandoned_cart_delay_minutes=15;

insert into public.commerce_growth_customer_preferences(
 workspace_id,customer_id,email_opt_in,sms_opt_in,consent_source,consented_at
) values
 ('fa274000-0000-4000-8000-000000000101','fa274000-0000-4000-8000-000000000011',true,false,'customer_settings',now()),
 ('fa274000-0000-4000-8000-000000000101','fa274000-0000-4000-8000-000000000012',true,false,'customer_settings',now()),
 ('fa274000-0000-4000-8000-000000000101','fa274000-0000-4000-8000-000000000013',true,false,'customer_settings',now()),
 ('fa274000-0000-4000-8000-000000000101','fa274000-0000-4000-8000-000000000014',true,false,'customer_settings',now())
on conflict(workspace_id,customer_id) do update
 set email_opt_in=true,sms_opt_in=false,consent_source='customer_settings',consented_at=now(),revoked_at=null;

insert into public.commerce_growth_cart_sessions(
 id,workspace_id,store_id,customer_id,session_hash,recovery_token_hash,items,subtotal_minor,currency,
 status,email_opt_in,sms_opt_in,last_activity_at,recovery_due_at,expires_at
) values
 ('fa274000-0000-4000-8000-000000000501','fa274000-0000-4000-8000-000000000101',
  'fa274000-0000-4000-8000-000000000201','fa274000-0000-4000-8000-000000000011',
  repeat('1',64),repeat('2',64),'[{"variant_id":"fa274000-0000-4000-8000-000000000601","quantity":1}]',
  500000,'NGN','open',true,false,now()-interval '20 minutes',now()-interval '5 minutes',now()+interval '1 day'),
 ('fa274000-0000-4000-8000-000000000502','fa274000-0000-4000-8000-000000000101',
  'fa274000-0000-4000-8000-000000000201','fa274000-0000-4000-8000-000000000012',
  repeat('3',64),repeat('4',64),'[{"variant_id":"fa274000-0000-4000-8000-000000000601","quantity":1}]',
  500000,'NGN','open',true,false,now()-interval '20 minutes',now()-interval '5 minutes',now()+interval '1 day'),
 ('fa274000-0000-4000-8000-000000000503','fa274000-0000-4000-8000-000000000101',
  'fa274000-0000-4000-8000-000000000201','fa274000-0000-4000-8000-000000000013',
  repeat('5',64),repeat('6',64),'[{"variant_id":"fa274000-0000-4000-8000-000000000601","quantity":1}]',
  500000,'NGN','open',true,false,now()-interval '20 minutes',now()-interval '5 minutes',now()+interval '1 day'),
 ('fa274000-0000-4000-8000-000000000504','fa274000-0000-4000-8000-000000000101',
  'fa274000-0000-4000-8000-000000000201','fa274000-0000-4000-8000-000000000014',
  repeat('7',64),repeat('8',64),'[{"variant_id":"fa274000-0000-4000-8000-000000000601","quantity":1}]',
  500000,'NGN','open',true,false,now()-interval '20 minutes',now()-interval '5 minutes',now()-interval '1 second')
on conflict(id) do nothing;

insert into public.commerce_growth_recovery_jobs(
 id,workspace_id,cart_session_id,channel,status,dedupe_key,attempts,max_attempts,next_attempt_at
) values
 ('fa274000-0000-4000-8000-000000000601','fa274000-0000-4000-8000-000000000101',
  'fa274000-0000-4000-8000-000000000501','email','pending','p3-recovery-retry-job',0,3,now()-interval '1 minute'),
 ('fa274000-0000-4000-8000-000000000602','fa274000-0000-4000-8000-000000000101',
  'fa274000-0000-4000-8000-000000000502','email','pending','p3-recovery-complete-job',0,3,now()+interval '1 day'),
 ('fa274000-0000-4000-8000-000000000603','fa274000-0000-4000-8000-000000000101',
  'fa274000-0000-4000-8000-000000000503','email','pending','p3-recovery-optout-job',0,3,now()+interval '1 day'),
 ('fa274000-0000-4000-8000-000000000604','fa274000-0000-4000-8000-000000000101',
  'fa274000-0000-4000-8000-000000000504','email','pending','p3-recovery-expired-job',0,3,now()-interval '1 minute')
on conflict(id) do nothing;

set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);

do $fn$
declare
 v_claim record;
 v_state text;
 v_owner text;
 v_ok boolean;
 v_count integer;
begin
 -- SKIP LOCKED claim, exclusive lease owner, and expired lease reclamation.
 select * into strict v_claim
 from public.claim_commerce_growth_recovery_jobs('phase3-worker-alpha','email',10)
 where id='fa274000-0000-4000-8000-000000000601';
 if v_claim.attempts<>1 then raise exception 'First recovery lease should be attempt one: %',row_to_json(v_claim); end if;

 update public.commerce_growth_recovery_jobs
 set lease_expires_at=now()-interval '1 second'
 where id=v_claim.id and lease_owner='phase3-worker-alpha';
 select * into strict v_claim
 from public.claim_commerce_growth_recovery_jobs('phase3-worker-bravo','email',10)
 where id='fa274000-0000-4000-8000-000000000601';
 if v_claim.attempts<>2 then raise exception 'Expired lease was not reclaimed as attempt two: %',row_to_json(v_claim); end if;

 v_state:=public.fail_commerce_growth_recovery_job(v_claim.id,'phase3-worker-alpha','stale_worker');
 if v_state is not null then raise exception 'Expired worker was able to mutate a reclaimed job'; end if;
 select status,lease_owner into v_state,v_owner from public.commerce_growth_recovery_jobs where id=v_claim.id;
 if v_state<>'processing' or v_owner<>'phase3-worker-bravo' then raise exception 'Reclaimed job unexpectedly left its current lease: %, %',v_state,v_owner; end if;

 v_state:=public.fail_commerce_growth_recovery_job(v_claim.id,'phase3-worker-bravo','provider_error');
 if v_state<>'retry' then raise exception 'Provider failure should move job to retry, got %',v_state; end if;
 update public.commerce_growth_recovery_jobs set next_attempt_at=now()-interval '1 second'
 where id='fa274000-0000-4000-8000-000000000601';

 select * into strict v_claim
 from public.claim_commerce_growth_recovery_jobs('phase3-worker-charlie','email',10)
 where id='fa274000-0000-4000-8000-000000000601';
 if v_claim.attempts<>3 then raise exception 'Retry claim did not increment the attempt counter'; end if;
 v_state:=public.fail_commerce_growth_recovery_job(v_claim.id,'phase3-worker-charlie','provider_error');
 if v_state<>'dead_letter' then raise exception 'Max attempts should move recovery job to dead letter, got %',v_state; end if;

 -- Provider acceptance is recorded once; duplicate completion is rejected.
 update public.commerce_growth_recovery_jobs set next_attempt_at=now()-interval '1 minute'
 where id='fa274000-0000-4000-8000-000000000602';
 select * into strict v_claim
 from public.claim_commerce_growth_recovery_jobs('phase3-worker-delta','email',10)
 where id='fa274000-0000-4000-8000-000000000602';
 v_ok:=public.complete_commerce_growth_recovery_job(
   v_claim.id,'phase3-worker-delta','resend','resend-p3-message-0001'
 );
 if v_ok is not true then raise exception 'Valid recovery completion was rejected'; end if;
 v_ok:=public.complete_commerce_growth_recovery_job(
   v_claim.id,'phase3-worker-delta','resend','resend-p3-message-duplicate'
 );
 if v_ok is not false then raise exception 'Duplicate recovery completion was accepted'; end if;
 if not exists(select 1 from public.commerce_growth_recovery_jobs
   where id=v_claim.id and status='sent' and provider='resend'
     and provider_message_id='resend-p3-message-0001' and sent_at is not null) then
   raise exception 'Accepted provider message ID was not persisted with sent state';
 end if;

 -- Consent revocation suppresses a currently leased job and invalidates its worker.
 update public.commerce_growth_recovery_jobs set next_attempt_at=now()-interval '1 minute'
 where id='fa274000-0000-4000-8000-000000000603';
 select * into strict v_claim
 from public.claim_commerce_growth_recovery_jobs('phase3-worker-echo','email',10)
 where id='fa274000-0000-4000-8000-000000000603';
 v_ok:=public.revoke_commerce_growth_cart_consent(repeat('6',64),'email');
 if v_ok is not true then raise exception 'Consent revocation failed for valid recovery capability'; end if;
 v_ok:=public.complete_commerce_growth_recovery_job(
   v_claim.id,'phase3-worker-echo','resend','must-not-send-after-optout'
 );
 if v_ok is not false then raise exception 'A worker completed a job after the customer revoked consent'; end if;
 if not exists(select 1 from public.commerce_growth_recovery_jobs
   where id=v_claim.id and status='suppressed' and suppressed_reason='customer_opted_out'
     and lease_owner is null and lease_expires_at is null) then
   raise exception 'Revoked consent did not suppress and release the active recovery lease';
 end if;

 -- Expired carts never leave their pending queue state and are not claimed.
 select count(*) into v_count
 from public.claim_commerce_growth_recovery_jobs('phase3-worker-foxtrot','email',10)
 where id='fa274000-0000-4000-8000-000000000604';
 if v_count<>0 then raise exception 'Expired cart was claimed by the recovery worker'; end if;
 if not exists(select 1 from public.commerce_growth_recovery_jobs
   where id='fa274000-0000-4000-8000-000000000604' and status='pending') then
   raise exception 'Expired job should remain pending for expiry/reconciliation policy';
 end if;
end;
$fn$;

reset role;
do $fn$
begin
 if has_function_privilege('anon','public.claim_commerce_growth_recovery_jobs(text,text,integer)','execute')
   or has_function_privilege('authenticated','public.claim_commerce_growth_recovery_jobs(text,text,integer)','execute')
   or not has_function_privilege('service_role','public.claim_commerce_growth_recovery_jobs(text,text,integer)','execute') then
   raise exception 'Recovery claim must remain service-role only';
 end if;
 if has_table_privilege('anon','public.commerce_growth_recovery_jobs','select')
   or has_table_privilege('authenticated','public.commerce_growth_recovery_jobs','select') then
   raise exception 'Recovery queue data must remain hidden from browser roles';
 end if;
end;
$fn$;

rollback;
