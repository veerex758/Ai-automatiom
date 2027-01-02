-- Phase 3: saved-cart opt-in, recovery cancellation and consent revocation.
-- Disposable CI database only.
begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values('fa270000-0000-4000-8000-000000000001','authenticated','authenticated','phase3-owner@example.invalid','',now(),
  '{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict(id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values('fa270000-0000-4000-8000-000000000101','Phase 3 Test','phase3-test','fa270000-0000-4000-8000-000000000001','NGN')
on conflict(id) do nothing;

insert into public.commerce_stores(id,workspace_id,name,slug,status)
values('fa270000-0000-4000-8000-000000000201','fa270000-0000-4000-8000-000000000101','Phase 3 Store','main','active')
on conflict(id) do nothing;

insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values('fa270000-0000-4000-8000-000000000301','fa270000-0000-4000-8000-000000000101','online_store','Online Store','active')
on conflict(id) do nothing;

insert into public.commerce_inventory_locations(id,workspace_id,name)
values('fa270000-0000-4000-8000-000000000401','fa270000-0000-4000-8000-000000000101','Main')
on conflict(id) do nothing;

insert into public.commerce_products(id,workspace_id,title,description,status,category,tags)
values('fa270000-0000-4000-8000-000000000501','fa270000-0000-4000-8000-000000000101',
  'Phase Three Shoe','Comfortable running shoe','active','Footwear',array['running','shoe'])
on conflict(id) do nothing;

insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values('fa270000-0000-4000-8000-000000000601','fa270000-0000-4000-8000-000000000101',
  'fa270000-0000-4000-8000-000000000501','P3-SHOE-01','Default',500000,'NGN')
on conflict(id) do nothing;

insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values('fa270000-0000-4000-8000-000000000101','fa270000-0000-4000-8000-000000000601',
  'fa270000-0000-4000-8000-000000000401',5,0)
on conflict do nothing;

do $fn$
declare v_default public.commerce_growth_program_settings%rowtype;
begin
  select * into v_default from public.commerce_growth_program_settings
  where workspace_id='fa270000-0000-4000-8000-000000000101';
  if not found then raise exception 'Growth settings were not created for workspace'; end if;
  if v_default.abandoned_cart_recovery_enabled or v_default.referral_program_enabled
    or v_default.affiliate_program_enabled or v_default.google_feed_enabled then
    raise exception 'Growth programmes must be disabled by default';
  end if;
end;
$fn$;

update public.commerce_growth_program_settings
set abandoned_cart_recovery_enabled=true,abandoned_cart_delay_minutes=15
where workspace_id='fa270000-0000-4000-8000-000000000101';

reset role;
set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);

do $fn$
declare
  v_saved jsonb;
  v_cart_id uuid;
  v_job_status text;
  v_email_pref boolean;
  v_sms_pref boolean;
  v_cancelled boolean;
  v_invalid jsonb;
begin
  v_invalid:=public.save_commerce_growth_cart_session(
    'phase3-test','main',repeat('a',64),repeat('b',64),
    'Phase Three Customer','phase3-customer@example.invalid',
    repeat('c',64),null,null,
    '[{"variant_id":"fa270000-0000-4000-8000-000000000601","quantity":1}]'::jsonb,
    false,false
  );
  if v_invalid->>'ok'<>'false' or v_invalid->>'error'<>'invalid_recovery_request' then
    raise exception 'Saved cart without explicit reminder consent was accepted: %',v_invalid;
  end if;

  v_saved:=public.save_commerce_growth_cart_session(
    'phase3-test','main',repeat('d',64),repeat('e',64),
    'Phase Three Customer','phase3-customer@example.invalid',
    repeat('f',64),null,null,
    '[{"variant_id":"fa270000-0000-4000-8000-000000000601","quantity":1}]'::jsonb,
    true,false
  );
  if v_saved->>'ok'<>'true' or v_saved->>'recovery_enabled'<>'true' then
    raise exception 'Consented saved-cart request was not accepted: %',v_saved;
  end if;
  v_cart_id:=(v_saved->>'cart_session_id')::uuid;

  if (select count(*) from public.commerce_growth_recovery_jobs
      where cart_session_id=v_cart_id and channel='email' and status='pending')<>1 then
    raise exception 'Email opt-in did not create one pending recovery job';
  end if;
  if exists(select 1 from public.commerce_growth_recovery_jobs
    where cart_session_id=v_cart_id and channel='sms') then
    raise exception 'Unselected SMS channel created a recovery job';
  end if;
  if exists(select 1 from information_schema.columns where table_schema='public'
    and table_name='commerce_growth_cart_sessions' and column_name in ('email','phone','email_address','phone_number')) then
    raise exception 'Saved cart session contains direct contact columns';
  end if;

  select email_opt_in,sms_opt_in into v_email_pref,v_sms_pref
  from public.commerce_growth_customer_preferences
  where workspace_id='fa270000-0000-4000-8000-000000000101'
    and customer_id=(select customer_id from public.commerce_growth_cart_sessions where id=v_cart_id);
  if v_email_pref is not true or v_sms_pref is not false then
    raise exception 'Channel preferences do not match explicit customer choices';
  end if;

  v_cancelled:=public.revoke_commerce_growth_cart_consent(repeat('e',64),'email');
  if v_cancelled is not true then raise exception 'Customer could not revoke email reminder consent'; end if;

  select status into v_job_status from public.commerce_growth_recovery_jobs
  where cart_session_id=v_cart_id and channel='email';
  if v_job_status<>'suppressed' then
    raise exception 'Revoked email consent did not suppress pending recovery job: %',v_job_status;
  end if;
  select email_opt_in into v_email_pref from public.commerce_growth_customer_preferences
  where workspace_id='fa270000-0000-4000-8000-000000000101'
    and customer_id=(select customer_id from public.commerce_growth_cart_sessions where id=v_cart_id);
  if v_email_pref is not false then raise exception 'Email consent remains active after revocation'; end if;

  v_cancelled:=public.cancel_commerce_growth_cart_session_by_token(v_cart_id,repeat('e',64));
  if v_cancelled is not true then raise exception 'Valid recovery capability did not cancel saved cart'; end if;
  if (select status from public.commerce_growth_cart_sessions where id=v_cart_id)<>'cancelled' then
    raise exception 'Saved cart cancellation was not persisted';
  end if;
end;
$fn$;

reset role;
do $fn$
begin
  if has_table_privilege('anon','public.commerce_growth_cart_sessions','select')
    or has_table_privilege('authenticated','public.commerce_growth_cart_sessions','select')
    or has_table_privilege('anon','public.commerce_growth_recovery_jobs','select')
    or has_table_privilege('authenticated','public.commerce_growth_recovery_jobs','select')
    or has_table_privilege('anon','public.commerce_growth_customer_preferences','select')
    or has_table_privilege('authenticated','public.commerce_growth_customer_preferences','select') then
    raise exception 'Browser roles can read saved-cart identity or recovery queue data';
  end if;
  if has_function_privilege('anon','public.claim_commerce_growth_recovery_jobs(text,text,integer)','execute')
    or has_function_privilege('authenticated','public.claim_commerce_growth_recovery_jobs(text,text,integer)','execute')
    or not has_function_privilege('service_role','public.claim_commerce_growth_recovery_jobs(text,text,integer)','execute') then
    raise exception 'Growth recovery worker claim RPC is not service-role only';
  end if;
end;
$fn$;

rollback;
