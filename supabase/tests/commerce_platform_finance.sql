-- Platform finance regression: isolated local Postgres only.
-- The CI runner executes this file inside a transaction and rolls all fixtures back.
begin;

do $test$
declare
  v_entry uuid;
  v_duplicate uuid;
  v_statement jsonb;
  v_debits bigint;
  v_credits bigint;
  v_rejected boolean := false;
  v_expected_count integer;
  v_store_user uuid := 'f8800000-0000-4000-8000-000000000001';
  v_store_workspace uuid := 'f8800000-0000-4000-8000-000000000101';
  v_store_count integer;
begin
  if not exists(
    select 1 from public.commerce_subscription_plans
    where plan_code='starter' and monthly_price_minor=750000 and annual_price_minor=7500000 and trial_days=14
  ) then
    raise exception 'Starter plan pricing, annual discount or 14-day trial is incorrect';
  end if;
  if not exists(
    select 1 from public.commerce_subscription_plans
    where plan_code='growth' and monthly_price_minor=2000000 and annual_price_minor=20000000 and trial_days=14
  ) then
    raise exception 'Growth plan pricing, annual discount or 14-day trial is incorrect';
  end if;
  if not exists(
    select 1 from public.commerce_subscription_plans
    where plan_code='pro' and monthly_price_minor=5000000 and annual_price_minor=50000000 and trial_days=14
  ) then
    raise exception 'Pro plan pricing, annual discount or 14-day trial is incorrect';
  end if;
  if not exists(
    select 1 from public.commerce_subscription_plans
    where plan_code='free' and product_limit is null
  ) or not exists(
    select 1 from public.commerce_subscription_plans
    where plan_code='starter' and product_limit=100
  ) or not exists(
    select 1 from public.commerce_subscription_plans
    where plan_code='growth' and product_limit=1000
  ) or not exists(
    select 1 from public.commerce_subscription_plans
    where plan_code='pro' and product_limit is null
  ) then
    raise exception 'Catalogue plan allowances do not match the approved no-cap Free policy and Starter/Growth/Pro plan limits';
  end if;
  if not exists(select 1 from public.commerce_plan_entitlements where plan_code='free' and entitlement_key='stores' and is_enabled=true and limit_value is null) then
    raise exception 'Free plan must not enforce an unapproved numeric store allowance';
  end if;
  if not exists(select 1 from public.commerce_plan_entitlements where plan_code='free' and entitlement_key='products' and is_enabled=true and limit_value is null)
    or not exists(select 1 from public.commerce_plan_entitlements where plan_code='starter' and entitlement_key='products' and limit_value=100)
    or not exists(select 1 from public.commerce_plan_entitlements where plan_code='growth' and entitlement_key='products' and limit_value=1000) then
    raise exception 'Server-side product entitlements do not match the approved Free no-cap policy and paid catalogue limits';
  end if;
  if not exists(
    select 1 from information_schema.columns
    where table_schema='public' and table_name='commerce_merchant_settlements' and column_name='revision'
  ) or not exists(
    select 1 from pg_indexes
    where schemaname='public' and indexname='commerce_merchant_settlements_period_revision_key'
  ) then
    raise exception 'Merchant settlement statements are not versioned immutably';
  end if;
  if position('DO UPDATE' in upper(pg_get_functiondef('public.create_commerce_merchant_settlement_statement(uuid,date,date)'::regprocedure)))>0 then
    raise exception 'Merchant settlement statement generation must not overwrite an issued statement';
  end if;

  if not exists(
    select 1 from pg_indexes
    where schemaname='public' and indexname='commerce_subscription_trials_one_per_workspace'
  ) then
    raise exception 'A workspace can start more than one free trial';
  end if;
  if to_regprocedure('public.cancel_commerce_subscription_trial(uuid)') is null
    or has_function_privilege('anon','public.cancel_commerce_subscription_trial(uuid)','EXECUTE')
    or not has_function_privilege('authenticated','public.cancel_commerce_subscription_trial(uuid)','EXECUTE') then
    raise exception 'Trial cancellation RPC is missing or has unsafe grants';
  end if;

  if not exists(
    select 1 from public.commerce_plan_entitlements
    where plan_code='free' and entitlement_key='stores' and is_enabled=true and limit_value is null
  ) then
    raise exception 'Free plan must not impose a numeric store allowance without an approved policy';
  end if;

  insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
  values (v_store_user,'authenticated','authenticated','commerce-free-multi-store@example.invalid','',now(),
    '{"provider":"email","providers":["email"]}','{}',now(),now())
  on conflict (id) do nothing;

  insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
  values(v_store_workspace,'Free multi-store regression','free-multi-store-regression',v_store_user,'NGN');

  insert into public.commerce_workspace_members(workspace_id,user_id,role)
  values(v_store_workspace,v_store_user,'owner');

  if not exists(
    select 1 from public.commerce_subscriptions
    where workspace_id=v_store_workspace and plan_code='free' and status='free'
  ) then
    raise exception 'New workspace must receive the default Free subscription';
  end if;

  insert into public.commerce_stores(workspace_id,name,slug,status)
  values
    (v_store_workspace,'First store','first-store','draft'),
    (v_store_workspace,'Second store','second-store','draft');

  select count(*) into v_store_count
  from public.commerce_stores where workspace_id=v_store_workspace;
  if v_store_count<>2 then
    raise exception 'Free plan store creation should not be blocked by an unapproved numeric cap; found % stores',v_store_count;
  end if;

  if not exists(
    select 1 from public.commerce_platform_settings
    where singleton and commission_rate_basis_points=200
      and grace_period_policy_approved=false and grace_period_days is null
  ) then
    raise exception 'Marketplace commission or unapproved grace-period defaults are incorrect';
  end if;

  select count(*) into v_expected_count
  from information_schema.tables
  where table_schema='public' and table_name in (
    'commerce_subscription_plans','commerce_plan_entitlements','commerce_platform_settings',
    'commerce_subscriptions','commerce_subscription_trials','commerce_billing_invoices',
    'commerce_billing_invoice_items','commerce_subscription_payment_attempts',
    'commerce_billing_notifications','commerce_marketplace_attributions',
    'commerce_marketplace_commissions','commerce_commission_adjustments',
    'commerce_merchant_settlements','commerce_platform_accounts',
    'commerce_platform_journal_entries','commerce_platform_journal_lines',
    'commerce_platform_revenue_schedules','commerce_platform_usage_events',
    'commerce_platform_expenses','commerce_service_revenue',
    'commerce_provider_reconciliations','commerce_financial_audit_events'
  );
  if v_expected_count<>22 then raise exception 'Expected all 22 platform finance tables, found %',v_expected_count; end if;

  if exists(
    select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname in (
      'commerce_subscription_plans','commerce_plan_entitlements','commerce_platform_settings',
      'commerce_subscriptions','commerce_subscription_trials','commerce_billing_invoices',
      'commerce_billing_invoice_items','commerce_subscription_payment_attempts',
      'commerce_billing_notifications','commerce_marketplace_attributions',
      'commerce_marketplace_commissions','commerce_commission_adjustments',
      'commerce_merchant_settlements','commerce_platform_accounts',
      'commerce_platform_journal_entries','commerce_platform_journal_lines',
      'commerce_platform_revenue_schedules','commerce_platform_usage_events',
      'commerce_platform_expenses','commerce_service_revenue',
      'commerce_provider_reconciliations','commerce_financial_audit_events'
    ) and not c.relrowsecurity
  ) then raise exception 'One or more platform finance tables are missing RLS'; end if;

  if has_table_privilege('authenticated','public.commerce_platform_journal_entries','SELECT')
    or has_table_privilege('authenticated','public.commerce_platform_journal_lines','SELECT')
    or has_table_privilege('anon','public.commerce_platform_accounts','SELECT') then
    raise exception 'Platform company ledger is directly exposed to browser roles';
  end if;
  if has_table_privilege('service_role','public.commerce_platform_journal_entries','INSERT') then
    raise exception 'Platform ledger direct INSERT is granted to service_role; use audited SECURITY DEFINER RPCs';
  end if;

  v_entry := commerce_private.post_platform_journal_entry_internal(
    'finance-ci-'||replace(gen_random_uuid()::text,'-',''),
    'ci_financial_integrity',
    gen_random_uuid(),
    'CI balanced platform journal',
    'NGN',
    jsonb_build_array(
      jsonb_build_object('account_code','1000','debit_minor',25000,'credit_minor',0,'description','Test clearing debit'),
      jsonb_build_object('account_code','2000','debit_minor',0,'credit_minor',25000,'description','Test deferred revenue credit')
    ),
    null
  );
  select coalesce(sum(debit_minor),0)::bigint,coalesce(sum(credit_minor),0)::bigint
  into v_debits,v_credits
  from public.commerce_platform_journal_lines
  where journal_entry_id=v_entry;
  if v_debits<>25000 or v_credits<>25000 then
    raise exception 'Posted platform journal did not balance: debits %, credits %',v_debits,v_credits;
  end if;

  v_duplicate := commerce_private.post_platform_journal_entry_internal(
    'finance-ci-'||'idempotent-fixture',
    'ci_financial_integrity',
    gen_random_uuid(),
    'CI idempotent platform journal',
    'NGN',
    jsonb_build_array(
      jsonb_build_object('account_code','1000','debit_minor',10000,'credit_minor',0,'description','Idempotency debit'),
      jsonb_build_object('account_code','2000','debit_minor',0,'credit_minor',10000,'description','Idempotency credit')
    ),
    null
  );
  v_entry := commerce_private.post_platform_journal_entry_internal(
    'finance-ci-'||'idempotent-fixture',
    'ci_financial_integrity',
    (select source_id from public.commerce_platform_journal_entries where id=v_duplicate),
    'CI idempotent platform journal',
    'NGN',
    jsonb_build_array(
      jsonb_build_object('account_code','1000','debit_minor',10000,'credit_minor',0,'description','Idempotency debit'),
      jsonb_build_object('account_code','2000','debit_minor',0,'credit_minor',10000,'description','Idempotency credit')
    ),
    null
  );
  if v_duplicate<>v_entry then raise exception 'Matching idempotent replay created another journal'; end if;
  if (select count(*) from public.commerce_platform_journal_lines where journal_entry_id=v_entry)<>2 then
    raise exception 'Matching idempotent replay duplicated journal lines';
  end if;

  v_rejected := false;
  begin
    perform commerce_private.post_platform_journal_entry_internal(
      'finance-ci-'||'idempotent-fixture',
      'ci_financial_integrity',
      (select source_id from public.commerce_platform_journal_entries where id=v_duplicate),
      'CI idempotent platform journal',
      'NGN',
      jsonb_build_array(
        jsonb_build_object('account_code','1000','debit_minor',11000,'credit_minor',0,'description','Different debit'),
        jsonb_build_object('account_code','2000','debit_minor',0,'credit_minor',11000,'description','Different credit')
      ),
      null
    );
  exception when unique_violation then
    v_rejected := true;
  end;
  if not v_rejected then raise exception 'Different posting reused an existing idempotency key'; end if;

  v_rejected := false;
  begin
    perform commerce_private.post_platform_journal_entry_internal(
      'finance-ci-unbalanced-'||replace(gen_random_uuid()::text,'-',''),
      'ci_financial_integrity',
      gen_random_uuid(),
      'CI unbalanced journal must fail',
      'NGN',
      jsonb_build_array(
        jsonb_build_object('account_code','1000','debit_minor',25000,'credit_minor',0,'description','Test debit'),
        jsonb_build_object('account_code','2000','debit_minor',0,'credit_minor',24999,'description','Mismatched credit')
      ),
      null
    );
  exception when check_violation then
    v_rejected := true;
  end;
  if not v_rejected then raise exception 'Unbalanced journal was not rejected'; end if;

  v_statement := public.get_commerce_platform_financial_statements(current_date,current_date,'NGN');
  if coalesce((v_statement->>'period_balanced')::boolean,false) is not true then
    raise exception 'Platform trial balance does not reconcile';
  end if;
  if coalesce((v_statement->>'balance_sheet_balanced')::boolean,false) is not true then
    raise exception 'Platform balance sheet does not balance';
  end if;
  if v_statement->>'currency'<>'NGN' then
    raise exception 'Platform statements did not preserve the selected currency';
  end if;
end;
$test$;

rollback;
