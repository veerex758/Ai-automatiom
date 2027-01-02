-- Phase 3: referral programme and affiliate ledger access/constraint invariants.
begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values('fa271000-0000-4000-8000-000000000001','authenticated','authenticated','affiliate-owner@example.invalid','',now(),
  '{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict(id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values('fa271000-0000-4000-8000-000000000101','Affiliate Test','affiliate-test','fa271000-0000-4000-8000-000000000001','NGN')
on conflict(id) do nothing;

insert into public.commerce_stores(id,workspace_id,name,slug,status)
values('fa271000-0000-4000-8000-000000000201','fa271000-0000-4000-8000-000000000101','Affiliate Store','main','active')
on conflict(id) do nothing;

insert into public.commerce_growth_program_settings(workspace_id,affiliate_program_enabled,referral_program_enabled,
  affiliate_default_commission_bps,affiliate_attribution_window_days,affiliate_return_window_days,
  referral_inviter_reward_minor,referral_referred_reward_minor)
values('fa271000-0000-4000-8000-000000000101',true,true,500,30,14,1000,500)
on conflict(workspace_id) do update set affiliate_program_enabled=true,referral_program_enabled=true;

insert into public.commerce_affiliates(
  id,workspace_id,display_name,handle,channel,commission_bps,attribution_window_days,return_window_days,status,created_by
) values(
  'fa271000-0000-4000-8000-000000000301','fa271000-0000-4000-8000-000000000101',
  'Test Creator','test-creator','creator',750,30,14,'active','fa271000-0000-4000-8000-000000000001'
)
on conflict(id) do nothing;

insert into public.commerce_store_share_links(
  id,workspace_id,store_id,token,target_type,campaign_name,source,medium,campaign,affiliate_id,
  affiliate_commission_bps,affiliate_attribution_window_days,created_by
) values(
  'fa271000-0000-4000-8000-000000000401','fa271000-0000-4000-8000-000000000101',
  'fa271000-0000-4000-8000-000000000201',repeat('c',48),'store','Creator launch','creator','social',
  'creator-launch','fa271000-0000-4000-8000-000000000301',750,30,'fa271000-0000-4000-8000-000000000001'
)
on conflict(id) do nothing;

insert into public.commerce_referral_codes(
  id,workspace_id,store_id,code,owner_type,status,created_by
) values(
  'fa271000-0000-4000-8000-000000000501','fa271000-0000-4000-8000-000000000101',
  'fa271000-0000-4000-8000-000000000201','CREATOR01','merchant','active',
  'fa271000-0000-4000-8000-000000000001'
)
on conflict(id) do nothing;

set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);

do $fn$
declare
  v_reconcile jsonb;
  v_count integer;
begin
  if not exists(select 1 from public.commerce_store_share_links
    where id='fa271000-0000-4000-8000-000000000401'
      and affiliate_id='fa271000-0000-4000-8000-000000000301'
      and affiliate_commission_bps=750 and affiliate_attribution_window_days=30) then
    raise exception 'Affiliate campaign link did not persist the agreed rate snapshot';
  end if;

  if not exists(select 1 from public.commerce_referral_codes
    where code='CREATOR01' and owner_type='merchant' and status='active') then
    raise exception 'Merchant referral code was not persisted';
  end if;

  select count(*) into v_count
  from pg_trigger t
  join pg_proc p on p.oid=t.tgfoid
  join pg_namespace n on n.oid=p.pronamespace
  where not t.tgisinternal
    and t.tgname='commerce_orders_paid_growth_ledger'
    and n.nspname='commerce_private'
    and p.proname='record_commerce_paid_growth_ledger_entries';
  if v_count<>1 then
    raise exception 'Paid-order growth trigger must call the existing record_commerce_paid_growth_ledger_entries function';
  end if;

  select count(*) into v_count from pg_trigger
  where not tgisinternal and tgname in ('commerce_affiliate_ledger_immutable','commerce_referral_reward_ledger_immutable');
  if v_count<>2 then raise exception 'Both growth reward ledgers must be append-only'; end if;

  v_reconcile:=public.reconcile_commerce_growth_ledgers(null);
  if v_reconcile->>'affiliate_commissions_reconciled'<>'0'
    or v_reconcile->>'referral_rewards_reconciled'<>'0' then
    raise exception 'Empty ledger reconciliation returned unexpected changes: %',v_reconcile;
  end if;

  begin
    insert into public.commerce_affiliates(workspace_id,display_name,commission_bps,attribution_window_days,return_window_days)
    values('fa271000-0000-4000-8000-000000000101','Invalid Commission Rate',5001,30,14);
    raise exception 'Affiliate accepted commission above 50 percent';
  exception when check_violation then null;
  end;

  begin
    insert into public.commerce_referral_codes(workspace_id,code,owner_type)
    values('fa271000-0000-4000-8000-000000000101','bad-code','merchant');
    raise exception 'Referral code accepted invalid lowercase or punctuation';
  exception when check_violation then null;
  end;
end;
$fn$;

reset role;
do $fn$
begin
  if has_table_privilege('anon','public.commerce_affiliates','select')
    or has_table_privilege('authenticated','public.commerce_affiliates','select')
    or has_table_privilege('anon','public.commerce_affiliate_commissions','select')
    or has_table_privilege('authenticated','public.commerce_affiliate_commissions','select')
    or has_table_privilege('anon','public.commerce_referral_codes','select')
    or has_table_privilege('authenticated','public.commerce_referral_codes','select')
    or has_table_privilege('anon','public.commerce_referral_rewards','select')
    or has_table_privilege('authenticated','public.commerce_referral_rewards','select') then
    raise exception 'Public/browser access leaked into private affiliate and referral accounting';
  end if;
  if has_function_privilege('anon','public.reconcile_commerce_growth_ledgers(uuid)','execute')
    or has_function_privilege('authenticated','public.reconcile_commerce_growth_ledgers(uuid)','execute')
    or not has_function_privilege('service_role','public.reconcile_commerce_growth_ledgers(uuid)','execute') then
    raise exception 'Growth ledger reconciliation is not service-role only';
  end if;
end;
$fn$;

rollback;
