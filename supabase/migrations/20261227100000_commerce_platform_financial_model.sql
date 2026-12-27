-- Commerce platform subscriptions, marketplace monetization and company ledger.
-- This is a repository migration only. It must be reviewed and tested on an isolated
-- database before any production migration is authorized or applied.

create sequence if not exists public.commerce_billing_invoice_number_seq;

create table if not exists public.commerce_subscription_plans (
  plan_code text primary key check (plan_code in ('free','starter','growth','pro','enterprise')),
  display_name text not null,
  currency char(3) not null default 'NGN' check (currency ~ '^[A-Z]{3}$'),
  monthly_price_minor bigint check (monthly_price_minor is null or monthly_price_minor >= 0),
  annual_price_minor bigint check (annual_price_minor is null or annual_price_minor >= 0),
  product_limit integer check (product_limit is null or product_limit >= 0),
  trial_days integer not null default 0 check (trial_days in (0,14)),
  is_custom_priced boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (plan_code='enterprise' and is_custom_priced and monthly_price_minor is null and annual_price_minor is null)
    or (plan_code<>'enterprise' and not is_custom_priced
      and monthly_price_minor is not null and annual_price_minor is not null
      and annual_price_minor=monthly_price_minor*10)
  )
);

insert into public.commerce_subscription_plans
  (plan_code,display_name,currency,monthly_price_minor,annual_price_minor,product_limit,trial_days,is_custom_priced)
values
  ('free','Free','NGN',0,0,10,0,false),
  ('starter','Starter','NGN',750000,7500000,100,14,false),
  ('growth','Growth','NGN',2000000,20000000,1000,14,false),
  ('pro','Pro','NGN',5000000,50000000,null,14,false),
  ('enterprise','Enterprise','NGN',null,null,null,0,true)
on conflict (plan_code) do update set
  display_name=excluded.display_name,
  currency=excluded.currency,
  monthly_price_minor=excluded.monthly_price_minor,
  annual_price_minor=excluded.annual_price_minor,
  product_limit=excluded.product_limit,
  trial_days=excluded.trial_days,
  is_custom_priced=excluded.is_custom_priced,
  is_active=true,
  updated_at=now();

create table if not exists public.commerce_plan_entitlements (
  plan_code text not null references public.commerce_subscription_plans(plan_code) on delete cascade,
  entitlement_key text not null check (entitlement_key ~ '^[a-z][a-z0-9_]{1,79}$'),
  is_enabled boolean not null default true,
  limit_value bigint check (limit_value is null or limit_value >= 0),
  limit_unit text,
  notes text,
  updated_at timestamptz not null default now(),
  primary key (plan_code,entitlement_key)
);

insert into public.commerce_plan_entitlements(plan_code,entitlement_key,is_enabled,limit_value,limit_unit,notes) values
  ('free','stores',true,1,'stores','Approved Free plan maximum: one store.'),
  ('free','products',true,10,'products','Approved Free plan maximum: 10 products.'),
  ('free','basic_inventory',true,null,null,'Basic inventory.'),
  ('free','basic_order_management',true,null,null,'Basic order management.'),
  ('free','basic_customer_management',true,null,null,'Basic customer management.'),
  ('free','standard_checkout',true,null,null,'Standard checkout.'),
  ('free','ai_store_assistant',true,null,'usage_units','Allowance must be configured before hard usage caps are enforced.'),
  ('free','advanced_automation',false,null,null,'Excluded from Free.'),
  ('free','advanced_reporting',false,null,null,'Excluded from Free.'),
  ('free','advanced_integrations',false,null,null,'Excluded from Free.'),
  ('free','advanced_staff_management',false,null,null,'Excluded from Free.'),
  ('starter','products',true,100,'products','Approved Starter plan maximum: 100 products.'),
  ('starter','storefront_customization',true,null,null,'Included.'),
  ('starter','basic_inventory',true,null,null,'Included.'),
  ('starter','order_management',true,null,null,'Included.'),
  ('starter','customer_management',true,null,null,'Included.'),
  ('starter','payment_integrations',true,null,null,'Included.'),
  ('starter','delivery_configuration',true,null,null,'Included.'),
  ('starter','basic_reporting',true,null,null,'Included.'),
  ('starter','ai_store_assistant',true,null,'usage_units','Allowance must be configured before hard usage caps are enforced.'),
  ('growth','products',true,1000,'products','Approved Growth plan maximum: 1,000 products.'),
  ('growth','multiple_warehouses',true,null,null,'Included.'),
  ('growth','advanced_inventory',true,null,null,'Included.'),
  ('growth','purchasing_supplier_management',true,null,null,'Included.'),
  ('growth','staff_accounts_permissions',true,null,null,'Included.'),
  ('growth','social_commerce',true,null,null,'Included.'),
  ('growth','advanced_analytics',true,null,null,'Included.'),
  ('growth','customer_segmentation',true,null,null,'Included.'),
  ('growth','marketing_automation',true,null,null,'Included.'),
  ('growth','ai_store_assistant',true,null,'usage_units','Allowance must be configured before hard usage caps are enforced.'),
  ('pro','products',true,null,'products','Higher or negotiated catalogue limits; no fixed numeric cap.'),
  ('pro','advanced_inventory',true,null,null,'Included.'),
  ('pro','warehouse_operations',true,null,null,'Included.'),
  ('pro','accounting_financial_reporting',true,null,null,'Included.'),
  ('pro','advanced_permissions',true,null,null,'Included.'),
  ('pro','automated_workflows',true,null,null,'Included.'),
  ('pro','advanced_ai_assistance',true,null,'usage_units','Allowance must be configured before hard usage caps are enforced.'),
  ('pro','customer_intelligence',true,null,null,'Included.'),
  ('pro','advanced_integrations',true,null,null,'Included.'),
  ('pro','advanced_analytics',true,null,null,'Included.'),
  ('enterprise','custom_usage_limits',true,null,null,'Contract-defined.'),
  ('enterprise','multiple_business_entities',true,null,null,'Included subject to contract.'),
  ('enterprise','advanced_access_controls',true,null,null,'Included subject to contract.'),
  ('enterprise','custom_workflows',true,null,null,'Included subject to contract.'),
  ('enterprise','dedicated_integration_support',true,null,null,'Included subject to contract.'),
  ('enterprise','advanced_reporting',true,null,null,'Included subject to contract.')
on conflict (plan_code,entitlement_key) do update set
  is_enabled=excluded.is_enabled,limit_value=excluded.limit_value,
  limit_unit=excluded.limit_unit,notes=excluded.notes,updated_at=now();

create table if not exists public.commerce_platform_settings (
  singleton boolean primary key default true check (singleton),
  commission_rate_basis_points integer not null default 200 check (commission_rate_basis_points between 0 and 10000),
  commission_policy_version integer not null default 1 check (commission_policy_version > 0),
  commission_earning_state text not null default 'paid' check (commission_earning_state in ('paid')),
  commission_basis_policy text not null default 'post_discount_merchandise_subtotal_excluding_delivery_and_separately_collected_tax',
  proposed_grace_period_days integer not null default 7 check (proposed_grace_period_days between 1 and 30),
  grace_period_days integer check (grace_period_days is null or grace_period_days between 1 and 30),
  grace_period_policy_approved boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.commerce_platform_settings(singleton) values(true) on conflict(singleton) do nothing;

create table if not exists public.commerce_subscriptions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.commerce_workspaces(id) on delete cascade,
  plan_code text not null default 'free' references public.commerce_subscription_plans(plan_code),
  status text not null default 'free'
    check(status in ('free','trialing','active','past_due','suspended','cancelled')),
  billing_interval text not null default 'monthly' check(billing_interval in ('monthly','annual')),
  currency char(3) not null default 'NGN' check(currency ~ '^[A-Z]{3}$'),
  current_period_start date,
  current_period_end date,
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  grace_started_at timestamptz,
  grace_ends_at timestamptz,
  cancel_at_period_end boolean not null default false,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (status='trialing' and trial_started_at is not null and trial_ends_at is not null and trial_ends_at>trial_started_at)
    or status<>'trialing'
  )
);

create table if not exists public.commerce_subscription_trials (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null unique references auth.users(id) on delete restrict,
  workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
  plan_code text not null references public.commerce_subscription_plans(plan_code),
  started_at timestamptz not null default now(),
  ends_at timestamptz not null,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  check(plan_code in ('starter','growth','pro')),
  check(ends_at=started_at+interval '14 days')
);
create unique index if not exists commerce_subscription_trials_one_per_workspace
  on public.commerce_subscription_trials(workspace_id);

create table if not exists public.commerce_billing_invoices (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
  subscription_id uuid not null references public.commerce_subscriptions(id) on delete restrict,
  invoice_number text not null unique default (
    'COM-'||to_char(current_date,'YYYYMMDD')||'-'||
    lpad(nextval('public.commerce_billing_invoice_number_seq')::text,8,'0')
  ),
  plan_code text not null references public.commerce_subscription_plans(plan_code),
  billing_interval text not null check(billing_interval in ('monthly','annual')),
  currency char(3) not null default 'NGN' check(currency ~ '^[A-Z]{3}$'),
  subtotal_minor bigint not null check(subtotal_minor>=0),
  tax_minor bigint not null default 0 check(tax_minor>=0),
  total_minor bigint not null check(total_minor=subtotal_minor+tax_minor),
  period_start date not null,
  period_end date not null,
  status text not null default 'open' check(status in ('draft','open','paid','void','past_due')),
  issued_at timestamptz not null default now(),
  due_at timestamptz not null default (now()+interval '7 days'),
  paid_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check(period_end>=period_start),
  unique(id,workspace_id)
);

create table if not exists public.commerce_billing_invoice_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
  invoice_id uuid not null,
  description text not null check(char_length(btrim(description)) between 2 and 240),
  quantity integer not null default 1 check(quantity>0),
  unit_price_minor bigint not null check(unit_price_minor>=0),
  line_total_minor bigint not null check(line_total_minor=quantity*unit_price_minor),
  created_at timestamptz not null default now(),
  foreign key(invoice_id,workspace_id) references public.commerce_billing_invoices(id,workspace_id) on delete restrict
);

create table if not exists public.commerce_subscription_payment_attempts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
  subscription_id uuid not null references public.commerce_subscriptions(id) on delete restrict,
  invoice_id uuid not null references public.commerce_billing_invoices(id) on delete restrict,
  provider text not null check(provider in ('paystack','flutterwave')),
  provider_reference text not null check(char_length(provider_reference) between 12 and 180),
  provider_transaction_id text,
  provider_environment text not null check(provider_environment in ('sandbox','production')),
  amount_minor bigint not null check(amount_minor>0),
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  status text not null default 'pending' check(status in ('pending','succeeded','failed','reversed')),
  verified_at timestamptz,
  reconciliation_status text not null default 'pending' check(reconciliation_status in ('pending','resolved','manual_review')),
  reconciliation_attempts integer not null default 0 check(reconciliation_attempts>=0),
  next_reconciliation_at timestamptz not null default (now()+interval '2 minutes'),
  last_reconciled_at timestamptz,
  last_reconciliation_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(provider,provider_reference),
  unique(id,workspace_id)
);

create index if not exists commerce_subscription_payment_reconciliation_due_idx
  on public.commerce_subscription_payment_attempts(next_reconciliation_at,created_at)
  where status in ('pending','failed') and reconciliation_status='pending';

create table if not exists public.commerce_billing_notifications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  notification_key text not null,
  notification_type text not null check(notification_type in ('trial_started','trial_reminder','trial_expired','payment_failed','grace_expired','renewal_reminder','subscription_changed')),
  title text not null,
  message text not null,
  scheduled_at timestamptz not null default now(),
  delivered_at timestamptz,
  acknowledged_at timestamptz,
  created_at timestamptz not null default now(),
  unique(workspace_id,notification_key)
);

create table if not exists public.commerce_marketplace_attributions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
  store_id uuid not null,
  order_id uuid not null,
  acquisition_channel text not null check(acquisition_channel='commerce_marketplace'),
  source_reference text not null check(char_length(source_reference) between 8 and 180),
  customer_session_reference text,
  attribution_token_nonce text not null unique,
  attributed_at timestamptz not null,
  policy_version integer not null default 1 check(policy_version>0),
  created_at timestamptz not null default now(),
  foreign key(order_id,workspace_id) references public.commerce_orders(id,workspace_id) on delete restrict,
  foreign key(store_id,workspace_id) references public.commerce_stores(id,workspace_id) on delete restrict,
  unique(order_id),
  unique(id,workspace_id)
);

create table if not exists public.commerce_marketplace_commissions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
  order_id uuid not null,
  attribution_id uuid not null,
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  eligible_merchandise_minor bigint not null check(eligible_merchandise_minor>=0),
  rate_basis_points integer not null check(rate_basis_points between 0 and 10000),
  commission_minor bigint not null check(commission_minor>=0),
  policy_version integer not null check(policy_version>0),
  status text not null default 'earned' check(status in ('earned','partially_adjusted','fully_reversed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key(order_id,workspace_id) references public.commerce_orders(id,workspace_id) on delete restrict,
  foreign key(attribution_id,workspace_id) references public.commerce_marketplace_attributions(id,workspace_id) on delete restrict,
  unique(order_id),
  unique(id,workspace_id)
);

create table if not exists public.commerce_commission_adjustments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
  commission_id uuid not null references public.commerce_marketplace_commissions(id) on delete restrict,
  refund_id uuid not null references public.commerce_refund_requests(id) on delete restrict,
  refunded_merchandise_minor bigint not null check(refunded_merchandise_minor>0),
  commission_adjustment_minor bigint not null check(commission_adjustment_minor>0),
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  reason text not null,
  created_at timestamptz not null default now(),
  unique(refund_id)
);

create table if not exists public.commerce_merchant_settlements (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
  period_start date not null,
  period_end date not null,
  revision integer not null default 1 check(revision>0),
  currency char(3) not null check(currency ~ '^[A-Z]{3}
  eligible_marketplace_gmv_minor bigint not null default 0 check(eligible_marketplace_gmv_minor>=0),
  commission_minor bigint not null default 0 check(commission_minor>=0),
  refunded_merchandise_minor bigint not null default 0 check(refunded_merchandise_minor>=0),
  commission_adjustments_minor bigint not null default 0 check(commission_adjustments_minor>=0),
  merchant_proceeds_minor bigint not null default 0 check(merchant_proceeds_minor>=0),
  status text not null default 'statement_ready' check(status in ('statement_ready','reconciliation_pending','reconciled','paid','needs_review')),
  provider_settlement_reference text,
  payout_state text not null default 'not_configured'
    check(payout_state in ('not_configured','pending_provider_transfer','provider_confirmed','paid')),
  reconciled_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  constraint commerce_merchant_settlements_period_revision_key unique(workspace_id,period_start,period_end,revision),
  check(period_end>=period_start)
);

create table if not exists public.commerce_platform_accounts (
  account_code text primary key check(account_code ~ '^[0-9]{4}$'),
  account_name text not null,
  account_type text not null check(account_type in ('asset','liability','equity','revenue','expense')),
  normal_balance text not null check(normal_balance in ('debit','credit')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.commerce_platform_accounts(account_code,account_name,account_type,normal_balance) values
  ('1000','Provider clearing','asset','debit'),
  ('1100','Marketplace commission receivable','asset','debit'),
  ('2000','Deferred subscription revenue','liability','credit'),
  ('2100','Merchant settlement payable','liability','credit'),
  ('4000','Subscription revenue','revenue','credit'),
  ('4100','Marketplace commission revenue','revenue','credit'),
  ('4200','Additional service revenue','revenue','credit'),
  ('5000','Payment provider fees','expense','debit'),
  ('5100','AI inference and image generation','expense','debit'),
  ('5200','Logistics service costs','expense','debit'),
  ('5300','Hosting, database and infrastructure','expense','debit'),
  ('5400','Marketing and customer acquisition','expense','debit'),
  ('5500','Engineering and maintenance','expense','debit'),
  ('5600','Customer support','expense','debit'),
  ('5700','Security, compliance and administration','expense','debit')
on conflict(account_code) do update set
  account_name=excluded.account_name,account_type=excluded.account_type,
  normal_balance=excluded.normal_balance,is_active=true;

create table if not exists public.commerce_platform_journal_entries (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique check(char_length(idempotency_key) between 8 and 200),
  source_type text not null,
  source_id uuid,
  description text not null check(char_length(btrim(description)) between 2 and 240),
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  posted_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.commerce_platform_journal_lines (
  id uuid primary key default gen_random_uuid(),
  journal_entry_id uuid not null references public.commerce_platform_journal_entries(id) on delete restrict,
  account_code text not null references public.commerce_platform_accounts(account_code) on delete restrict,
  description text,
  debit_minor bigint not null default 0 check(debit_minor>=0),
  credit_minor bigint not null default 0 check(credit_minor>=0),
  created_at timestamptz not null default now(),
  check((debit_minor>0 and credit_minor=0) or (credit_minor>0 and debit_minor=0))
);

create index if not exists commerce_platform_journal_lines_account_idx
  on public.commerce_platform_journal_lines(account_code,journal_entry_id);

create table if not exists public.commerce_platform_revenue_schedules (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null unique references public.commerce_billing_invoices(id) on delete restrict,
  workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
  amount_minor bigint not null check(amount_minor>=0),
  recognized_minor bigint not null default 0 check(recognized_minor>=0 and recognized_minor<=amount_minor),
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  service_period_start date not null,
  service_period_end date not null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  check(service_period_end>=service_period_start)
);

create table if not exists public.commerce_platform_usage_events (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique check(char_length(idempotency_key) between 8 and 200),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
  user_id uuid references auth.users(id) on delete set null,
  feature_key text not null,
  usage_units bigint not null default 1 check(usage_units>0),
  input_tokens bigint not null default 0 check(input_tokens>=0),
  output_tokens bigint not null default 0 check(output_tokens>=0),
  cost_minor bigint not null default 0 check(cost_minor>=0),
  currency char(3) not null default 'NGN' check(currency ~ '^[A-Z]{3}$'),
  usage_period date not null default date_trunc('month',now())::date,
  created_at timestamptz not null default now()
);

create index if not exists commerce_platform_usage_workspace_period_idx
  on public.commerce_platform_usage_events(workspace_id,usage_period,feature_key);

create table if not exists public.commerce_platform_expenses (
  id uuid primary key default gen_random_uuid(),
  expense_date date not null default current_date,
  category text not null check(category in ('provider_fees','ai_inference','logistics','infrastructure','marketing','engineering','customer_support','security_compliance','administration')),
  vendor text,
  description text not null check(char_length(btrim(description)) between 2 and 240),
  amount_minor bigint not null check(amount_minor>0),
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  status text not null default 'posted' check(status='posted'),
  journal_entry_id uuid references public.commerce_platform_journal_entries(id) on delete restrict,
  idempotency_key text not null unique,
  external_reference text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.commerce_service_revenue (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique,
  workspace_id uuid references public.commerce_workspaces(id) on delete restrict,
  service_type text not null check(service_type in ('ai_usage','logistics','supplier','dropshipping','premium_feature','enterprise','integration','other')),
  description text not null,
  revenue_minor bigint not null check(revenue_minor>=0),
  direct_cost_minor bigint not null default 0 check(direct_cost_minor>=0),
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  journal_entry_id uuid references public.commerce_platform_journal_entries(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table if not exists public.commerce_provider_reconciliations (
  id uuid primary key default gen_random_uuid(),
  provider text not null check(provider in ('paystack','flutterwave')),
  provider_environment text not null check(provider_environment in ('sandbox','production')),
  statement_reference text not null,
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  expected_minor bigint not null,
  reported_minor bigint not null,
  provider_fees_minor bigint not null default 0 check(provider_fees_minor>=0),
  discrepancy_minor bigint generated always as (reported_minor-expected_minor) stored,
  status text not null default 'needs_review' check(status in ('matched','needs_review','resolved')),
  evidence_reference text,
  reconciled_at timestamptz,
  created_at timestamptz not null default now(),
  unique(provider,provider_environment,statement_reference)
);

create table if not exists public.commerce_financial_audit_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.commerce_workspaces(id) on delete restrict,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Enable RLS on every exposed public table and grant only the read paths needed by merchants.
do $rls$
declare t text;
begin
  foreach t in array array[
    'commerce_subscription_plans','commerce_plan_entitlements','commerce_platform_settings','commerce_subscriptions',
    'commerce_subscription_trials','commerce_billing_invoices','commerce_billing_invoice_items',
    'commerce_subscription_payment_attempts','commerce_billing_notifications',
    'commerce_marketplace_attributions','commerce_marketplace_commissions',
    'commerce_commission_adjustments','commerce_merchant_settlements',
    'commerce_platform_accounts','commerce_platform_journal_entries','commerce_platform_journal_lines',
    'commerce_platform_revenue_schedules','commerce_platform_usage_events',
    'commerce_platform_expenses','commerce_service_revenue','commerce_provider_reconciliations',
    'commerce_financial_audit_events'
  ] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from public,anon,authenticated',t);
    execute format('grant all on table public.%I to service_role',t);
  end loop;
end
$rls$;

revoke all on table public.commerce_platform_settings,public.commerce_platform_accounts,
  public.commerce_platform_journal_entries,public.commerce_platform_journal_lines,
  public.commerce_platform_revenue_schedules,public.commerce_platform_expenses,
  public.commerce_service_revenue,public.commerce_provider_reconciliations,
  public.commerce_financial_audit_events
from public,anon,authenticated,service_role;

grant select on public.commerce_subscription_plans,public.commerce_plan_entitlements,
  public.commerce_subscriptions,public.commerce_subscription_trials,
  public.commerce_billing_invoices,public.commerce_billing_invoice_items,
  public.commerce_subscription_payment_attempts,public.commerce_billing_notifications,
  public.commerce_marketplace_attributions,public.commerce_marketplace_commissions,
  public.commerce_commission_adjustments,public.commerce_merchant_settlements,
  public.commerce_platform_usage_events,public.commerce_financial_audit_events
to authenticated;

create policy commerce_subscription_plans_authenticated_read
on public.commerce_subscription_plans for select to authenticated using(is_active);
create policy commerce_plan_entitlements_authenticated_read
on public.commerce_plan_entitlements for select to authenticated
using(exists(select 1 from public.commerce_subscription_plans p where p.plan_code=commerce_plan_entitlements.plan_code and p.is_active));

create policy commerce_subscriptions_workspace_read
on public.commerce_subscriptions for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_subscriptions.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_subscription_trials_workspace_read
on public.commerce_subscription_trials for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_subscription_trials.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_billing_invoices_workspace_read
on public.commerce_billing_invoices for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_billing_invoices.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_billing_invoice_items_workspace_read
on public.commerce_billing_invoice_items for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_billing_invoice_items.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_subscription_payment_attempts_workspace_read
on public.commerce_subscription_payment_attempts for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_subscription_payment_attempts.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_billing_notifications_workspace_read
on public.commerce_billing_notifications for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_billing_notifications.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_marketplace_attributions_workspace_read
on public.commerce_marketplace_attributions for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_marketplace_attributions.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_marketplace_commissions_workspace_read
on public.commerce_marketplace_commissions for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_marketplace_commissions.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_commission_adjustments_workspace_read
on public.commerce_commission_adjustments for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_commission_adjustments.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_merchant_settlements_workspace_read
on public.commerce_merchant_settlements for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_merchant_settlements.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_platform_usage_events_workspace_read
on public.commerce_platform_usage_events for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_platform_usage_events.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_financial_audit_events_workspace_read
on public.commerce_financial_audit_events for select to authenticated
using(workspace_id is not null and exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_financial_audit_events.workspace_id and wm.user_id=(select auth.uid())));

-- Company-wide ledgers remain private: they are available only through approved server routes.
-- RLS is enabled, but no anon/authenticated table grants or policies are created.

create or replace function commerce_private.prevent_platform_journal_mutation()
returns trigger language plpgsql security definer set search_path=''
as $function$
begin
  raise exception 'Platform journal records are immutable; post a reversal or adjustment entry instead'
    using errcode='55000';
end;
$function$;
revoke all on function commerce_private.prevent_platform_journal_mutation() from public,anon,authenticated,service_role;
drop trigger if exists commerce_platform_journal_entries_immutable on public.commerce_platform_journal_entries;
create trigger commerce_platform_journal_entries_immutable
before update or delete on public.commerce_platform_journal_entries
for each row execute function commerce_private.prevent_platform_journal_mutation();
drop trigger if exists commerce_platform_journal_lines_immutable on public.commerce_platform_journal_lines;
create trigger commerce_platform_journal_lines_immutable
before update or delete on public.commerce_platform_journal_lines
for each row execute function commerce_private.prevent_platform_journal_mutation();

create or replace function commerce_private.post_platform_journal_entry_internal(
  p_idempotency_key text,
  p_source_type text,
  p_source_id uuid,
  p_description text,
  p_currency text,
  p_lines jsonb,
  p_actor_user_id uuid default null
)
returns uuid
language plpgsql security definer set search_path=''
as $function$
declare
  v_entry_id uuid;
  v_debits numeric;
  v_credits numeric;
  v_line_count integer;
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 200
    or p_source_type is null or char_length(p_source_type) not between 2 and 80
    or p_description is null or char_length(btrim(p_description)) not between 2 and 240
    or p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$'
    or p_lines is null or jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<2 then
    raise exception 'Invalid platform journal envelope' using errcode='22023';
  end if;
  select count(*),
    coalesce(sum((x.value->>'debit_minor')::numeric),0),
    coalesce(sum((x.value->>'credit_minor')::numeric),0)
  into v_line_count,v_debits,v_credits
  from jsonb_array_elements(p_lines) x;
  if v_line_count<2 or v_debits<=0 or v_debits<>v_credits then
    raise exception 'Platform journal entry must balance and contain at least two lines' using errcode='23514';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) x
    where coalesce(x.value->>'account_code','') !~ '^[0-9]{4}$'
      or coalesce((x.value->>'debit_minor')::numeric,0)<0
      or coalesce((x.value->>'credit_minor')::numeric,0)<0
      or (coalesce((x.value->>'debit_minor')::numeric,0)>0 and coalesce((x.value->>'credit_minor')::numeric,0)>0)
      or (coalesce((x.value->>'debit_minor')::numeric,0)=0 and coalesce((x.value->>'credit_minor')::numeric,0)=0)
      or not exists(select 1 from public.commerce_platform_accounts a where a.account_code=x.value->>'account_code' and a.is_active)
  ) then
    raise exception 'Platform journal contains an invalid account or line amount' using errcode='23514';
  end if;
  insert into public.commerce_platform_journal_entries(idempotency_key,source_type,source_id,description,currency,created_by)
  values(p_idempotency_key,p_source_type,p_source_id,btrim(p_description),upper(btrim(p_currency)),p_actor_user_id)
  on conflict(idempotency_key) do nothing
  returning id into v_entry_id;
  if v_entry_id is null then
    select e.id into v_entry_id from public.commerce_platform_journal_entries e
    where e.idempotency_key=p_idempotency_key and e.source_type=p_source_type
      and e.source_id is not distinct from p_source_id and e.description=btrim(p_description)
      and e.currency=upper(btrim(p_currency))
      and (
        select coalesce(jsonb_agg(jsonb_build_object('account_code',l.account_code,'debit_minor',l.debit_minor,'credit_minor',l.credit_minor,'description',l.description)
          order by l.account_code,l.debit_minor,l.credit_minor,coalesce(l.description,'')),'[]'::jsonb)
        from public.commerce_platform_journal_lines l where l.journal_entry_id=e.id
      ) = (
        select coalesce(jsonb_agg(jsonb_build_object('account_code',x.value->>'account_code',
          'debit_minor',coalesce((x.value->>'debit_minor')::bigint,0),
          'credit_minor',coalesce((x.value->>'credit_minor')::bigint,0),
          'description',nullif(x.value->>'description',''))
          order by x.value->>'account_code',(x.value->>'debit_minor')::bigint,(x.value->>'credit_minor')::bigint,coalesce(x.value->>'description','')),'[]'::jsonb)
        from jsonb_array_elements(p_lines) x
      );
    if v_entry_id is null then
      raise exception 'Platform journal idempotency key was reused with a different posting' using errcode='23505';
    end if;
    return v_entry_id;
  end if;
  insert into public.commerce_platform_journal_lines(journal_entry_id,account_code,description,debit_minor,credit_minor)
  select v_entry_id,x.value->>'account_code',nullif(x.value->>'description',''),
    coalesce((x.value->>'debit_minor')::bigint,0),coalesce((x.value->>'credit_minor')::bigint,0)
  from jsonb_array_elements(p_lines) x;
  return v_entry_id;
end;
$function$;
revoke all on function commerce_private.post_platform_journal_entry_internal(text,text,uuid,text,text,jsonb,uuid)
from public,anon,authenticated,service_role;

create or replace function commerce_private.is_platform_service_role()
returns boolean
language sql stable security definer set search_path=''
as $function$
  select coalesce((current_setting('request.jwt.claims',true)::jsonb->>'role')='service_role',false)
    or current_user='postgres';
$function$;
revoke all on function commerce_private.is_platform_service_role() from public,anon,authenticated;

create or replace function commerce_private.create_free_subscription_for_workspace()
returns trigger
language plpgsql security definer set search_path=''
as $function$
begin
  insert into public.commerce_subscriptions(workspace_id,plan_code,status,currency)
  values(new.id,'free','free',new.default_currency)
  on conflict(workspace_id) do nothing;
  return new;
end;
$function$;
revoke all on function commerce_private.create_free_subscription_for_workspace() from public,anon,authenticated,service_role;

insert into public.commerce_subscriptions(workspace_id,plan_code,status,currency)
select w.id,'free','free',w.default_currency
from public.commerce_workspaces w
where not exists(select 1 from public.commerce_subscriptions s where s.workspace_id=w.id)
on conflict(workspace_id) do nothing;

drop trigger if exists commerce_create_free_subscription on public.commerce_workspaces;
create trigger commerce_create_free_subscription
after insert on public.commerce_workspaces
for each row execute function commerce_private.create_free_subscription_for_workspace();

create or replace function commerce_private.enforce_commerce_product_plan_limit()
returns trigger
language plpgsql security definer set search_path=''
as $function$
declare
  v_limit integer;
  v_plan text;
  v_status text;
  v_allowed boolean;
  v_count bigint;
begin
  if tg_op='UPDATE' and new.workspace_id=old.workspace_id then return new; end if;
  perform 1 from public.commerce_workspaces where id=new.workspace_id for update;
  select s.plan_code,s.status,p.product_limit,
    (s.status in ('free','active')
      or (s.status='trialing' and s.trial_ends_at is not null and s.trial_ends_at>now())
      or (s.status='past_due' and (s.grace_ends_at is null or s.grace_ends_at>=now())))
  into v_plan,v_status,v_limit,v_allowed
  from public.commerce_subscriptions s
  join public.commerce_subscription_plans p on p.plan_code=s.plan_code
  where s.workspace_id=new.workspace_id;
  if not found then
    v_limit:=null;
    v_allowed:=true;
  end if;
  if not v_allowed then
    raise exception 'The subscription is suspended. Reactivate billing to add products.' using errcode='42501';
  end if;
  if v_limit is not null then
    if tg_op='UPDATE' then
      select count(*) into v_count from public.commerce_products p
      where p.workspace_id=new.workspace_id and p.id<>old.id;
    else
      select count(*) into v_count from public.commerce_products p where p.workspace_id=new.workspace_id;
    end if;
    if v_count>=v_limit then
      raise exception 'Product limit reached for the current Commerce plan.' using errcode='23514';
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function commerce_private.enforce_commerce_product_plan_limit() from public,anon,authenticated,service_role;
drop trigger if exists commerce_product_plan_limit on public.commerce_products;
create trigger commerce_product_plan_limit
before insert or update of workspace_id on public.commerce_products
for each row execute function commerce_private.enforce_commerce_product_plan_limit();


create or replace function commerce_private.enforce_commerce_store_plan_limit()
returns trigger
language plpgsql security definer set search_path=''
as $function$
declare v_limit bigint; v_status text; v_grace_end timestamptz; v_count bigint;
begin
  perform 1 from public.commerce_workspaces where id=new.workspace_id for update;
  select e.limit_value,s.status,s.grace_ends_at into v_limit,v_status,v_grace_end
  from public.commerce_subscriptions s
  left join public.commerce_plan_entitlements e on e.plan_code=s.plan_code and e.entitlement_key='stores'
  where s.workspace_id=new.workspace_id;
  if v_status is null then v_limit:=null;v_status:='free';end if;
  if v_status='suspended' or v_status='cancelled'
    or (v_status='trialing' and not exists(
      select 1 from public.commerce_subscriptions s
      where s.workspace_id=new.workspace_id and s.trial_ends_at is not null and s.trial_ends_at>now()
    ))
    or (v_status='past_due' and v_grace_end is not null and v_grace_end<now()) then
    raise exception 'The subscription is restricted. Reactivate billing to add stores.' using errcode='42501';
  end if;
  if v_limit is not null then
    if tg_op='UPDATE' then
      select count(*) into v_count from public.commerce_stores s where s.workspace_id=new.workspace_id and s.id<>old.id;
    else
      select count(*) into v_count from public.commerce_stores s where s.workspace_id=new.workspace_id;
    end if;
    if v_count>=v_limit then raise exception 'Store limit reached for the current Commerce plan.' using errcode='23514'; end if;
  end if;
  return new;
end;
$function$;
revoke all on function commerce_private.enforce_commerce_store_plan_limit() from public,anon,authenticated,service_role;
drop trigger if exists commerce_store_plan_limit on public.commerce_stores;
create trigger commerce_store_plan_limit
before insert or update of workspace_id on public.commerce_stores
for each row execute function commerce_private.enforce_commerce_store_plan_limit();


create or replace function commerce_private.has_commerce_plan_entitlement(
  p_workspace_id uuid,p_entitlement_key text
)
returns boolean language sql stable security definer set search_path=''
as $function$
  select exists(
    select 1
    from public.commerce_subscriptions s
    join public.commerce_plan_entitlements e on e.plan_code=s.plan_code
    where s.workspace_id=p_workspace_id and e.entitlement_key=p_entitlement_key and e.is_enabled
      and (s.status in ('free','active')
        or (s.status='trialing' and s.trial_ends_at>now())
        or (s.status='past_due' and (s.grace_ends_at is null or s.grace_ends_at>=now())))
  );
$function$;
revoke all on function commerce_private.has_commerce_plan_entitlement(uuid,text) from public,anon,authenticated,service_role;

create or replace function commerce_private.require_commerce_plan_entitlement(
  p_workspace_id uuid,p_entitlement_key text
)
returns void language plpgsql stable security definer set search_path=''
as $function$
begin
  if not commerce_private.has_commerce_plan_entitlement(p_workspace_id,p_entitlement_key) then
    raise exception 'This capability is not included in the active Commerce subscription' using errcode='42501';
  end if;
end;
$function$;
revoke all on function commerce_private.require_commerce_plan_entitlement(uuid,text) from public,anon,authenticated,service_role;

create or replace function public.check_commerce_plan_entitlement(
  p_workspace_id uuid,p_entitlement_key text
)
returns boolean language plpgsql stable security definer set search_path=''
as $function$
begin
  if auth.uid() is null or not exists(
    select 1 from public.commerce_workspace_members wm
    where wm.workspace_id=p_workspace_id and wm.user_id=auth.uid()
  ) then
    raise exception 'Not permitted to inspect this workspace subscription' using errcode='42501';
  end if;
  return commerce_private.has_commerce_plan_entitlement(p_workspace_id,p_entitlement_key);
end;
$function$;
revoke all on function public.check_commerce_plan_entitlement(uuid,text) from public,anon;
grant execute on function public.check_commerce_plan_entitlement(uuid,text) to authenticated;

create or replace function public.start_commerce_subscription_trial(
  p_workspace_id uuid,
  p_plan_code text
)
returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_subscription public.commerce_subscriptions%rowtype;
  v_trial public.commerce_subscription_trials%rowtype;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_plan_code not in ('starter','growth','pro') then
    raise exception 'Only Starter, Growth and Pro support self-service trials' using errcode='22023';
  end if;
  if not exists(select 1 from public.commerce_workspace_members wm
    where wm.workspace_id=p_workspace_id and wm.user_id=v_actor and wm.role in ('owner','admin')) then
    raise exception 'Only workspace owners and admins can manage billing' using errcode='42501';
  end if;
  select * into v_subscription from public.commerce_subscriptions
  where workspace_id=p_workspace_id for update;
  if not found then raise exception 'Subscription record not found' using errcode='P0002'; end if;
  if v_subscription.status in ('trialing','active','past_due') then
    raise exception 'An existing subscription must be resolved before starting a trial' using errcode='23514';
  end if;
  if exists(select 1 from public.commerce_subscription_trials t where t.workspace_id=p_workspace_id) then
    raise exception 'This workspace has already used its Commerce trial' using errcode='23505';
  end if;
  insert into public.commerce_subscription_trials(owner_user_id,workspace_id,plan_code,started_at,ends_at)
  values(v_actor,p_workspace_id,p_plan_code,now(),now()+interval '14 days')
  on conflict(owner_user_id) do nothing
  returning * into v_trial;
  if v_trial.id is null then
    raise exception 'This account has already used its Commerce trial' using errcode='23505';
  end if;
  update public.commerce_subscriptions set
    plan_code=p_plan_code,status='trialing',billing_interval='monthly',
    trial_started_at=v_trial.started_at,trial_ends_at=v_trial.ends_at,
    grace_started_at=null,grace_ends_at=null,cancel_at_period_end=false,
    cancelled_at=null,updated_at=now()
  where workspace_id=p_workspace_id;
  insert into public.commerce_billing_notifications(workspace_id,notification_key,notification_type,title,message)
  values(p_workspace_id,'trial-started:'||v_trial.id,'trial_started','Your free trial has started',
    'Your '||initcap(p_plan_code)||' trial ends on '||to_char(v_trial.ends_at at time zone 'UTC','DD Mon YYYY')||'. No automatic charge will be made when it ends.')
  on conflict(workspace_id,notification_key) do nothing;
  insert into public.commerce_financial_audit_events(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(p_workspace_id,v_actor,'subscription.trial_started','subscription',v_subscription.id,
    jsonb_build_object('plan_code',p_plan_code,'trial_started_at',v_trial.started_at,'trial_ends_at',v_trial.ends_at));
  return jsonb_build_object('status','trialing','plan_code',p_plan_code,'trial_started_at',v_trial.started_at,'trial_ends_at',v_trial.ends_at);
end;
$function$;
revoke all on function public.start_commerce_subscription_trial(uuid,text) from public,anon;
grant execute on function public.start_commerce_subscription_trial(uuid,text) to authenticated;

create or replace function public.cancel_commerce_subscription_trial(p_workspace_id uuid)
returns boolean
language plpgsql security definer set search_path=''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_subscription public.commerce_subscriptions%rowtype;
begin
  if v_actor is null or not exists(
    select 1 from public.commerce_workspace_members wm
    where wm.workspace_id=p_workspace_id and wm.user_id=v_actor and wm.role in ('owner','admin')
  ) then
    raise exception 'Only workspace owners and admins can cancel a trial' using errcode='42501';
  end if;

  select * into v_subscription
  from public.commerce_subscriptions
  where workspace_id=p_workspace_id and status='trialing'
  for update;
  if not found then
    raise exception 'There is no active trial to cancel' using errcode='23514';
  end if;

  update public.commerce_subscriptions set
    plan_code='free',status='free',billing_interval='monthly',
    current_period_start=null,current_period_end=null,
    trial_started_at=null,trial_ends_at=null,
    grace_started_at=null,grace_ends_at=null,
    cancel_at_period_end=false,cancelled_at=now(),updated_at=now()
  where id=v_subscription.id;

  update public.commerce_subscription_trials
  set cancelled_at=coalesce(cancelled_at,now())
  where workspace_id=p_workspace_id;

  insert into public.commerce_billing_notifications(
    workspace_id,notification_key,notification_type,title,message
  ) values(
    p_workspace_id,'trial-cancelled:'||v_subscription.id,'subscription_changed',
    'Trial cancelled','Your trial has been cancelled and your workspace is now on the Free plan. No payment has been taken.'
  ) on conflict(workspace_id,notification_key) do nothing;

  insert into public.commerce_financial_audit_events(
    workspace_id,actor_user_id,action,entity_type,entity_id,metadata
  ) values(
    p_workspace_id,v_actor,'subscription.trial_cancelled','subscription',v_subscription.id,
    jsonb_build_object('previous_plan_code',v_subscription.plan_code,'cancelled_at',now())
  );
  return true;
end;
$function$;
revoke all on function public.cancel_commerce_subscription_trial(uuid) from public,anon;
grant execute on function public.cancel_commerce_subscription_trial(uuid) to authenticated;

create or replace function public.create_commerce_subscription_checkout(
  p_workspace_id uuid,
  p_plan_code text,
  p_billing_interval text,
  p_provider text,
  p_provider_reference text,
  p_provider_environment text
)
returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_subscription public.commerce_subscriptions%rowtype;
  v_plan public.commerce_subscription_plans%rowtype;
  v_invoice public.commerce_billing_invoices%rowtype;
  v_attempt public.commerce_subscription_payment_attempts%rowtype;
  v_amount bigint;
  v_period_start date := current_date;
  v_period_end date;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not exists(select 1 from public.commerce_workspace_members wm
    where wm.workspace_id=p_workspace_id and wm.user_id=v_actor and wm.role in ('owner','admin')) then
    raise exception 'Only workspace owners and admins can manage billing' using errcode='42501';
  end if;
  if p_provider not in ('paystack','flutterwave')
    or p_provider_environment not in ('sandbox','production')
    or p_provider_reference !~ '^commerce_sub_[0-9a-f]{32}$'
    or p_billing_interval not in ('monthly','annual') then
    raise exception 'Invalid subscription checkout request' using errcode='22023';
  end if;
  select * into v_plan from public.commerce_subscription_plans
  where plan_code=p_plan_code and is_active;
  if not found or p_plan_code in ('free','enterprise') or v_plan.is_custom_priced then
    raise exception 'Choose a self-service paid plan; Enterprise requires a commercial agreement' using errcode='22023';
  end if;
  if v_plan.currency<>'NGN' then
    raise exception 'This billing checkout is not configured for the selected currency' using errcode='22023';
  end if;
  v_amount:=case when p_billing_interval='annual' then v_plan.annual_price_minor else v_plan.monthly_price_minor end;
  if v_amount is null or v_amount<=0 then raise exception 'Plan price is unavailable' using errcode='22023'; end if;
  v_period_end:=case when p_billing_interval='annual'
    then (v_period_start+interval '1 year')::date-1
    else (v_period_start+interval '1 month')::date-1 end;
  select * into v_subscription from public.commerce_subscriptions
  where workspace_id=p_workspace_id for update;
  if not found then raise exception 'Subscription record not found' using errcode='P0002'; end if;
  if v_subscription.status in ('suspended','cancelled') then
    raise exception 'Resolve the suspended or cancelled subscription before creating a new paid checkout' using errcode='23514';
  end if;
  if v_subscription.status='active' and v_subscription.current_period_end>=current_date then
    raise exception 'The current paid period is still active. New checkout is available after the current period ends.' using errcode='23514';
  end if;
  if exists(select 1 from public.commerce_subscription_payment_attempts pa
    where pa.workspace_id=p_workspace_id and pa.status='pending'
      and pa.created_at>now()-interval '30 minutes') then
    raise exception 'A subscription checkout is already pending; verify its payment before starting another' using errcode='23505';
  end if;
  insert into public.commerce_billing_invoices(
    workspace_id,subscription_id,plan_code,billing_interval,currency,subtotal_minor,tax_minor,total_minor,
    period_start,period_end,status,created_by
  ) values(
    p_workspace_id,v_subscription.id,p_plan_code,p_billing_interval,v_plan.currency,
    v_amount,0,v_amount,v_period_start,v_period_end,'open',v_actor
  ) returning * into v_invoice;

  insert into public.commerce_billing_invoice_items(workspace_id,invoice_id,description,quantity,unit_price_minor,line_total_minor)
  values(p_workspace_id,v_invoice.id,initcap(p_plan_code)||' plan ('||p_billing_interval||')',1,v_amount,v_amount);

  insert into public.commerce_subscription_payment_attempts(
    workspace_id,subscription_id,invoice_id,provider,provider_reference,provider_environment,amount_minor,currency
  ) values(
    p_workspace_id,v_subscription.id,v_invoice.id,p_provider,p_provider_reference,p_provider_environment,v_amount,v_plan.currency
  ) returning * into v_attempt;

  insert into public.commerce_financial_audit_events(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(p_workspace_id,v_actor,'subscription.checkout_created','billing_invoice',v_invoice.id,
    jsonb_build_object('plan_code',p_plan_code,'billing_interval',p_billing_interval,'provider',p_provider,
      'provider_environment',p_provider_environment,'amount_minor',v_amount));
  return jsonb_build_object(
    'invoice_id',v_invoice.id,'invoice_number',v_invoice.invoice_number,
    'payment_attempt_id',v_attempt.id,'provider_reference',v_attempt.provider_reference,
    'amount_minor',v_attempt.amount_minor,'currency',v_attempt.currency
  );
end;
$function$;
revoke all on function public.create_commerce_subscription_checkout(uuid,text,text,text,text,text) from public,anon;
grant execute on function public.create_commerce_subscription_checkout(uuid,text,text,text,text,text) to authenticated;


create or replace function public.cancel_commerce_subscription_renewal(p_workspace_id uuid)
returns boolean language plpgsql security definer set search_path=''
as $function$
declare v_actor uuid := auth.uid();
begin
  if v_actor is null or not exists(
    select 1 from public.commerce_workspace_members wm
    where wm.workspace_id=p_workspace_id and wm.user_id=v_actor and wm.role in ('owner','admin')
  ) then
    raise exception 'Only workspace owners and admins can change subscription renewal' using errcode='42501';
  end if;
  update public.commerce_subscriptions set
    cancel_at_period_end=true,updated_at=now()
  where workspace_id=p_workspace_id and status='active' and current_period_end is not null;
  if not found then raise exception 'There is no active paid subscription renewal to cancel' using errcode='23514'; end if;
  insert into public.commerce_financial_audit_events(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  select p_workspace_id,v_actor,'subscription.renewal_cancelled','subscription',s.id,
    jsonb_build_object('period_end',s.current_period_end)
  from public.commerce_subscriptions s where s.workspace_id=p_workspace_id;
  return true;
end;
$function$;
revoke all on function public.cancel_commerce_subscription_renewal(uuid) from public,anon;
grant execute on function public.cancel_commerce_subscription_renewal(uuid) to authenticated;

create or replace function public.process_commerce_subscription_payment_v1(
  p_provider text,
  p_event_id text,
  p_reference text,
  p_payment_status text,
  p_amount_minor bigint,
  p_currency text,
  p_payload_sha256 text,
  p_transaction_id text default null
)
returns boolean
language plpgsql security definer set search_path=''
as $function$
declare
  v_event_id uuid;
  v_event_hash text;
  v_attempt public.commerce_subscription_payment_attempts%rowtype;
  v_invoice public.commerce_billing_invoices%rowtype;
  v_subscription public.commerce_subscriptions%rowtype;
  v_settings public.commerce_platform_settings%rowtype;
  v_schedule_id uuid;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the verified Commerce payment worker may process subscription payments' using errcode='42501';
  end if;
  if p_provider not in ('paystack','flutterwave')
    or p_event_id is null or char_length(p_event_id) not between 1 and 180
    or p_reference is null or char_length(p_reference) not between 1 and 180
    or p_payment_status not in ('succeeded','failed')
    or p_amount_minor is null or p_amount_minor<0
    or p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$'
    or p_payload_sha256 is null or p_payload_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid verified subscription payment envelope' using errcode='22023';
  end if;

  insert into public.commerce_payment_webhook_events(provider,event_id,payload_sha256)
  values(p_provider,p_event_id,p_payload_sha256)
  on conflict(provider,event_id) do nothing;
  select id,payload_sha256,processed_at into v_event_id,v_event_hash
  from public.commerce_payment_webhook_events
  where provider=p_provider and event_id=p_event_id
  for update;
  if v_event_id is null or v_event_hash<>p_payload_sha256 then
    raise exception 'Subscription webhook event could not be verified idempotently' using errcode='23514';
  end if;
  if exists(select 1 from public.commerce_payment_webhook_events where id=v_event_id and processed_at is not null) then
    return true;
  end if;

  select * into v_attempt from public.commerce_subscription_payment_attempts
  where provider=p_provider and provider_reference=p_reference
    and status in ('pending','failed')
  for update;
  if not found then
    update public.commerce_payment_webhook_events
    set processed_at=now(),processing_result='unmatched_subscription_payment'
    where id=v_event_id;
    return false;
  end if;
  select * into v_invoice from public.commerce_billing_invoices
  where id=v_attempt.invoice_id and workspace_id=v_attempt.workspace_id
  for update;
  select * into v_subscription from public.commerce_subscriptions
  where id=v_attempt.subscription_id and workspace_id=v_attempt.workspace_id
  for update;
  if not found or v_invoice.status in ('paid','void')
    or v_attempt.amount_minor<>p_amount_minor
    or upper(v_attempt.currency::text)<>upper(btrim(p_currency))
    or v_invoice.total_minor<>p_amount_minor
    or upper(v_invoice.currency::text)<>upper(btrim(p_currency)) then
    update public.commerce_payment_webhook_events
    set processed_at=now(),processing_result='amount_currency_or_invoice_mismatch'
    where id=v_event_id;
    return false;
  end if;

  if p_payment_status='failed' then
    update public.commerce_subscription_payment_attempts set
      status='failed',provider_transaction_id=coalesce(p_transaction_id,provider_transaction_id),
      reconciliation_status='resolved',next_reconciliation_at=null,
      updated_at=now(),last_reconciled_at=now()
    where id=v_attempt.id;
    update public.commerce_billing_invoices set status='past_due' where id=v_invoice.id;
    select * into v_settings from public.commerce_platform_settings where singleton;
    update public.commerce_subscriptions set
      status='past_due',grace_started_at=coalesce(grace_started_at,now()),
      grace_ends_at=case when v_settings.grace_period_policy_approved
        then coalesce(grace_ends_at,now()+make_interval(days=>v_settings.grace_period_days))
        else null end,
      updated_at=now()
    where id=v_subscription.id;
    insert into public.commerce_billing_notifications(workspace_id,notification_key,notification_type,title,message)
    values(v_attempt.workspace_id,'payment-failed:'||v_attempt.id,'payment_failed',
      'Subscription payment needs attention','Your subscription renewal could not be verified. Retry payment or update your payment method. Existing records remain available.')
    on conflict(workspace_id,notification_key) do nothing;
    insert into public.commerce_financial_audit_events(workspace_id,action,entity_type,entity_id,metadata)
    values(v_attempt.workspace_id,'subscription.payment_failed','subscription_payment_attempt',v_attempt.id,
      jsonb_build_object('provider',p_provider,'amount_minor',p_amount_minor,'currency',upper(btrim(p_currency))));
    update public.commerce_payment_webhook_events set processed_at=now(),processing_result='subscription_payment_failed'
    where id=v_event_id;
    return true;
  end if;

  update public.commerce_subscription_payment_attempts set
    status='succeeded',provider_transaction_id=coalesce(p_transaction_id,provider_transaction_id),
    verified_at=now(),reconciliation_status='resolved',next_reconciliation_at=null,
    last_reconciled_at=now(),last_reconciliation_error=null,updated_at=now()
  where id=v_attempt.id;
  update public.commerce_billing_invoices set status='paid',paid_at=now() where id=v_invoice.id;
  update public.commerce_subscriptions set
    plan_code=v_invoice.plan_code,status='active',billing_interval=v_invoice.billing_interval,
    currency=v_invoice.currency,current_period_start=v_invoice.period_start,
    current_period_end=v_invoice.period_end,trial_started_at=null,trial_ends_at=null,
    grace_started_at=null,grace_ends_at=null,cancel_at_period_end=false,cancelled_at=null,updated_at=now()
  where id=v_subscription.id;

  perform commerce_private.post_platform_journal_entry_internal(
    'subscription-payment:'||v_attempt.id::text,'subscription_payment',v_attempt.id,
    'Verified subscription payment '||v_invoice.invoice_number,v_attempt.currency,
    jsonb_build_array(
      jsonb_build_object('account_code','1000','debit_minor',v_attempt.amount_minor,'credit_minor',0,'description','Provider clearing for verified subscription payment'),
      jsonb_build_object('account_code','2000','debit_minor',0,'credit_minor',v_attempt.amount_minor,'description','Deferred subscription revenue')
    ),null
  );
  insert into public.commerce_platform_revenue_schedules(
    invoice_id,workspace_id,amount_minor,currency,service_period_start,service_period_end
  ) values(v_invoice.id,v_attempt.workspace_id,v_invoice.total_minor,v_invoice.currency,v_invoice.period_start,v_invoice.period_end)
  on conflict(invoice_id) do nothing;

  insert into public.commerce_billing_notifications(workspace_id,notification_key,notification_type,title,message)
  values(v_attempt.workspace_id,'subscription-paid:'||v_invoice.id,'subscription_changed',
    'Subscription activated','Your '||initcap(v_invoice.plan_code)||' subscription is active through '||to_char(v_invoice.period_end,'DD Mon YYYY')||'.')
  on conflict(workspace_id,notification_key) do nothing;
  insert into public.commerce_financial_audit_events(workspace_id,action,entity_type,entity_id,metadata)
  values(v_attempt.workspace_id,'subscription.payment_verified','subscription_payment_attempt',v_attempt.id,
    jsonb_build_object('provider',p_provider,'invoice_id',v_invoice.id,'amount_minor',p_amount_minor,'currency',upper(btrim(p_currency))));
  update public.commerce_payment_webhook_events set processed_at=now(),processing_result='subscription_payment_succeeded'
  where id=v_event_id;
  return true;
end;
$function$;
revoke all on function public.process_commerce_subscription_payment_v1(text,text,text,text,bigint,text,text,text)
from public,anon,authenticated;
grant execute on function public.process_commerce_subscription_payment_v1(text,text,text,text,bigint,text,text,text) to service_role;

create or replace function public.claim_commerce_subscription_reconciliation_jobs(p_batch_size integer default 5)
returns table(
  payment_attempt_id uuid,provider text,provider_reference text,amount_minor bigint,
  currency char(3),reconciliation_attempts integer,provider_environment text
)
language plpgsql security definer set search_path=''
as $function$
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the Commerce payment worker may claim subscription reconciliation jobs' using errcode='42501';
  end if;
  return query
  with due as (
    select pa.id from public.commerce_subscription_payment_attempts pa
    where pa.status in ('pending','failed') and pa.reconciliation_status='pending'
      and pa.next_reconciliation_at<=now()
    order by pa.next_reconciliation_at,pa.created_at
    for update skip locked limit greatest(1,least(coalesce(p_batch_size,5),20))
  ), claimed as (
    update public.commerce_subscription_payment_attempts pa set
      reconciliation_attempts=pa.reconciliation_attempts+1,
      last_reconciled_at=now(),
      next_reconciliation_at=case when pa.reconciliation_attempts+1>=12 then null
        else now()+make_interval(secs=>least(3600,(120*power(2,least(pa.reconciliation_attempts,5)))::integer)) end,
      reconciliation_status=case when pa.reconciliation_attempts+1>=12 then 'manual_review' else 'pending' end,
      updated_at=now()
    from due where pa.id=due.id
    returning pa.id,pa.provider,pa.provider_reference,pa.amount_minor,pa.currency,pa.reconciliation_attempts,pa.provider_environment
  )
  select c.id,c.provider,c.provider_reference,c.amount_minor,c.currency,c.reconciliation_attempts,c.provider_environment
  from claimed c;
end;
$function$;
revoke all on function public.claim_commerce_subscription_reconciliation_jobs(integer) from public,anon,authenticated;
grant execute on function public.claim_commerce_subscription_reconciliation_jobs(integer) to service_role;

create or replace function public.record_commerce_subscription_reconciliation_error(p_payment_attempt_id uuid,p_error text)
returns boolean language plpgsql security definer set search_path=''
as $function$
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the Commerce payment worker may update subscription reconciliation' using errcode='42501';
  end if;
  update public.commerce_subscription_payment_attempts
  set last_reconciliation_error=left(coalesce(p_error,'Reconciliation failed'),500),updated_at=now()
  where id=p_payment_attempt_id and reconciliation_status in ('pending','manual_review');
  return found;
end;
$function$;
revoke all on function public.record_commerce_subscription_reconciliation_error(uuid,text) from public,anon,authenticated;
grant execute on function public.record_commerce_subscription_reconciliation_error(uuid,text) to service_role;

create or replace function public.expire_commerce_subscription_lifecycle(p_as_of timestamptz default now())
returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
  v_expired_trials integer:=0;
  v_expired_grace integer:=0;
  v_renewals_due integer:=0;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the Commerce lifecycle worker may run subscription transitions' using errcode='42501';
  end if;

  insert into public.commerce_billing_notifications(workspace_id,notification_key,notification_type,title,message,scheduled_at)
  select s.workspace_id,'trial-reminder:'||s.id||':'||d.day_offset,'trial_reminder',
    'Your free trial is ending',
    'Your '||initcap(s.plan_code)||' trial ends in '||d.day_offset||' day(s). No automatic charge will be made; choose a paid plan to continue using paid features.',
    p_as_of
  from public.commerce_subscriptions s
  cross join (values(7),(3),(1)) as d(day_offset)
  where s.status='trialing' and s.trial_ends_at > p_as_of
    and s.trial_ends_at <= p_as_of + make_interval(days=>d.day_offset)
    and s.trial_ends_at > p_as_of + make_interval(days=>d.day_offset-1)
  on conflict(workspace_id,notification_key) do nothing;

  with expired as (
    update public.commerce_subscriptions s
    set plan_code='free',status='free',billing_interval='monthly',
      current_period_start=null,current_period_end=null,trial_started_at=null,trial_ends_at=null,
      grace_started_at=null,grace_ends_at=null,cancel_at_period_end=false,updated_at=p_as_of
    where s.status='trialing' and s.trial_ends_at<=p_as_of
    returning s.workspace_id,s.id
  )
  insert into public.commerce_billing_notifications(workspace_id,notification_key,notification_type,title,message,scheduled_at)
  select workspace_id,'trial-expired:'||id,'trial_expired','Your free trial has ended',
    'Your account has moved to the Free plan. Your stores, customers, orders and financial history have not been deleted.',
    p_as_of from expired
  on conflict(workspace_id,notification_key) do nothing;
  get diagnostics v_expired_trials = row_count;

  with expired as (
    update public.commerce_subscriptions s
    set status='suspended',updated_at=p_as_of
    from public.commerce_platform_settings settings
    where settings.singleton and settings.grace_period_policy_approved
      and s.status='past_due' and s.grace_ends_at is not null and s.grace_ends_at<=p_as_of
    returning s.workspace_id,s.id
  )
  insert into public.commerce_billing_notifications(workspace_id,notification_key,notification_type,title,message,scheduled_at)
  select workspace_id,'grace-expired:'||id,'grace_expired','Paid features are restricted',
    'The approved subscription grace period has ended. Your historical records remain available; complete payment to reactivate.',
    p_as_of from expired
  on conflict(workspace_id,notification_key) do nothing;
  get diagnostics v_expired_grace = row_count;

  insert into public.commerce_billing_notifications(workspace_id,notification_key,notification_type,title,message,scheduled_at)
  select s.workspace_id,'renewal-reminder:'||s.id||':'||d.day_offset,'renewal_reminder',
    'Subscription renewal approaching',
    'Your '||initcap(s.plan_code)||' subscription period ends in '||d.day_offset||' day(s). Review billing to renew; no payment will be taken without a new checkout.',
    p_as_of
  from public.commerce_subscriptions s
  cross join (values(7),(3),(1)) as d(day_offset)
  where s.status='active' and s.current_period_end is not null
    and s.current_period_end > p_as_of::date
    and s.current_period_end <= (p_as_of::date + d.day_offset)
    and s.current_period_end > (p_as_of::date + d.day_offset - 1)
  on conflict(workspace_id,notification_key) do nothing;

  update public.commerce_subscriptions s set
    plan_code=case when s.cancel_at_period_end then 'free' else s.plan_code end,
    status=case when s.cancel_at_period_end then 'free' else 'past_due' end,
    current_period_start=case when s.cancel_at_period_end then null else s.current_period_start end,
    current_period_end=case when s.cancel_at_period_end then null else s.current_period_end end,
    cancel_at_period_end=case when s.cancel_at_period_end then false else s.cancel_at_period_end end,
    cancelled_at=case when s.cancel_at_period_end then p_as_of else s.cancelled_at end,
    grace_started_at=coalesce(s.grace_started_at,p_as_of),
    grace_ends_at=case when settings.grace_period_policy_approved
      then coalesce(s.grace_ends_at,p_as_of+make_interval(days=>settings.grace_period_days))
      else null end,
    updated_at=p_as_of
  from public.commerce_platform_settings settings
  where settings.singleton and s.status='active' and s.current_period_end<p_as_of::date;
  get diagnostics v_renewals_due = row_count;

  return jsonb_build_object('trials_downgraded_to_free',v_expired_trials,
    'subscriptions_suspended_after_approved_grace',v_expired_grace,
    'renewals_past_due',v_renewals_due);
end;
$function$;
revoke all on function public.expire_commerce_subscription_lifecycle(timestamptz) from public,anon,authenticated;
grant execute on function public.expire_commerce_subscription_lifecycle(timestamptz) to service_role;

create or replace function public.recognize_due_commerce_subscription_revenue(p_as_of date default current_date)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare
  v_schedule record;
  v_elapsed integer;
  v_duration integer;
  v_target bigint;
  v_delta bigint;
  v_count integer:=0;
  v_total bigint:=0;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the Commerce finance worker may recognize subscription revenue' using errcode='42501';
  end if;
  for v_schedule in
    select * from public.commerce_platform_revenue_schedules
    where completed_at is null and service_period_start<=p_as_of and recognized_minor<amount_minor
    order by service_period_start,id
    for update
  loop
    v_duration:=greatest(1,v_schedule.service_period_end-v_schedule.service_period_start+1);
    v_elapsed:=greatest(0,least(v_duration,p_as_of-v_schedule.service_period_start+1));
    v_target:=case when v_elapsed>=v_duration then v_schedule.amount_minor
      else floor(v_schedule.amount_minor::numeric*v_elapsed/v_duration)::bigint end;
    v_delta:=v_target-v_schedule.recognized_minor;
    if v_delta>0 then
      perform commerce_private.post_platform_journal_entry_internal(
        'subscription-recognition:'||v_schedule.id::text||':'||to_char(p_as_of,'YYYYMMDD'),
        'subscription_revenue_recognition',v_schedule.id,
        'Subscription revenue earned through '||to_char(p_as_of,'DD Mon YYYY'),
        v_schedule.currency,
        jsonb_build_array(
          jsonb_build_object('account_code','2000','debit_minor',v_delta,'credit_minor',0,'description','Release earned portion of deferred subscription revenue'),
          jsonb_build_object('account_code','4000','debit_minor',0,'credit_minor',v_delta,'description','Subscription revenue recognized over service period')
        ),null
      );
      update public.commerce_platform_revenue_schedules
      set recognized_minor=v_target,completed_at=case when v_target=amount_minor then now() else null end
      where id=v_schedule.id;
      v_count:=v_count+1;v_total:=v_total+v_delta;
    end if;
  end loop;
  return jsonb_build_object('schedules_updated',v_count,'revenue_recognized_minor',v_total,'as_of',p_as_of);
end;
$function$;
revoke all on function public.recognize_due_commerce_subscription_revenue(date) from public,anon,authenticated;
grant execute on function public.recognize_due_commerce_subscription_revenue(date) to service_role;

create or replace function public.record_commerce_marketplace_attribution(
  p_order_id uuid,
  p_store_id uuid,
  p_source_reference text,
  p_customer_session_reference text,
  p_token_nonce text,
  p_attributed_at timestamptz
)
returns uuid
language plpgsql security definer set search_path=''
as $function$
declare
  v_workspace_id uuid;
  v_attribution_id uuid;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Marketplace attribution must be recorded by a trusted Commerce server' using errcode='42501';
  end if;
  if p_order_id is null or p_store_id is null
    or p_source_reference is null or char_length(p_source_reference) not between 8 and 180
    or p_token_nonce is null or char_length(p_token_nonce) not between 16 and 180
    or p_attributed_at is null or p_attributed_at>now()+interval '2 minutes'
    or p_attributed_at<now()-interval '7 days' then
    raise exception 'Marketplace attribution token is invalid or expired' using errcode='22023';
  end if;
  select o.workspace_id into v_workspace_id
  from public.commerce_orders o
  join public.commerce_stores s on s.id=p_store_id and s.workspace_id=o.workspace_id
  where o.id=p_order_id
  for update of o;
  if v_workspace_id is null then raise exception 'Order and attributed store do not match' using errcode='23503'; end if;
  insert into public.commerce_marketplace_attributions(
    workspace_id,store_id,order_id,acquisition_channel,source_reference,
    customer_session_reference,attribution_token_nonce,attributed_at,policy_version
  ) values(
    v_workspace_id,p_store_id,p_order_id,'commerce_marketplace',p_source_reference,
    nullif(p_customer_session_reference,''),p_token_nonce,p_attributed_at,1
  ) on conflict(order_id) do nothing
  returning id into v_attribution_id;
  if v_attribution_id is null then
    select id into v_attribution_id from public.commerce_marketplace_attributions where order_id=p_order_id;
  end if;
  return v_attribution_id;
end;
$function$;
revoke all on function public.record_commerce_marketplace_attribution(uuid,uuid,text,text,text,timestamptz)
from public,anon,authenticated;
grant execute on function public.record_commerce_marketplace_attribution(uuid,uuid,text,text,text,timestamptz) to service_role;

create or replace function commerce_private.assess_marketplace_commission_for_order()
returns trigger
language plpgsql security definer set search_path=''
as $function$
declare
  v_order public.commerce_orders%rowtype;
  v_attribution public.commerce_marketplace_attributions%rowtype;
  v_settings public.commerce_platform_settings%rowtype;
  v_commission_id uuid;
  v_commission bigint;
begin
  if new.payment_status<>'paid' or (tg_op='UPDATE' and old.payment_status='paid') then return new; end if;
  if not exists(select 1 from public.commerce_payment_attempts pa
    where pa.workspace_id=new.workspace_id and pa.order_id=new.id and pa.status='succeeded') then
    return new;
  end if;
  select * into v_attribution from public.commerce_marketplace_attributions
  where order_id=new.id and workspace_id=new.workspace_id;
  if not found then return new; end if;
  select * into v_settings from public.commerce_platform_settings where singleton;
  -- commerce_orders.subtotal_minor is the order's merchandise subtotal. The order model
  -- currently has no separate discount/tax columns; future discount support must write
  -- a post-discount merchandise subtotal before this trigger is enabled for that flow.
  if new.subtotal_minor<=0 then return new; end if;
  v_commission:=floor(new.subtotal_minor::numeric*v_settings.commission_rate_basis_points/10000)::bigint;
  if v_commission<=0 then return new; end if;
  insert into public.commerce_marketplace_commissions(
    workspace_id,order_id,attribution_id,currency,eligible_merchandise_minor,
    rate_basis_points,commission_minor,policy_version,status
  ) values(
    new.workspace_id,new.id,v_attribution.id,new.currency,new.subtotal_minor,
    v_settings.commission_rate_basis_points,v_commission,v_settings.commission_policy_version,'earned'
  ) on conflict(order_id) do nothing
  returning id into v_commission_id;
  if v_commission_id is not null then
    perform commerce_private.post_platform_journal_entry_internal(
      'marketplace-commission:'||v_commission_id::text,'marketplace_commission',v_commission_id,
      'Marketplace commission for order '||new.order_number,new.currency,
      jsonb_build_array(
        jsonb_build_object('account_code','1100','debit_minor',v_commission,'credit_minor',0,'description','Marketplace commission receivable'),
        jsonb_build_object('account_code','4100','debit_minor',0,'credit_minor',v_commission,'description','Marketplace commission revenue')
      ),null
    );
  end if;
  return new;
end;
$function$;
revoke all on function commerce_private.assess_marketplace_commission_for_order() from public,anon,authenticated,service_role;
drop trigger if exists commerce_assess_marketplace_commission on public.commerce_orders;
create trigger commerce_assess_marketplace_commission
after insert or update of payment_status on public.commerce_orders
for each row execute function commerce_private.assess_marketplace_commission_for_order();

create or replace function public.record_commerce_marketplace_commission_refund(
  p_refund_id uuid,
  p_refunded_merchandise_minor bigint,
  p_reason text
)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare
  v_refund public.commerce_refund_requests%rowtype;
  v_commission public.commerce_marketplace_commissions%rowtype;
  v_already_refunded bigint;
  v_adjustment bigint;
  v_adjustment_id uuid;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the verified refund worker may adjust marketplace commission' using errcode='42501';
  end if;
  if p_refunded_merchandise_minor is null or p_refunded_merchandise_minor<=0
    or p_reason is null or char_length(btrim(p_reason)) not between 3 and 300 then
    raise exception 'A verified merchandise refund amount and reason are required' using errcode='22023';
  end if;
  select * into v_refund from public.commerce_refund_requests
  where id=p_refund_id and status='succeeded';
  if not found then raise exception 'Only provider-verified successful refunds may adjust commission' using errcode='23514'; end if;
  select * into v_commission from public.commerce_marketplace_commissions
  where order_id=v_refund.order_id and workspace_id=v_refund.workspace_id
  for update;
  if not found then return null; end if;
  if v_refund.currency<>v_commission.currency then raise exception 'Refund currency mismatch' using errcode='23514'; end if;
  if p_refunded_merchandise_minor>v_refund.amount_minor then
    raise exception 'Commissionable merchandise refund cannot exceed the provider-verified refund amount' using errcode='23514';
  end if;
  select coalesce(sum(refunded_merchandise_minor),0) into v_already_refunded
  from public.commerce_commission_adjustments where commission_id=v_commission.id;
  if p_refunded_merchandise_minor>v_commission.eligible_merchandise_minor-v_already_refunded then
    raise exception 'Refund exceeds the remaining commissionable merchandise amount' using errcode='23514';
  end if;
  v_adjustment:=case
    when p_refunded_merchandise_minor=v_commission.eligible_merchandise_minor-v_already_refunded
      then v_commission.commission_minor-coalesce((select sum(commission_adjustment_minor) from public.commerce_commission_adjustments where commission_id=v_commission.id),0)
    else floor(v_commission.commission_minor::numeric*p_refunded_merchandise_minor/v_commission.eligible_merchandise_minor)::bigint
  end;
  if v_adjustment<=0 then return null; end if;
  insert into public.commerce_commission_adjustments(
    workspace_id,commission_id,refund_id,refunded_merchandise_minor,commission_adjustment_minor,currency,reason
  ) values(
    v_commission.workspace_id,v_commission.id,p_refund_id,p_refunded_merchandise_minor,v_adjustment,
    v_commission.currency,btrim(p_reason)
  ) on conflict(refund_id) do nothing
  returning id into v_adjustment_id;
  if v_adjustment_id is null then
    select id into v_adjustment_id from public.commerce_commission_adjustments where refund_id=p_refund_id;
    return v_adjustment_id;
  end if;
  perform commerce_private.post_platform_journal_entry_internal(
    'marketplace-commission-refund:'||v_adjustment_id::text,'marketplace_commission_refund',v_adjustment_id,
    'Marketplace commission reversal for refund '||v_refund.id,v_commission.currency,
    jsonb_build_array(
      jsonb_build_object('account_code','4100','debit_minor',v_adjustment,'credit_minor',0,'description','Reverse earned marketplace commission'),
      jsonb_build_object('account_code','1100','debit_minor',0,'credit_minor',v_adjustment,'description','Reduce marketplace commission receivable')
    ),null
  );
  update public.commerce_marketplace_commissions set
    status=case when (
      select coalesce(sum(commission_adjustment_minor),0) from public.commerce_commission_adjustments where commission_id=v_commission.id
    )>=commission_minor then 'fully_reversed' else 'partially_adjusted' end,
    updated_at=now()
  where id=v_commission.id;
  return v_adjustment_id;
end;
$function$;
revoke all on function public.record_commerce_marketplace_commission_refund(uuid,bigint,text) from public,anon,authenticated;
grant execute on function public.record_commerce_marketplace_commission_refund(uuid,bigint,text) to service_role;

create or replace function public.create_commerce_merchant_settlement_statement(
  p_workspace_id uuid,p_period_start date,p_period_end date
)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_currency char(3);
  v_gmv bigint;
  v_commission bigint;
  v_refunds bigint;
  v_adjustments bigint;
  v_id uuid;
  v_revision integer:=1;
  v_existing public.commerce_merchant_settlements%rowtype;
begin
  if v_actor is null or not exists(select 1 from public.commerce_workspace_members wm
    where wm.workspace_id=p_workspace_id and wm.user_id=v_actor and wm.role in ('owner','admin','finance_manager','accountant')) then
    raise exception 'Not permitted to create merchant settlement statements' using errcode='42501';
  end if;
  if p_period_start is null or p_period_end is null or p_period_end<p_period_start or p_period_end-p_period_start>366 then
    raise exception 'Settlement statement period is invalid' using errcode='22023';
  end if;

  -- Serialize statement revisions for this workspace; previously issued statements are never overwritten.
  perform 1 from public.commerce_workspaces where id=p_workspace_id for update;
  if not found then raise exception 'Workspace not found' using errcode='23503'; end if;
  select default_currency into v_currency from public.commerce_workspaces where id=p_workspace_id;

  select coalesce(sum(c.eligible_merchandise_minor),0),coalesce(sum(c.commission_minor),0)
  into v_gmv,v_commission
  from public.commerce_marketplace_commissions c
  where c.workspace_id=p_workspace_id and c.currency=v_currency
      and c.created_at::date between p_period_start and p_period_end;
  select coalesce(sum(a.refunded_merchandise_minor),0),coalesce(sum(a.commission_adjustment_minor),0)
  into v_refunds,v_adjustments
  from public.commerce_commission_adjustments a
  join public.commerce_marketplace_commissions c on c.id=a.commission_id
  where c.workspace_id=p_workspace_id and c.currency=v_currency and a.currency=v_currency
      and a.created_at::date between p_period_start and p_period_end;

  select * into v_existing
  from public.commerce_merchant_settlements
  where workspace_id=p_workspace_id and period_start=p_period_start and period_end=p_period_end
  order by revision desc
  limit 1
  for update;

  if found then
    if v_existing.currency=v_currency
      and v_existing.eligible_marketplace_gmv_minor=v_gmv
      and v_existing.commission_minor=v_commission
      and v_existing.refunded_merchandise_minor=v_refunds
      and v_existing.commission_adjustments_minor=v_adjustments
      and v_existing.merchant_proceeds_minor=greatest(0,v_gmv-v_refunds-v_commission+v_adjustments) then
      return v_existing.id;
    end if;
    v_revision:=v_existing.revision+1;
  end if;

  insert into public.commerce_merchant_settlements(
    workspace_id,period_start,period_end,revision,currency,eligible_marketplace_gmv_minor,
    commission_minor,refunded_merchandise_minor,commission_adjustments_minor,merchant_proceeds_minor,status
  ) values(
    p_workspace_id,p_period_start,p_period_end,v_revision,v_currency,v_gmv,v_commission,v_refunds,v_adjustments,
    greatest(0,v_gmv-v_refunds-v_commission+v_adjustments),'statement_ready'
  ) returning id into v_id;

  insert into public.commerce_financial_audit_events(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(p_workspace_id,v_actor,'merchant_settlement.statement_created','merchant_settlement',v_id,
    jsonb_build_object('period_start',p_period_start,'period_end',p_period_end,'revision',v_revision,
      'eligible_marketplace_gmv_minor',v_gmv,'commission_minor',v_commission,
      'refunded_merchandise_minor',v_refunds,'commission_adjustments_minor',v_adjustments));
  return v_id;
end;
$function$;
revoke all on function public.create_commerce_merchant_settlement_statement(uuid,date,date) from public,anon;
grant execute on function public.create_commerce_merchant_settlement_statement(uuid,date,date) to authenticated;

create or replace function public.record_commerce_platform_usage(
  p_idempotency_key text,p_workspace_id uuid,p_user_id uuid,p_feature_key text,
  p_usage_units bigint,p_input_tokens bigint,p_output_tokens bigint,p_cost_minor bigint,p_currency text
)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare v_id uuid;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Usage metering must be written by a trusted Commerce server' using errcode='42501';
  end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 200
    or p_workspace_id is null or p_feature_key is null or char_length(p_feature_key) not between 2 and 80
    or p_usage_units is null or p_usage_units<=0
    or coalesce(p_input_tokens,0)<0 or coalesce(p_output_tokens,0)<0 or coalesce(p_cost_minor,0)<0
    or p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$' then
    raise exception 'Invalid usage event' using errcode='22023';
  end if;
  insert into public.commerce_platform_usage_events(
    idempotency_key,workspace_id,user_id,feature_key,usage_units,input_tokens,output_tokens,cost_minor,currency
  ) values(
    p_idempotency_key,p_workspace_id,p_user_id,p_feature_key,p_usage_units,
    coalesce(p_input_tokens,0),coalesce(p_output_tokens,0),coalesce(p_cost_minor,0),upper(btrim(p_currency))
  ) on conflict(idempotency_key) do nothing returning id into v_id;
  if v_id is null then select id into v_id from public.commerce_platform_usage_events where idempotency_key=p_idempotency_key; end if;
  if p_cost_minor>0 then
    perform commerce_private.post_platform_journal_entry_internal(
      'usage-cost:'||v_id::text,'usage_cost',v_id,'Metered platform usage cost',upper(btrim(p_currency)),
      jsonb_build_array(
        jsonb_build_object('account_code',case when p_feature_key like 'ai_%' then '5100' else '5300' end,'debit_minor',p_cost_minor,'credit_minor',0,'description','Cost attributed to metered usage'),
        jsonb_build_object('account_code','1000','debit_minor',0,'credit_minor',p_cost_minor,'description','Provider clearing or accrued usage cost')
      ),null
    );
  end if;
  return v_id;
end;
$function$;
revoke all on function public.record_commerce_platform_usage(text,uuid,uuid,text,bigint,bigint,bigint,bigint,text) from public,anon,authenticated;
grant execute on function public.record_commerce_platform_usage(text,uuid,uuid,text,bigint,bigint,bigint,bigint,text) to service_role;

create or replace function public.record_commerce_platform_service_revenue(
  p_idempotency_key text,p_workspace_id uuid,p_service_type text,p_description text,
  p_revenue_minor bigint,p_direct_cost_minor bigint,p_currency text
)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare v_id uuid; v_entry uuid;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Service revenue must be recorded by a trusted Commerce server' using errcode='42501';
  end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 200
    or p_service_type not in ('ai_usage','logistics','supplier','dropshipping','premium_feature','enterprise','integration','other')
    or p_description is null or char_length(btrim(p_description)) not between 2 and 240
    or coalesce(p_revenue_minor,0)<0 or coalesce(p_direct_cost_minor,0)<0
    or coalesce(p_revenue_minor,0)=0 and coalesce(p_direct_cost_minor,0)=0
    or p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$' then
    raise exception 'Invalid service revenue record' using errcode='22023';
  end if;
  insert into public.commerce_service_revenue(
    idempotency_key,workspace_id,service_type,description,revenue_minor,direct_cost_minor,currency,journal_entry_id
  ) values(p_idempotency_key,p_workspace_id,p_service_type,btrim(p_description),p_revenue_minor,p_direct_cost_minor,
    upper(btrim(p_currency)),null)
  on conflict(idempotency_key) do nothing returning id into v_id;
  if v_id is null then select id into v_id from public.commerce_service_revenue where idempotency_key=p_idempotency_key; return v_id; end if;
  v_entry:=commerce_private.post_platform_journal_entry_internal(
    'service-revenue:'||v_id::text,'service_revenue',v_id,btrim(p_description),upper(btrim(p_currency)),
    case when p_revenue_minor>0 and p_direct_cost_minor>0 then jsonb_build_array(
      jsonb_build_object('account_code','1000','debit_minor',p_revenue_minor,'credit_minor',0,'description','Provider clearing from service transaction'),
      jsonb_build_object('account_code','4200','debit_minor',0,'credit_minor',p_revenue_minor,'description','Additional service revenue'),
      jsonb_build_object('account_code','5200','debit_minor',p_direct_cost_minor,'credit_minor',0,'description','Direct logistics or supplier service cost'),
      jsonb_build_object('account_code','1000','debit_minor',0,'credit_minor',p_direct_cost_minor,'description','Provider clearing for direct service cost')
    ) when p_revenue_minor>0 then jsonb_build_array(
      jsonb_build_object('account_code','1000','debit_minor',p_revenue_minor,'credit_minor',0,'description','Provider clearing'),
      jsonb_build_object('account_code','4200','debit_minor',0,'credit_minor',p_revenue_minor,'description','Additional service revenue')
    ) else jsonb_build_array(
      jsonb_build_object('account_code','5200','debit_minor',p_direct_cost_minor,'credit_minor',0,'description','Direct service cost'),
      jsonb_build_object('account_code','1000','debit_minor',0,'credit_minor',p_direct_cost_minor,'description','Provider clearing or accrued cost')
    ) end,null
  );
  update public.commerce_service_revenue set journal_entry_id=v_entry where id=v_id;
  return v_id;
end;
$function$;
revoke all on function public.record_commerce_platform_service_revenue(text,uuid,text,text,bigint,bigint,text) from public,anon,authenticated;
grant execute on function public.record_commerce_platform_service_revenue(text,uuid,text,text,bigint,bigint,text) to service_role;

create or replace function public.record_commerce_platform_expense(
  p_idempotency_key text,p_expense_date date,p_category text,p_vendor text,
  p_description text,p_amount_minor bigint,p_currency text,p_external_reference text
)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare v_id uuid; v_entry uuid; v_account text;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Platform expenses must be recorded by an authorized platform service' using errcode='42501';
  end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 200
    or p_category not in ('provider_fees','ai_inference','logistics','infrastructure','marketing','engineering','customer_support','security_compliance','administration')
    or p_description is null or char_length(btrim(p_description)) not between 2 and 240
    or p_amount_minor is null or p_amount_minor<=0
    or p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$' then
    raise exception 'Invalid platform expense' using errcode='22023';
  end if;
  v_account:=case p_category
    when 'provider_fees' then '5000' when 'ai_inference' then '5100'
    when 'logistics' then '5200' when 'infrastructure' then '5300'
    when 'marketing' then '5400' when 'engineering' then '5500'
    when 'customer_support' then '5600' else '5700' end;
  insert into public.commerce_platform_expenses(
    expense_date,category,vendor,description,amount_minor,currency,journal_entry_id,idempotency_key,external_reference
  ) values(
    coalesce(p_expense_date,current_date),p_category,nullif(btrim(p_vendor),''),btrim(p_description),
    p_amount_minor,upper(btrim(p_currency)),null,p_idempotency_key,nullif(btrim(p_external_reference),'')
  ) on conflict(idempotency_key) do nothing returning id into v_id;
  if v_id is null then
    select id into v_id from public.commerce_platform_expenses where idempotency_key=p_idempotency_key;
    return v_id;
  end if;
  v_entry:=commerce_private.post_platform_journal_entry_internal(
    'platform-expense:'||v_id::text,'platform_expense',v_id,btrim(p_description),upper(btrim(p_currency)),
    jsonb_build_array(
      jsonb_build_object('account_code',v_account,'debit_minor',p_amount_minor,'credit_minor',0,'description',btrim(p_description)),
      jsonb_build_object('account_code','1000','debit_minor',0,'credit_minor',p_amount_minor,'description','Provider clearing or cash payment')
    ),null
  );
  update public.commerce_platform_expenses set journal_entry_id=v_entry where id=v_id;
  return v_id;
end;
$function$;
revoke all on function public.record_commerce_platform_expense(text,date,text,text,text,bigint,text,text) from public,anon,authenticated;
grant execute on function public.record_commerce_platform_expense(text,date,text,text,text,bigint,text,text) to service_role;

create or replace function public.record_commerce_provider_reconciliation(
  p_provider text,p_environment text,p_statement_reference text,p_currency text,
  p_expected_minor bigint,p_reported_minor bigint,p_provider_fees_minor bigint,p_evidence_reference text
)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare v_id uuid;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Provider reconciliation must be recorded by a trusted finance process' using errcode='42501';
  end if;
  if p_provider not in ('paystack','flutterwave') or p_environment not in ('sandbox','production')
    or p_statement_reference is null or char_length(p_statement_reference) not between 3 and 180
    or p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$'
    or p_expected_minor is null or p_reported_minor is null or coalesce(p_provider_fees_minor,0)<0 then
    raise exception 'Invalid provider reconciliation statement' using errcode='22023';
  end if;
  insert into public.commerce_provider_reconciliations(
    provider,provider_environment,statement_reference,currency,expected_minor,reported_minor,
    provider_fees_minor,status,evidence_reference
  ) values(p_provider,p_environment,p_statement_reference,upper(btrim(p_currency)),
    p_expected_minor,p_reported_minor,coalesce(p_provider_fees_minor,0),
    case when p_expected_minor=p_reported_minor then 'matched' else 'needs_review' end,
    nullif(btrim(p_evidence_reference),''))
  on conflict(provider,provider_environment,statement_reference) do update set
    expected_minor=excluded.expected_minor,reported_minor=excluded.reported_minor,
    provider_fees_minor=excluded.provider_fees_minor,status=excluded.status,
    evidence_reference=excluded.evidence_reference
  returning id into v_id;
  if coalesce(p_provider_fees_minor,0)>0 then
    perform commerce_private.post_platform_journal_entry_internal(
      'provider-fee:'||v_id::text,'provider_fee',v_id,'Provider fees for statement '||p_statement_reference,
      upper(btrim(p_currency)),
      jsonb_build_array(
        jsonb_build_object('account_code','5000','debit_minor',p_provider_fees_minor,'credit_minor',0,'description','Payment processing fees'),
        jsonb_build_object('account_code','1000','debit_minor',0,'credit_minor',p_provider_fees_minor,'description','Provider clearing')
      ),null
    );
  end if;
  return v_id;
end;
$function$;
revoke all on function public.record_commerce_provider_reconciliation(text,text,text,text,bigint,bigint,bigint,text) from public,anon,authenticated;
grant execute on function public.record_commerce_provider_reconciliation(text,text,text,text,bigint,bigint,bigint,text) to service_role;

create or replace function public.get_commerce_platform_financial_summary()
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare
  v_revenue jsonb;
  v_expenses jsonb;
  v_subscriptions jsonb;
  v_marketplace jsonb;
  v_cash bigint;
  v_revenue_total bigint;
  v_expense_total bigint;
  v_paid_count bigint;
  v_mrr numeric;
  v_gmv bigint;
  v_commission bigint;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Platform financial information is restricted to authorized platform finance services' using errcode='42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'account_code',a.account_code,'account_name',a.account_name,'account_type',a.account_type,
    'balance_minor',case when a.normal_balance='debit' then coalesce(t.debits,0)-coalesce(t.credits,0)
      else coalesce(t.credits,0)-coalesce(t.debits,0) end
  ) order by a.account_code),'[]'::jsonb)
  into v_revenue
  from public.commerce_platform_accounts a
  left join lateral (
    select sum(l.debit_minor)::bigint as debits,sum(l.credit_minor)::bigint as credits
    from public.commerce_platform_journal_lines l
    join public.commerce_platform_journal_entries e on e.id=l.journal_entry_id
    where l.account_code=a.account_code and e.currency='NGN'
  ) t on true
  where a.is_active;
  select coalesce(sum(l.credit_minor-l.debit_minor),0)::bigint into v_revenue_total
  from public.commerce_platform_journal_lines l
  join public.commerce_platform_journal_entries e on e.id=l.journal_entry_id
  join public.commerce_platform_accounts a on a.account_code=l.account_code
  where a.account_type='revenue' and e.currency='NGN';
  select coalesce(sum(l.debit_minor-l.credit_minor),0)::bigint into v_expense_total
  from public.commerce_platform_journal_lines l
  join public.commerce_platform_journal_entries e on e.id=l.journal_entry_id
  join public.commerce_platform_accounts a on a.account_code=l.account_code
  where a.account_type='expense' and e.currency='NGN';
  select coalesce(jsonb_agg(jsonb_build_object(
    'category',a.account_name,'amount_minor',coalesce(t.amount_minor,0)
  ) order by a.account_code),'[]'::jsonb)
  into v_expenses
  from public.commerce_platform_accounts a
  left join lateral (
    select sum(l.debit_minor-l.credit_minor)::bigint as amount_minor
    from public.commerce_platform_journal_lines l
    join public.commerce_platform_journal_entries e on e.id=l.journal_entry_id
    where l.account_code=a.account_code and e.currency='NGN'
  ) t on true
  where a.account_type='expense' and a.is_active;
  select coalesce(sum(l.debit_minor-l.credit_minor),0)::bigint into v_cash
  from public.commerce_platform_journal_lines l
  join public.commerce_platform_journal_entries e on e.id=l.journal_entry_id
  where l.account_code='1000' and e.currency='NGN';
  select count(*) into v_paid_count from public.commerce_subscriptions
  where (status='active' or (status='past_due' and grace_ends_at is not null and grace_ends_at>=now()))
    and plan_code<>'free';
  select coalesce(sum(case when s.billing_interval='annual' then p.annual_price_minor/12.0 else p.monthly_price_minor end),0)
  into v_mrr
  from public.commerce_subscriptions s
  join public.commerce_subscription_plans p on p.plan_code=s.plan_code
  where (s.status='active' or (s.status='past_due' and s.grace_ends_at is not null and s.grace_ends_at>=now()))
    and s.plan_code<>'free';
  select coalesce(sum(c.eligible_merchandise_minor),0),coalesce(sum(c.commission_minor),0)
  into v_gmv,v_commission
  from public.commerce_marketplace_commissions c
  where c.created_at>=date_trunc('month',now()) and c.currency='NGN';
  v_subscriptions:=jsonb_build_object(
    'active_paying_merchants',v_paid_count,
    'free_merchants',(select count(*) from public.commerce_subscriptions where status='free'),
    'trial_merchants',(select count(*) from public.commerce_subscriptions where status='trialing'),
    'past_due_merchants',(select count(*) from public.commerce_subscriptions where status='past_due'),
    'suspended_merchants',(select count(*) from public.commerce_subscriptions where status='suspended'),
    'mrr_minor',round(v_mrr)::bigint,'arr_minor',round(v_mrr*12)::bigint
  );
  v_marketplace:=jsonb_build_object(
    'month_to_date_eligible_gmv_minor',v_gmv,
    'month_to_date_commission_assessed_minor',v_commission,
    'commission_rate_basis_points',(select commission_rate_basis_points from public.commerce_platform_settings where singleton),
    'commission_basis_policy',(select commission_basis_policy from public.commerce_platform_settings where singleton)
  );
  return jsonb_build_object(
    'currency','NGN','accounts',v_revenue,
    'recognized_platform_revenue_minor',v_revenue_total,
    'expenses_by_category',v_expenses,
    'recorded_platform_expenses_minor',v_expense_total,
    'gross_profit_minor',v_revenue_total-coalesce((
      select sum(l.debit_minor-l.credit_minor) from public.commerce_platform_journal_lines l
      where l.account_code in ('5000','5100','5200') and exists(select 1 from public.commerce_platform_journal_entries e where e.id=l.journal_entry_id and e.currency='NGN')
    ),0),
    'operating_profit_minor',v_revenue_total-v_expense_total,
    'operating_margin_basis_points',case when v_revenue_total>0
      then round((v_revenue_total-v_expense_total)::numeric*10000/v_revenue_total)::bigint else null end,
    'processor_clearing_ledger_balance_minor',v_cash,
    'subscriptions',v_subscriptions,'marketplace',v_marketplace,
    'cash_runway_months',null,
    'cac_minor',null,
    'ltv_cac_ratio',null,
    'generated_at',now()
  );
end;
$function$;
revoke all on function public.get_commerce_platform_financial_summary() from public,anon,authenticated;
grant execute on function public.get_commerce_platform_financial_summary() to service_role;

-- The platform ledger is append-only. Operational adjustments must use new journal entries.
create or replace function commerce_private.audit_platform_financial_change()
returns trigger language plpgsql security definer set search_path=''
as $function$
begin
  raise exception 'Platform financial audit records are append-only' using errcode='55000';
end;
$function$;
revoke all on function commerce_private.audit_platform_financial_change() from public,anon,authenticated,service_role;
drop trigger if exists commerce_platform_financial_audit_immutable on public.commerce_financial_audit_events;
create trigger commerce_platform_financial_audit_immutable
before update or delete on public.commerce_financial_audit_events
for each row execute function commerce_private.audit_platform_financial_change();

comment on table public.commerce_platform_journal_entries is
  'Commerce company ledger, separate from merchant workspace books; posted entries are immutable.';
comment on table public.commerce_marketplace_commissions is
  '2 percent server-attributed marketplace commissions, assessed only after verified paid orders.';
comment on table public.commerce_merchant_settlements is
  'Auditable settlement statements; a statement does not imply Commerce is licensed to hold customer or merchant funds.';
comment on column public.commerce_merchant_settlements.payout_state is
  'Statement-only by default. Provider payout is unavailable until merchant payee onboarding, transfer credentials and provider verification are implemented.';
comment on table public.commerce_platform_revenue_schedules is
  'Subscription cash receipts deferred and recognized over the associated service period.';
comment on column public.commerce_platform_settings.grace_period_days is
  'Null until the proposed seven-day grace policy receives explicit commercial approval.';
),
  eligible_marketplace_gmv_minor bigint not null default 0 check(eligible_marketplace_gmv_minor>=0),
  commission_minor bigint not null default 0 check(commission_minor>=0),
  refunded_merchandise_minor bigint not null default 0 check(refunded_merchandise_minor>=0),
  commission_adjustments_minor bigint not null default 0 check(commission_adjustments_minor>=0),
  merchant_proceeds_minor bigint not null default 0 check(merchant_proceeds_minor>=0),
  status text not null default 'statement_ready' check(status in ('statement_ready','reconciliation_pending','reconciled','paid','needs_review')),
  provider_settlement_reference text,
  payout_state text not null default 'not_configured'
    check(payout_state in ('not_configured','pending_provider_transfer','provider_confirmed','paid')),
  reconciled_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  unique(workspace_id,period_start,period_end),
  check(period_end>=period_start)
);

create table if not exists public.commerce_platform_accounts (
  account_code text primary key check(account_code ~ '^[0-9]{4}$'),
  account_name text not null,
  account_type text not null check(account_type in ('asset','liability','equity','revenue','expense')),
  normal_balance text not null check(normal_balance in ('debit','credit')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.commerce_platform_accounts(account_code,account_name,account_type,normal_balance) values
  ('1000','Provider clearing','asset','debit'),
  ('1100','Marketplace commission receivable','asset','debit'),
  ('2000','Deferred subscription revenue','liability','credit'),
  ('2100','Merchant settlement payable','liability','credit'),
  ('4000','Subscription revenue','revenue','credit'),
  ('4100','Marketplace commission revenue','revenue','credit'),
  ('4200','Additional service revenue','revenue','credit'),
  ('5000','Payment provider fees','expense','debit'),
  ('5100','AI inference and image generation','expense','debit'),
  ('5200','Logistics service costs','expense','debit'),
  ('5300','Hosting, database and infrastructure','expense','debit'),
  ('5400','Marketing and customer acquisition','expense','debit'),
  ('5500','Engineering and maintenance','expense','debit'),
  ('5600','Customer support','expense','debit'),
  ('5700','Security, compliance and administration','expense','debit')
on conflict(account_code) do update set
  account_name=excluded.account_name,account_type=excluded.account_type,
  normal_balance=excluded.normal_balance,is_active=true;

create table if not exists public.commerce_platform_journal_entries (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique check(char_length(idempotency_key) between 8 and 200),
  source_type text not null,
  source_id uuid,
  description text not null check(char_length(btrim(description)) between 2 and 240),
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  posted_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.commerce_platform_journal_lines (
  id uuid primary key default gen_random_uuid(),
  journal_entry_id uuid not null references public.commerce_platform_journal_entries(id) on delete restrict,
  account_code text not null references public.commerce_platform_accounts(account_code) on delete restrict,
  description text,
  debit_minor bigint not null default 0 check(debit_minor>=0),
  credit_minor bigint not null default 0 check(credit_minor>=0),
  created_at timestamptz not null default now(),
  check((debit_minor>0 and credit_minor=0) or (credit_minor>0 and debit_minor=0))
);

create index if not exists commerce_platform_journal_lines_account_idx
  on public.commerce_platform_journal_lines(account_code,journal_entry_id);

create table if not exists public.commerce_platform_revenue_schedules (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null unique references public.commerce_billing_invoices(id) on delete restrict,
  workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
  amount_minor bigint not null check(amount_minor>=0),
  recognized_minor bigint not null default 0 check(recognized_minor>=0 and recognized_minor<=amount_minor),
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  service_period_start date not null,
  service_period_end date not null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  check(service_period_end>=service_period_start)
);

create table if not exists public.commerce_platform_usage_events (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique check(char_length(idempotency_key) between 8 and 200),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
  user_id uuid references auth.users(id) on delete set null,
  feature_key text not null,
  usage_units bigint not null default 1 check(usage_units>0),
  input_tokens bigint not null default 0 check(input_tokens>=0),
  output_tokens bigint not null default 0 check(output_tokens>=0),
  cost_minor bigint not null default 0 check(cost_minor>=0),
  currency char(3) not null default 'NGN' check(currency ~ '^[A-Z]{3}$'),
  usage_period date not null default date_trunc('month',now())::date,
  created_at timestamptz not null default now()
);

create index if not exists commerce_platform_usage_workspace_period_idx
  on public.commerce_platform_usage_events(workspace_id,usage_period,feature_key);

create table if not exists public.commerce_platform_expenses (
  id uuid primary key default gen_random_uuid(),
  expense_date date not null default current_date,
  category text not null check(category in ('provider_fees','ai_inference','logistics','infrastructure','marketing','engineering','customer_support','security_compliance','administration')),
  vendor text,
  description text not null check(char_length(btrim(description)) between 2 and 240),
  amount_minor bigint not null check(amount_minor>0),
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  status text not null default 'posted' check(status='posted'),
  journal_entry_id uuid references public.commerce_platform_journal_entries(id) on delete restrict,
  idempotency_key text not null unique,
  external_reference text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.commerce_service_revenue (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique,
  workspace_id uuid references public.commerce_workspaces(id) on delete restrict,
  service_type text not null check(service_type in ('ai_usage','logistics','supplier','dropshipping','premium_feature','enterprise','integration','other')),
  description text not null,
  revenue_minor bigint not null check(revenue_minor>=0),
  direct_cost_minor bigint not null default 0 check(direct_cost_minor>=0),
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  journal_entry_id uuid references public.commerce_platform_journal_entries(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table if not exists public.commerce_provider_reconciliations (
  id uuid primary key default gen_random_uuid(),
  provider text not null check(provider in ('paystack','flutterwave')),
  provider_environment text not null check(provider_environment in ('sandbox','production')),
  statement_reference text not null,
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  expected_minor bigint not null,
  reported_minor bigint not null,
  provider_fees_minor bigint not null default 0 check(provider_fees_minor>=0),
  discrepancy_minor bigint generated always as (reported_minor-expected_minor) stored,
  status text not null default 'needs_review' check(status in ('matched','needs_review','resolved')),
  evidence_reference text,
  reconciled_at timestamptz,
  created_at timestamptz not null default now(),
  unique(provider,provider_environment,statement_reference)
);

create table if not exists public.commerce_financial_audit_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.commerce_workspaces(id) on delete restrict,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Enable RLS on every exposed public table and grant only the read paths needed by merchants.
do $rls$
declare t text;
begin
  foreach t in array array[
    'commerce_subscription_plans','commerce_plan_entitlements','commerce_platform_settings','commerce_subscriptions',
    'commerce_subscription_trials','commerce_billing_invoices','commerce_billing_invoice_items',
    'commerce_subscription_payment_attempts','commerce_billing_notifications',
    'commerce_marketplace_attributions','commerce_marketplace_commissions',
    'commerce_commission_adjustments','commerce_merchant_settlements',
    'commerce_platform_accounts','commerce_platform_journal_entries','commerce_platform_journal_lines',
    'commerce_platform_revenue_schedules','commerce_platform_usage_events',
    'commerce_platform_expenses','commerce_service_revenue','commerce_provider_reconciliations',
    'commerce_financial_audit_events'
  ] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from public,anon,authenticated',t);
    execute format('grant all on table public.%I to service_role',t);
  end loop;
end
$rls$;

revoke all on table public.commerce_platform_settings,public.commerce_platform_accounts,
  public.commerce_platform_journal_entries,public.commerce_platform_journal_lines,
  public.commerce_platform_revenue_schedules,public.commerce_platform_expenses,
  public.commerce_service_revenue,public.commerce_provider_reconciliations,
  public.commerce_financial_audit_events
from public,anon,authenticated,service_role;

grant select on public.commerce_subscription_plans,public.commerce_plan_entitlements,
  public.commerce_subscriptions,public.commerce_subscription_trials,
  public.commerce_billing_invoices,public.commerce_billing_invoice_items,
  public.commerce_subscription_payment_attempts,public.commerce_billing_notifications,
  public.commerce_marketplace_attributions,public.commerce_marketplace_commissions,
  public.commerce_commission_adjustments,public.commerce_merchant_settlements,
  public.commerce_platform_usage_events,public.commerce_financial_audit_events
to authenticated;

create policy commerce_subscription_plans_authenticated_read
on public.commerce_subscription_plans for select to authenticated using(is_active);
create policy commerce_plan_entitlements_authenticated_read
on public.commerce_plan_entitlements for select to authenticated
using(exists(select 1 from public.commerce_subscription_plans p where p.plan_code=commerce_plan_entitlements.plan_code and p.is_active));

create policy commerce_subscriptions_workspace_read
on public.commerce_subscriptions for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_subscriptions.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_subscription_trials_workspace_read
on public.commerce_subscription_trials for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_subscription_trials.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_billing_invoices_workspace_read
on public.commerce_billing_invoices for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_billing_invoices.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_billing_invoice_items_workspace_read
on public.commerce_billing_invoice_items for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_billing_invoice_items.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_subscription_payment_attempts_workspace_read
on public.commerce_subscription_payment_attempts for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_subscription_payment_attempts.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_billing_notifications_workspace_read
on public.commerce_billing_notifications for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_billing_notifications.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_marketplace_attributions_workspace_read
on public.commerce_marketplace_attributions for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_marketplace_attributions.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_marketplace_commissions_workspace_read
on public.commerce_marketplace_commissions for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_marketplace_commissions.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_commission_adjustments_workspace_read
on public.commerce_commission_adjustments for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_commission_adjustments.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_merchant_settlements_workspace_read
on public.commerce_merchant_settlements for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_merchant_settlements.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_platform_usage_events_workspace_read
on public.commerce_platform_usage_events for select to authenticated
using(exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_platform_usage_events.workspace_id and wm.user_id=(select auth.uid())));
create policy commerce_financial_audit_events_workspace_read
on public.commerce_financial_audit_events for select to authenticated
using(workspace_id is not null and exists(select 1 from public.commerce_workspace_members wm where wm.workspace_id=commerce_financial_audit_events.workspace_id and wm.user_id=(select auth.uid())));

-- Company-wide ledgers remain private: they are available only through approved server routes.
-- RLS is enabled, but no anon/authenticated table grants or policies are created.

create or replace function commerce_private.prevent_platform_journal_mutation()
returns trigger language plpgsql security definer set search_path=''
as $function$
begin
  raise exception 'Platform journal records are immutable; post a reversal or adjustment entry instead'
    using errcode='55000';
end;
$function$;
revoke all on function commerce_private.prevent_platform_journal_mutation() from public,anon,authenticated,service_role;
drop trigger if exists commerce_platform_journal_entries_immutable on public.commerce_platform_journal_entries;
create trigger commerce_platform_journal_entries_immutable
before update or delete on public.commerce_platform_journal_entries
for each row execute function commerce_private.prevent_platform_journal_mutation();
drop trigger if exists commerce_platform_journal_lines_immutable on public.commerce_platform_journal_lines;
create trigger commerce_platform_journal_lines_immutable
before update or delete on public.commerce_platform_journal_lines
for each row execute function commerce_private.prevent_platform_journal_mutation();

create or replace function commerce_private.post_platform_journal_entry_internal(
  p_idempotency_key text,
  p_source_type text,
  p_source_id uuid,
  p_description text,
  p_currency text,
  p_lines jsonb,
  p_actor_user_id uuid default null
)
returns uuid
language plpgsql security definer set search_path=''
as $function$
declare
  v_entry_id uuid;
  v_debits numeric;
  v_credits numeric;
  v_line_count integer;
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 200
    or p_source_type is null or char_length(p_source_type) not between 2 and 80
    or p_description is null or char_length(btrim(p_description)) not between 2 and 240
    or p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$'
    or p_lines is null or jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<2 then
    raise exception 'Invalid platform journal envelope' using errcode='22023';
  end if;
  select count(*),
    coalesce(sum((x.value->>'debit_minor')::numeric),0),
    coalesce(sum((x.value->>'credit_minor')::numeric),0)
  into v_line_count,v_debits,v_credits
  from jsonb_array_elements(p_lines) x;
  if v_line_count<2 or v_debits<=0 or v_debits<>v_credits then
    raise exception 'Platform journal entry must balance and contain at least two lines' using errcode='23514';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) x
    where coalesce(x.value->>'account_code','') !~ '^[0-9]{4}$'
      or coalesce((x.value->>'debit_minor')::numeric,0)<0
      or coalesce((x.value->>'credit_minor')::numeric,0)<0
      or (coalesce((x.value->>'debit_minor')::numeric,0)>0 and coalesce((x.value->>'credit_minor')::numeric,0)>0)
      or (coalesce((x.value->>'debit_minor')::numeric,0)=0 and coalesce((x.value->>'credit_minor')::numeric,0)=0)
      or not exists(select 1 from public.commerce_platform_accounts a where a.account_code=x.value->>'account_code' and a.is_active)
  ) then
    raise exception 'Platform journal contains an invalid account or line amount' using errcode='23514';
  end if;
  insert into public.commerce_platform_journal_entries(idempotency_key,source_type,source_id,description,currency,created_by)
  values(p_idempotency_key,p_source_type,p_source_id,btrim(p_description),upper(btrim(p_currency)),p_actor_user_id)
  on conflict(idempotency_key) do nothing
  returning id into v_entry_id;
  if v_entry_id is null then
    select e.id into v_entry_id from public.commerce_platform_journal_entries e
    where e.idempotency_key=p_idempotency_key and e.source_type=p_source_type
      and e.source_id is not distinct from p_source_id and e.description=btrim(p_description)
      and e.currency=upper(btrim(p_currency))
      and (
        select coalesce(jsonb_agg(jsonb_build_object('account_code',l.account_code,'debit_minor',l.debit_minor,'credit_minor',l.credit_minor,'description',l.description)
          order by l.account_code,l.debit_minor,l.credit_minor,coalesce(l.description,'')),'[]'::jsonb)
        from public.commerce_platform_journal_lines l where l.journal_entry_id=e.id
      ) = (
        select coalesce(jsonb_agg(jsonb_build_object('account_code',x.value->>'account_code',
          'debit_minor',coalesce((x.value->>'debit_minor')::bigint,0),
          'credit_minor',coalesce((x.value->>'credit_minor')::bigint,0),
          'description',nullif(x.value->>'description',''))
          order by x.value->>'account_code',(x.value->>'debit_minor')::bigint,(x.value->>'credit_minor')::bigint,coalesce(x.value->>'description','')),'[]'::jsonb)
        from jsonb_array_elements(p_lines) x
      );
    if v_entry_id is null then
      raise exception 'Platform journal idempotency key was reused with a different posting' using errcode='23505';
    end if;
    return v_entry_id;
  end if;
  insert into public.commerce_platform_journal_lines(journal_entry_id,account_code,description,debit_minor,credit_minor)
  select v_entry_id,x.value->>'account_code',nullif(x.value->>'description',''),
    coalesce((x.value->>'debit_minor')::bigint,0),coalesce((x.value->>'credit_minor')::bigint,0)
  from jsonb_array_elements(p_lines) x;
  return v_entry_id;
end;
$function$;
revoke all on function commerce_private.post_platform_journal_entry_internal(text,text,uuid,text,text,jsonb,uuid)
from public,anon,authenticated,service_role;

create or replace function commerce_private.is_platform_service_role()
returns boolean
language sql stable security definer set search_path=''
as $function$
  select coalesce((current_setting('request.jwt.claims',true)::jsonb->>'role')='service_role',false)
    or current_user='postgres';
$function$;
revoke all on function commerce_private.is_platform_service_role() from public,anon,authenticated;

create or replace function commerce_private.create_free_subscription_for_workspace()
returns trigger
language plpgsql security definer set search_path=''
as $function$
begin
  insert into public.commerce_subscriptions(workspace_id,plan_code,status,currency)
  values(new.id,'free','free',new.default_currency)
  on conflict(workspace_id) do nothing;
  return new;
end;
$function$;
revoke all on function commerce_private.create_free_subscription_for_workspace() from public,anon,authenticated,service_role;

insert into public.commerce_subscriptions(workspace_id,plan_code,status,currency)
select w.id,'free','free',w.default_currency
from public.commerce_workspaces w
where not exists(select 1 from public.commerce_subscriptions s where s.workspace_id=w.id)
on conflict(workspace_id) do nothing;

drop trigger if exists commerce_create_free_subscription on public.commerce_workspaces;
create trigger commerce_create_free_subscription
after insert on public.commerce_workspaces
for each row execute function commerce_private.create_free_subscription_for_workspace();

create or replace function commerce_private.enforce_commerce_product_plan_limit()
returns trigger
language plpgsql security definer set search_path=''
as $function$
declare
  v_limit integer;
  v_plan text;
  v_status text;
  v_allowed boolean;
  v_count bigint;
begin
  if tg_op='UPDATE' and new.workspace_id=old.workspace_id then return new; end if;
  perform 1 from public.commerce_workspaces where id=new.workspace_id for update;
  select s.plan_code,s.status,p.product_limit,
    (s.status in ('free','active')
      or (s.status='trialing' and s.trial_ends_at is not null and s.trial_ends_at>now())
      or (s.status='past_due' and (s.grace_ends_at is null or s.grace_ends_at>=now())))
  into v_plan,v_status,v_limit,v_allowed
  from public.commerce_subscriptions s
  join public.commerce_subscription_plans p on p.plan_code=s.plan_code
  where s.workspace_id=new.workspace_id;
  if not found then
    v_limit:=null;
    v_allowed:=true;
  end if;
  if not v_allowed then
    raise exception 'The subscription is suspended. Reactivate billing to add products.' using errcode='42501';
  end if;
  if v_limit is not null then
    if tg_op='UPDATE' then
      select count(*) into v_count from public.commerce_products p
      where p.workspace_id=new.workspace_id and p.id<>old.id;
    else
      select count(*) into v_count from public.commerce_products p where p.workspace_id=new.workspace_id;
    end if;
    if v_count>=v_limit then
      raise exception 'Product limit reached for the current Commerce plan.' using errcode='23514';
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function commerce_private.enforce_commerce_product_plan_limit() from public,anon,authenticated,service_role;
drop trigger if exists commerce_product_plan_limit on public.commerce_products;
create trigger commerce_product_plan_limit
before insert or update of workspace_id on public.commerce_products
for each row execute function commerce_private.enforce_commerce_product_plan_limit();


create or replace function commerce_private.enforce_commerce_store_plan_limit()
returns trigger
language plpgsql security definer set search_path=''
as $function$
declare v_limit bigint; v_status text; v_grace_end timestamptz; v_count bigint;
begin
  perform 1 from public.commerce_workspaces where id=new.workspace_id for update;
  select e.limit_value,s.status,s.grace_ends_at into v_limit,v_status,v_grace_end
  from public.commerce_subscriptions s
  left join public.commerce_plan_entitlements e on e.plan_code=s.plan_code and e.entitlement_key='stores'
  where s.workspace_id=new.workspace_id;
  if v_status is null then v_limit:=null;v_status:='free';end if;
  if v_status='suspended' or v_status='cancelled'
    or (v_status='trialing' and not exists(
      select 1 from public.commerce_subscriptions s
      where s.workspace_id=new.workspace_id and s.trial_ends_at is not null and s.trial_ends_at>now()
    ))
    or (v_status='past_due' and v_grace_end is not null and v_grace_end<now()) then
    raise exception 'The subscription is restricted. Reactivate billing to add stores.' using errcode='42501';
  end if;
  if v_limit is not null then
    if tg_op='UPDATE' then
      select count(*) into v_count from public.commerce_stores s where s.workspace_id=new.workspace_id and s.id<>old.id;
    else
      select count(*) into v_count from public.commerce_stores s where s.workspace_id=new.workspace_id;
    end if;
    if v_count>=v_limit then raise exception 'Store limit reached for the current Commerce plan.' using errcode='23514'; end if;
  end if;
  return new;
end;
$function$;
revoke all on function commerce_private.enforce_commerce_store_plan_limit() from public,anon,authenticated,service_role;
drop trigger if exists commerce_store_plan_limit on public.commerce_stores;
create trigger commerce_store_plan_limit
before insert or update of workspace_id on public.commerce_stores
for each row execute function commerce_private.enforce_commerce_store_plan_limit();


create or replace function commerce_private.has_commerce_plan_entitlement(
  p_workspace_id uuid,p_entitlement_key text
)
returns boolean language sql stable security definer set search_path=''
as $function$
  select exists(
    select 1
    from public.commerce_subscriptions s
    join public.commerce_plan_entitlements e on e.plan_code=s.plan_code
    where s.workspace_id=p_workspace_id and e.entitlement_key=p_entitlement_key and e.is_enabled
      and (s.status in ('free','active')
        or (s.status='trialing' and s.trial_ends_at>now())
        or (s.status='past_due' and (s.grace_ends_at is null or s.grace_ends_at>=now())))
  );
$function$;
revoke all on function commerce_private.has_commerce_plan_entitlement(uuid,text) from public,anon,authenticated,service_role;

create or replace function commerce_private.require_commerce_plan_entitlement(
  p_workspace_id uuid,p_entitlement_key text
)
returns void language plpgsql stable security definer set search_path=''
as $function$
begin
  if not commerce_private.has_commerce_plan_entitlement(p_workspace_id,p_entitlement_key) then
    raise exception 'This capability is not included in the active Commerce subscription' using errcode='42501';
  end if;
end;
$function$;
revoke all on function commerce_private.require_commerce_plan_entitlement(uuid,text) from public,anon,authenticated,service_role;

create or replace function public.check_commerce_plan_entitlement(
  p_workspace_id uuid,p_entitlement_key text
)
returns boolean language plpgsql stable security definer set search_path=''
as $function$
begin
  if auth.uid() is null or not exists(
    select 1 from public.commerce_workspace_members wm
    where wm.workspace_id=p_workspace_id and wm.user_id=auth.uid()
  ) then
    raise exception 'Not permitted to inspect this workspace subscription' using errcode='42501';
  end if;
  return commerce_private.has_commerce_plan_entitlement(p_workspace_id,p_entitlement_key);
end;
$function$;
revoke all on function public.check_commerce_plan_entitlement(uuid,text) from public,anon;
grant execute on function public.check_commerce_plan_entitlement(uuid,text) to authenticated;

create or replace function public.start_commerce_subscription_trial(
  p_workspace_id uuid,
  p_plan_code text
)
returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_subscription public.commerce_subscriptions%rowtype;
  v_trial public.commerce_subscription_trials%rowtype;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_plan_code not in ('starter','growth','pro') then
    raise exception 'Only Starter, Growth and Pro support self-service trials' using errcode='22023';
  end if;
  if not exists(select 1 from public.commerce_workspace_members wm
    where wm.workspace_id=p_workspace_id and wm.user_id=v_actor and wm.role in ('owner','admin')) then
    raise exception 'Only workspace owners and admins can manage billing' using errcode='42501';
  end if;
  select * into v_subscription from public.commerce_subscriptions
  where workspace_id=p_workspace_id for update;
  if not found then raise exception 'Subscription record not found' using errcode='P0002'; end if;
  if v_subscription.status in ('trialing','active','past_due') then
    raise exception 'An existing subscription must be resolved before starting a trial' using errcode='23514';
  end if;
  if exists(select 1 from public.commerce_subscription_trials t where t.workspace_id=p_workspace_id) then
    raise exception 'This workspace has already used its Commerce trial' using errcode='23505';
  end if;
  insert into public.commerce_subscription_trials(owner_user_id,workspace_id,plan_code,started_at,ends_at)
  values(v_actor,p_workspace_id,p_plan_code,now(),now()+interval '14 days')
  on conflict(owner_user_id) do nothing
  returning * into v_trial;
  if v_trial.id is null then
    raise exception 'This account has already used its Commerce trial' using errcode='23505';
  end if;
  update public.commerce_subscriptions set
    plan_code=p_plan_code,status='trialing',billing_interval='monthly',
    trial_started_at=v_trial.started_at,trial_ends_at=v_trial.ends_at,
    grace_started_at=null,grace_ends_at=null,cancel_at_period_end=false,
    cancelled_at=null,updated_at=now()
  where workspace_id=p_workspace_id;
  insert into public.commerce_billing_notifications(workspace_id,notification_key,notification_type,title,message)
  values(p_workspace_id,'trial-started:'||v_trial.id,'trial_started','Your free trial has started',
    'Your '||initcap(p_plan_code)||' trial ends on '||to_char(v_trial.ends_at at time zone 'UTC','DD Mon YYYY')||'. No automatic charge will be made when it ends.')
  on conflict(workspace_id,notification_key) do nothing;
  insert into public.commerce_financial_audit_events(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(p_workspace_id,v_actor,'subscription.trial_started','subscription',v_subscription.id,
    jsonb_build_object('plan_code',p_plan_code,'trial_started_at',v_trial.started_at,'trial_ends_at',v_trial.ends_at));
  return jsonb_build_object('status','trialing','plan_code',p_plan_code,'trial_started_at',v_trial.started_at,'trial_ends_at',v_trial.ends_at);
end;
$function$;
revoke all on function public.start_commerce_subscription_trial(uuid,text) from public,anon;
grant execute on function public.start_commerce_subscription_trial(uuid,text) to authenticated;

create or replace function public.cancel_commerce_subscription_trial(p_workspace_id uuid)
returns boolean
language plpgsql security definer set search_path=''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_subscription public.commerce_subscriptions%rowtype;
begin
  if v_actor is null or not exists(
    select 1 from public.commerce_workspace_members wm
    where wm.workspace_id=p_workspace_id and wm.user_id=v_actor and wm.role in ('owner','admin')
  ) then
    raise exception 'Only workspace owners and admins can cancel a trial' using errcode='42501';
  end if;

  select * into v_subscription
  from public.commerce_subscriptions
  where workspace_id=p_workspace_id and status='trialing'
  for update;
  if not found then
    raise exception 'There is no active trial to cancel' using errcode='23514';
  end if;

  update public.commerce_subscriptions set
    plan_code='free',status='free',billing_interval='monthly',
    current_period_start=null,current_period_end=null,
    trial_started_at=null,trial_ends_at=null,
    grace_started_at=null,grace_ends_at=null,
    cancel_at_period_end=false,cancelled_at=now(),updated_at=now()
  where id=v_subscription.id;

  update public.commerce_subscription_trials
  set cancelled_at=coalesce(cancelled_at,now())
  where workspace_id=p_workspace_id;

  insert into public.commerce_billing_notifications(
    workspace_id,notification_key,notification_type,title,message
  ) values(
    p_workspace_id,'trial-cancelled:'||v_subscription.id,'subscription_changed',
    'Trial cancelled','Your trial has been cancelled and your workspace is now on the Free plan. No payment has been taken.'
  ) on conflict(workspace_id,notification_key) do nothing;

  insert into public.commerce_financial_audit_events(
    workspace_id,actor_user_id,action,entity_type,entity_id,metadata
  ) values(
    p_workspace_id,v_actor,'subscription.trial_cancelled','subscription',v_subscription.id,
    jsonb_build_object('previous_plan_code',v_subscription.plan_code,'cancelled_at',now())
  );
  return true;
end;
$function$;
revoke all on function public.cancel_commerce_subscription_trial(uuid) from public,anon;
grant execute on function public.cancel_commerce_subscription_trial(uuid) to authenticated;

create or replace function public.create_commerce_subscription_checkout(
  p_workspace_id uuid,
  p_plan_code text,
  p_billing_interval text,
  p_provider text,
  p_provider_reference text,
  p_provider_environment text
)
returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_subscription public.commerce_subscriptions%rowtype;
  v_plan public.commerce_subscription_plans%rowtype;
  v_invoice public.commerce_billing_invoices%rowtype;
  v_attempt public.commerce_subscription_payment_attempts%rowtype;
  v_amount bigint;
  v_period_start date := current_date;
  v_period_end date;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not exists(select 1 from public.commerce_workspace_members wm
    where wm.workspace_id=p_workspace_id and wm.user_id=v_actor and wm.role in ('owner','admin')) then
    raise exception 'Only workspace owners and admins can manage billing' using errcode='42501';
  end if;
  if p_provider not in ('paystack','flutterwave')
    or p_provider_environment not in ('sandbox','production')
    or p_provider_reference !~ '^commerce_sub_[0-9a-f]{32}$'
    or p_billing_interval not in ('monthly','annual') then
    raise exception 'Invalid subscription checkout request' using errcode='22023';
  end if;
  select * into v_plan from public.commerce_subscription_plans
  where plan_code=p_plan_code and is_active;
  if not found or p_plan_code in ('free','enterprise') or v_plan.is_custom_priced then
    raise exception 'Choose a self-service paid plan; Enterprise requires a commercial agreement' using errcode='22023';
  end if;
  if v_plan.currency<>'NGN' then
    raise exception 'This billing checkout is not configured for the selected currency' using errcode='22023';
  end if;
  v_amount:=case when p_billing_interval='annual' then v_plan.annual_price_minor else v_plan.monthly_price_minor end;
  if v_amount is null or v_amount<=0 then raise exception 'Plan price is unavailable' using errcode='22023'; end if;
  v_period_end:=case when p_billing_interval='annual'
    then (v_period_start+interval '1 year')::date-1
    else (v_period_start+interval '1 month')::date-1 end;
  select * into v_subscription from public.commerce_subscriptions
  where workspace_id=p_workspace_id for update;
  if not found then raise exception 'Subscription record not found' using errcode='P0002'; end if;
  if v_subscription.status in ('suspended','cancelled') then
    raise exception 'Resolve the suspended or cancelled subscription before creating a new paid checkout' using errcode='23514';
  end if;
  if v_subscription.status='active' and v_subscription.current_period_end>=current_date then
    raise exception 'The current paid period is still active. New checkout is available after the current period ends.' using errcode='23514';
  end if;
  if exists(select 1 from public.commerce_subscription_payment_attempts pa
    where pa.workspace_id=p_workspace_id and pa.status='pending'
      and pa.created_at>now()-interval '30 minutes') then
    raise exception 'A subscription checkout is already pending; verify its payment before starting another' using errcode='23505';
  end if;
  insert into public.commerce_billing_invoices(
    workspace_id,subscription_id,plan_code,billing_interval,currency,subtotal_minor,tax_minor,total_minor,
    period_start,period_end,status,created_by
  ) values(
    p_workspace_id,v_subscription.id,p_plan_code,p_billing_interval,v_plan.currency,
    v_amount,0,v_amount,v_period_start,v_period_end,'open',v_actor
  ) returning * into v_invoice;

  insert into public.commerce_billing_invoice_items(workspace_id,invoice_id,description,quantity,unit_price_minor,line_total_minor)
  values(p_workspace_id,v_invoice.id,initcap(p_plan_code)||' plan ('||p_billing_interval||')',1,v_amount,v_amount);

  insert into public.commerce_subscription_payment_attempts(
    workspace_id,subscription_id,invoice_id,provider,provider_reference,provider_environment,amount_minor,currency
  ) values(
    p_workspace_id,v_subscription.id,v_invoice.id,p_provider,p_provider_reference,p_provider_environment,v_amount,v_plan.currency
  ) returning * into v_attempt;

  insert into public.commerce_financial_audit_events(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(p_workspace_id,v_actor,'subscription.checkout_created','billing_invoice',v_invoice.id,
    jsonb_build_object('plan_code',p_plan_code,'billing_interval',p_billing_interval,'provider',p_provider,
      'provider_environment',p_provider_environment,'amount_minor',v_amount));
  return jsonb_build_object(
    'invoice_id',v_invoice.id,'invoice_number',v_invoice.invoice_number,
    'payment_attempt_id',v_attempt.id,'provider_reference',v_attempt.provider_reference,
    'amount_minor',v_attempt.amount_minor,'currency',v_attempt.currency
  );
end;
$function$;
revoke all on function public.create_commerce_subscription_checkout(uuid,text,text,text,text,text) from public,anon;
grant execute on function public.create_commerce_subscription_checkout(uuid,text,text,text,text,text) to authenticated;


create or replace function public.cancel_commerce_subscription_renewal(p_workspace_id uuid)
returns boolean language plpgsql security definer set search_path=''
as $function$
declare v_actor uuid := auth.uid();
begin
  if v_actor is null or not exists(
    select 1 from public.commerce_workspace_members wm
    where wm.workspace_id=p_workspace_id and wm.user_id=v_actor and wm.role in ('owner','admin')
  ) then
    raise exception 'Only workspace owners and admins can change subscription renewal' using errcode='42501';
  end if;
  update public.commerce_subscriptions set
    cancel_at_period_end=true,updated_at=now()
  where workspace_id=p_workspace_id and status='active' and current_period_end is not null;
  if not found then raise exception 'There is no active paid subscription renewal to cancel' using errcode='23514'; end if;
  insert into public.commerce_financial_audit_events(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  select p_workspace_id,v_actor,'subscription.renewal_cancelled','subscription',s.id,
    jsonb_build_object('period_end',s.current_period_end)
  from public.commerce_subscriptions s where s.workspace_id=p_workspace_id;
  return true;
end;
$function$;
revoke all on function public.cancel_commerce_subscription_renewal(uuid) from public,anon;
grant execute on function public.cancel_commerce_subscription_renewal(uuid) to authenticated;

create or replace function public.process_commerce_subscription_payment_v1(
  p_provider text,
  p_event_id text,
  p_reference text,
  p_payment_status text,
  p_amount_minor bigint,
  p_currency text,
  p_payload_sha256 text,
  p_transaction_id text default null
)
returns boolean
language plpgsql security definer set search_path=''
as $function$
declare
  v_event_id uuid;
  v_event_hash text;
  v_attempt public.commerce_subscription_payment_attempts%rowtype;
  v_invoice public.commerce_billing_invoices%rowtype;
  v_subscription public.commerce_subscriptions%rowtype;
  v_settings public.commerce_platform_settings%rowtype;
  v_schedule_id uuid;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the verified Commerce payment worker may process subscription payments' using errcode='42501';
  end if;
  if p_provider not in ('paystack','flutterwave')
    or p_event_id is null or char_length(p_event_id) not between 1 and 180
    or p_reference is null or char_length(p_reference) not between 1 and 180
    or p_payment_status not in ('succeeded','failed')
    or p_amount_minor is null or p_amount_minor<0
    or p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$'
    or p_payload_sha256 is null or p_payload_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid verified subscription payment envelope' using errcode='22023';
  end if;

  insert into public.commerce_payment_webhook_events(provider,event_id,payload_sha256)
  values(p_provider,p_event_id,p_payload_sha256)
  on conflict(provider,event_id) do nothing;
  select id,payload_sha256,processed_at into v_event_id,v_event_hash
  from public.commerce_payment_webhook_events
  where provider=p_provider and event_id=p_event_id
  for update;
  if v_event_id is null or v_event_hash<>p_payload_sha256 then
    raise exception 'Subscription webhook event could not be verified idempotently' using errcode='23514';
  end if;
  if exists(select 1 from public.commerce_payment_webhook_events where id=v_event_id and processed_at is not null) then
    return true;
  end if;

  select * into v_attempt from public.commerce_subscription_payment_attempts
  where provider=p_provider and provider_reference=p_reference
    and status in ('pending','failed')
  for update;
  if not found then
    update public.commerce_payment_webhook_events
    set processed_at=now(),processing_result='unmatched_subscription_payment'
    where id=v_event_id;
    return false;
  end if;
  select * into v_invoice from public.commerce_billing_invoices
  where id=v_attempt.invoice_id and workspace_id=v_attempt.workspace_id
  for update;
  select * into v_subscription from public.commerce_subscriptions
  where id=v_attempt.subscription_id and workspace_id=v_attempt.workspace_id
  for update;
  if not found or v_invoice.status in ('paid','void')
    or v_attempt.amount_minor<>p_amount_minor
    or upper(v_attempt.currency::text)<>upper(btrim(p_currency))
    or v_invoice.total_minor<>p_amount_minor
    or upper(v_invoice.currency::text)<>upper(btrim(p_currency)) then
    update public.commerce_payment_webhook_events
    set processed_at=now(),processing_result='amount_currency_or_invoice_mismatch'
    where id=v_event_id;
    return false;
  end if;

  if p_payment_status='failed' then
    update public.commerce_subscription_payment_attempts set
      status='failed',provider_transaction_id=coalesce(p_transaction_id,provider_transaction_id),
      reconciliation_status='resolved',next_reconciliation_at=null,
      updated_at=now(),last_reconciled_at=now()
    where id=v_attempt.id;
    update public.commerce_billing_invoices set status='past_due' where id=v_invoice.id;
    select * into v_settings from public.commerce_platform_settings where singleton;
    update public.commerce_subscriptions set
      status='past_due',grace_started_at=coalesce(grace_started_at,now()),
      grace_ends_at=case when v_settings.grace_period_policy_approved
        then coalesce(grace_ends_at,now()+make_interval(days=>v_settings.grace_period_days))
        else null end,
      updated_at=now()
    where id=v_subscription.id;
    insert into public.commerce_billing_notifications(workspace_id,notification_key,notification_type,title,message)
    values(v_attempt.workspace_id,'payment-failed:'||v_attempt.id,'payment_failed',
      'Subscription payment needs attention','Your subscription renewal could not be verified. Retry payment or update your payment method. Existing records remain available.')
    on conflict(workspace_id,notification_key) do nothing;
    insert into public.commerce_financial_audit_events(workspace_id,action,entity_type,entity_id,metadata)
    values(v_attempt.workspace_id,'subscription.payment_failed','subscription_payment_attempt',v_attempt.id,
      jsonb_build_object('provider',p_provider,'amount_minor',p_amount_minor,'currency',upper(btrim(p_currency))));
    update public.commerce_payment_webhook_events set processed_at=now(),processing_result='subscription_payment_failed'
    where id=v_event_id;
    return true;
  end if;

  update public.commerce_subscription_payment_attempts set
    status='succeeded',provider_transaction_id=coalesce(p_transaction_id,provider_transaction_id),
    verified_at=now(),reconciliation_status='resolved',next_reconciliation_at=null,
    last_reconciled_at=now(),last_reconciliation_error=null,updated_at=now()
  where id=v_attempt.id;
  update public.commerce_billing_invoices set status='paid',paid_at=now() where id=v_invoice.id;
  update public.commerce_subscriptions set
    plan_code=v_invoice.plan_code,status='active',billing_interval=v_invoice.billing_interval,
    currency=v_invoice.currency,current_period_start=v_invoice.period_start,
    current_period_end=v_invoice.period_end,trial_started_at=null,trial_ends_at=null,
    grace_started_at=null,grace_ends_at=null,cancel_at_period_end=false,cancelled_at=null,updated_at=now()
  where id=v_subscription.id;

  perform commerce_private.post_platform_journal_entry_internal(
    'subscription-payment:'||v_attempt.id::text,'subscription_payment',v_attempt.id,
    'Verified subscription payment '||v_invoice.invoice_number,v_attempt.currency,
    jsonb_build_array(
      jsonb_build_object('account_code','1000','debit_minor',v_attempt.amount_minor,'credit_minor',0,'description','Provider clearing for verified subscription payment'),
      jsonb_build_object('account_code','2000','debit_minor',0,'credit_minor',v_attempt.amount_minor,'description','Deferred subscription revenue')
    ),null
  );
  insert into public.commerce_platform_revenue_schedules(
    invoice_id,workspace_id,amount_minor,currency,service_period_start,service_period_end
  ) values(v_invoice.id,v_attempt.workspace_id,v_invoice.total_minor,v_invoice.currency,v_invoice.period_start,v_invoice.period_end)
  on conflict(invoice_id) do nothing;

  insert into public.commerce_billing_notifications(workspace_id,notification_key,notification_type,title,message)
  values(v_attempt.workspace_id,'subscription-paid:'||v_invoice.id,'subscription_changed',
    'Subscription activated','Your '||initcap(v_invoice.plan_code)||' subscription is active through '||to_char(v_invoice.period_end,'DD Mon YYYY')||'.')
  on conflict(workspace_id,notification_key) do nothing;
  insert into public.commerce_financial_audit_events(workspace_id,action,entity_type,entity_id,metadata)
  values(v_attempt.workspace_id,'subscription.payment_verified','subscription_payment_attempt',v_attempt.id,
    jsonb_build_object('provider',p_provider,'invoice_id',v_invoice.id,'amount_minor',p_amount_minor,'currency',upper(btrim(p_currency))));
  update public.commerce_payment_webhook_events set processed_at=now(),processing_result='subscription_payment_succeeded'
  where id=v_event_id;
  return true;
end;
$function$;
revoke all on function public.process_commerce_subscription_payment_v1(text,text,text,text,bigint,text,text,text)
from public,anon,authenticated;
grant execute on function public.process_commerce_subscription_payment_v1(text,text,text,text,bigint,text,text,text) to service_role;

create or replace function public.claim_commerce_subscription_reconciliation_jobs(p_batch_size integer default 5)
returns table(
  payment_attempt_id uuid,provider text,provider_reference text,amount_minor bigint,
  currency char(3),reconciliation_attempts integer,provider_environment text
)
language plpgsql security definer set search_path=''
as $function$
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the Commerce payment worker may claim subscription reconciliation jobs' using errcode='42501';
  end if;
  return query
  with due as (
    select pa.id from public.commerce_subscription_payment_attempts pa
    where pa.status in ('pending','failed') and pa.reconciliation_status='pending'
      and pa.next_reconciliation_at<=now()
    order by pa.next_reconciliation_at,pa.created_at
    for update skip locked limit greatest(1,least(coalesce(p_batch_size,5),20))
  ), claimed as (
    update public.commerce_subscription_payment_attempts pa set
      reconciliation_attempts=pa.reconciliation_attempts+1,
      last_reconciled_at=now(),
      next_reconciliation_at=case when pa.reconciliation_attempts+1>=12 then null
        else now()+make_interval(secs=>least(3600,(120*power(2,least(pa.reconciliation_attempts,5)))::integer)) end,
      reconciliation_status=case when pa.reconciliation_attempts+1>=12 then 'manual_review' else 'pending' end,
      updated_at=now()
    from due where pa.id=due.id
    returning pa.id,pa.provider,pa.provider_reference,pa.amount_minor,pa.currency,pa.reconciliation_attempts,pa.provider_environment
  )
  select c.id,c.provider,c.provider_reference,c.amount_minor,c.currency,c.reconciliation_attempts,c.provider_environment
  from claimed c;
end;
$function$;
revoke all on function public.claim_commerce_subscription_reconciliation_jobs(integer) from public,anon,authenticated;
grant execute on function public.claim_commerce_subscription_reconciliation_jobs(integer) to service_role;

create or replace function public.record_commerce_subscription_reconciliation_error(p_payment_attempt_id uuid,p_error text)
returns boolean language plpgsql security definer set search_path=''
as $function$
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the Commerce payment worker may update subscription reconciliation' using errcode='42501';
  end if;
  update public.commerce_subscription_payment_attempts
  set last_reconciliation_error=left(coalesce(p_error,'Reconciliation failed'),500),updated_at=now()
  where id=p_payment_attempt_id and reconciliation_status in ('pending','manual_review');
  return found;
end;
$function$;
revoke all on function public.record_commerce_subscription_reconciliation_error(uuid,text) from public,anon,authenticated;
grant execute on function public.record_commerce_subscription_reconciliation_error(uuid,text) to service_role;

create or replace function public.expire_commerce_subscription_lifecycle(p_as_of timestamptz default now())
returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
  v_expired_trials integer:=0;
  v_expired_grace integer:=0;
  v_renewals_due integer:=0;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the Commerce lifecycle worker may run subscription transitions' using errcode='42501';
  end if;

  insert into public.commerce_billing_notifications(workspace_id,notification_key,notification_type,title,message,scheduled_at)
  select s.workspace_id,'trial-reminder:'||s.id||':'||d.day_offset,'trial_reminder',
    'Your free trial is ending',
    'Your '||initcap(s.plan_code)||' trial ends in '||d.day_offset||' day(s). No automatic charge will be made; choose a paid plan to continue using paid features.',
    p_as_of
  from public.commerce_subscriptions s
  cross join (values(7),(3),(1)) as d(day_offset)
  where s.status='trialing' and s.trial_ends_at > p_as_of
    and s.trial_ends_at <= p_as_of + make_interval(days=>d.day_offset)
    and s.trial_ends_at > p_as_of + make_interval(days=>d.day_offset-1)
  on conflict(workspace_id,notification_key) do nothing;

  with expired as (
    update public.commerce_subscriptions s
    set plan_code='free',status='free',billing_interval='monthly',
      current_period_start=null,current_period_end=null,trial_started_at=null,trial_ends_at=null,
      grace_started_at=null,grace_ends_at=null,cancel_at_period_end=false,updated_at=p_as_of
    where s.status='trialing' and s.trial_ends_at<=p_as_of
    returning s.workspace_id,s.id
  )
  insert into public.commerce_billing_notifications(workspace_id,notification_key,notification_type,title,message,scheduled_at)
  select workspace_id,'trial-expired:'||id,'trial_expired','Your free trial has ended',
    'Your account has moved to the Free plan. Your stores, customers, orders and financial history have not been deleted.',
    p_as_of from expired
  on conflict(workspace_id,notification_key) do nothing;
  get diagnostics v_expired_trials = row_count;

  with expired as (
    update public.commerce_subscriptions s
    set status='suspended',updated_at=p_as_of
    from public.commerce_platform_settings settings
    where settings.singleton and settings.grace_period_policy_approved
      and s.status='past_due' and s.grace_ends_at is not null and s.grace_ends_at<=p_as_of
    returning s.workspace_id,s.id
  )
  insert into public.commerce_billing_notifications(workspace_id,notification_key,notification_type,title,message,scheduled_at)
  select workspace_id,'grace-expired:'||id,'grace_expired','Paid features are restricted',
    'The approved subscription grace period has ended. Your historical records remain available; complete payment to reactivate.',
    p_as_of from expired
  on conflict(workspace_id,notification_key) do nothing;
  get diagnostics v_expired_grace = row_count;

  insert into public.commerce_billing_notifications(workspace_id,notification_key,notification_type,title,message,scheduled_at)
  select s.workspace_id,'renewal-reminder:'||s.id||':'||d.day_offset,'renewal_reminder',
    'Subscription renewal approaching',
    'Your '||initcap(s.plan_code)||' subscription period ends in '||d.day_offset||' day(s). Review billing to renew; no payment will be taken without a new checkout.',
    p_as_of
  from public.commerce_subscriptions s
  cross join (values(7),(3),(1)) as d(day_offset)
  where s.status='active' and s.current_period_end is not null
    and s.current_period_end > p_as_of::date
    and s.current_period_end <= (p_as_of::date + d.day_offset)
    and s.current_period_end > (p_as_of::date + d.day_offset - 1)
  on conflict(workspace_id,notification_key) do nothing;

  update public.commerce_subscriptions s set
    plan_code=case when s.cancel_at_period_end then 'free' else s.plan_code end,
    status=case when s.cancel_at_period_end then 'free' else 'past_due' end,
    current_period_start=case when s.cancel_at_period_end then null else s.current_period_start end,
    current_period_end=case when s.cancel_at_period_end then null else s.current_period_end end,
    cancel_at_period_end=case when s.cancel_at_period_end then false else s.cancel_at_period_end end,
    cancelled_at=case when s.cancel_at_period_end then p_as_of else s.cancelled_at end,
    grace_started_at=coalesce(s.grace_started_at,p_as_of),
    grace_ends_at=case when settings.grace_period_policy_approved
      then coalesce(s.grace_ends_at,p_as_of+make_interval(days=>settings.grace_period_days))
      else null end,
    updated_at=p_as_of
  from public.commerce_platform_settings settings
  where settings.singleton and s.status='active' and s.current_period_end<p_as_of::date;
  get diagnostics v_renewals_due = row_count;

  return jsonb_build_object('trials_downgraded_to_free',v_expired_trials,
    'subscriptions_suspended_after_approved_grace',v_expired_grace,
    'renewals_past_due',v_renewals_due);
end;
$function$;
revoke all on function public.expire_commerce_subscription_lifecycle(timestamptz) from public,anon,authenticated;
grant execute on function public.expire_commerce_subscription_lifecycle(timestamptz) to service_role;

create or replace function public.recognize_due_commerce_subscription_revenue(p_as_of date default current_date)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare
  v_schedule record;
  v_elapsed integer;
  v_duration integer;
  v_target bigint;
  v_delta bigint;
  v_count integer:=0;
  v_total bigint:=0;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the Commerce finance worker may recognize subscription revenue' using errcode='42501';
  end if;
  for v_schedule in
    select * from public.commerce_platform_revenue_schedules
    where completed_at is null and service_period_start<=p_as_of and recognized_minor<amount_minor
    order by service_period_start,id
    for update
  loop
    v_duration:=greatest(1,v_schedule.service_period_end-v_schedule.service_period_start+1);
    v_elapsed:=greatest(0,least(v_duration,p_as_of-v_schedule.service_period_start+1));
    v_target:=case when v_elapsed>=v_duration then v_schedule.amount_minor
      else floor(v_schedule.amount_minor::numeric*v_elapsed/v_duration)::bigint end;
    v_delta:=v_target-v_schedule.recognized_minor;
    if v_delta>0 then
      perform commerce_private.post_platform_journal_entry_internal(
        'subscription-recognition:'||v_schedule.id::text||':'||to_char(p_as_of,'YYYYMMDD'),
        'subscription_revenue_recognition',v_schedule.id,
        'Subscription revenue earned through '||to_char(p_as_of,'DD Mon YYYY'),
        v_schedule.currency,
        jsonb_build_array(
          jsonb_build_object('account_code','2000','debit_minor',v_delta,'credit_minor',0,'description','Release earned portion of deferred subscription revenue'),
          jsonb_build_object('account_code','4000','debit_minor',0,'credit_minor',v_delta,'description','Subscription revenue recognized over service period')
        ),null
      );
      update public.commerce_platform_revenue_schedules
      set recognized_minor=v_target,completed_at=case when v_target=amount_minor then now() else null end
      where id=v_schedule.id;
      v_count:=v_count+1;v_total:=v_total+v_delta;
    end if;
  end loop;
  return jsonb_build_object('schedules_updated',v_count,'revenue_recognized_minor',v_total,'as_of',p_as_of);
end;
$function$;
revoke all on function public.recognize_due_commerce_subscription_revenue(date) from public,anon,authenticated;
grant execute on function public.recognize_due_commerce_subscription_revenue(date) to service_role;

create or replace function public.record_commerce_marketplace_attribution(
  p_order_id uuid,
  p_store_id uuid,
  p_source_reference text,
  p_customer_session_reference text,
  p_token_nonce text,
  p_attributed_at timestamptz
)
returns uuid
language plpgsql security definer set search_path=''
as $function$
declare
  v_workspace_id uuid;
  v_attribution_id uuid;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Marketplace attribution must be recorded by a trusted Commerce server' using errcode='42501';
  end if;
  if p_order_id is null or p_store_id is null
    or p_source_reference is null or char_length(p_source_reference) not between 8 and 180
    or p_token_nonce is null or char_length(p_token_nonce) not between 16 and 180
    or p_attributed_at is null or p_attributed_at>now()+interval '2 minutes'
    or p_attributed_at<now()-interval '7 days' then
    raise exception 'Marketplace attribution token is invalid or expired' using errcode='22023';
  end if;
  select o.workspace_id into v_workspace_id
  from public.commerce_orders o
  join public.commerce_stores s on s.id=p_store_id and s.workspace_id=o.workspace_id
  where o.id=p_order_id
  for update of o;
  if v_workspace_id is null then raise exception 'Order and attributed store do not match' using errcode='23503'; end if;
  insert into public.commerce_marketplace_attributions(
    workspace_id,store_id,order_id,acquisition_channel,source_reference,
    customer_session_reference,attribution_token_nonce,attributed_at,policy_version
  ) values(
    v_workspace_id,p_store_id,p_order_id,'commerce_marketplace',p_source_reference,
    nullif(p_customer_session_reference,''),p_token_nonce,p_attributed_at,1
  ) on conflict(order_id) do nothing
  returning id into v_attribution_id;
  if v_attribution_id is null then
    select id into v_attribution_id from public.commerce_marketplace_attributions where order_id=p_order_id;
  end if;
  return v_attribution_id;
end;
$function$;
revoke all on function public.record_commerce_marketplace_attribution(uuid,uuid,text,text,text,timestamptz)
from public,anon,authenticated;
grant execute on function public.record_commerce_marketplace_attribution(uuid,uuid,text,text,text,timestamptz) to service_role;

create or replace function commerce_private.assess_marketplace_commission_for_order()
returns trigger
language plpgsql security definer set search_path=''
as $function$
declare
  v_order public.commerce_orders%rowtype;
  v_attribution public.commerce_marketplace_attributions%rowtype;
  v_settings public.commerce_platform_settings%rowtype;
  v_commission_id uuid;
  v_commission bigint;
begin
  if new.payment_status<>'paid' or (tg_op='UPDATE' and old.payment_status='paid') then return new; end if;
  if not exists(select 1 from public.commerce_payment_attempts pa
    where pa.workspace_id=new.workspace_id and pa.order_id=new.id and pa.status='succeeded') then
    return new;
  end if;
  select * into v_attribution from public.commerce_marketplace_attributions
  where order_id=new.id and workspace_id=new.workspace_id;
  if not found then return new; end if;
  select * into v_settings from public.commerce_platform_settings where singleton;
  -- commerce_orders.subtotal_minor is the order's merchandise subtotal. The order model
  -- currently has no separate discount/tax columns; future discount support must write
  -- a post-discount merchandise subtotal before this trigger is enabled for that flow.
  if new.subtotal_minor<=0 then return new; end if;
  v_commission:=floor(new.subtotal_minor::numeric*v_settings.commission_rate_basis_points/10000)::bigint;
  if v_commission<=0 then return new; end if;
  insert into public.commerce_marketplace_commissions(
    workspace_id,order_id,attribution_id,currency,eligible_merchandise_minor,
    rate_basis_points,commission_minor,policy_version,status
  ) values(
    new.workspace_id,new.id,v_attribution.id,new.currency,new.subtotal_minor,
    v_settings.commission_rate_basis_points,v_commission,v_settings.commission_policy_version,'earned'
  ) on conflict(order_id) do nothing
  returning id into v_commission_id;
  if v_commission_id is not null then
    perform commerce_private.post_platform_journal_entry_internal(
      'marketplace-commission:'||v_commission_id::text,'marketplace_commission',v_commission_id,
      'Marketplace commission for order '||new.order_number,new.currency,
      jsonb_build_array(
        jsonb_build_object('account_code','1100','debit_minor',v_commission,'credit_minor',0,'description','Marketplace commission receivable'),
        jsonb_build_object('account_code','4100','debit_minor',0,'credit_minor',v_commission,'description','Marketplace commission revenue')
      ),null
    );
  end if;
  return new;
end;
$function$;
revoke all on function commerce_private.assess_marketplace_commission_for_order() from public,anon,authenticated,service_role;
drop trigger if exists commerce_assess_marketplace_commission on public.commerce_orders;
create trigger commerce_assess_marketplace_commission
after insert or update of payment_status on public.commerce_orders
for each row execute function commerce_private.assess_marketplace_commission_for_order();

create or replace function public.record_commerce_marketplace_commission_refund(
  p_refund_id uuid,
  p_refunded_merchandise_minor bigint,
  p_reason text
)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare
  v_refund public.commerce_refund_requests%rowtype;
  v_commission public.commerce_marketplace_commissions%rowtype;
  v_already_refunded bigint;
  v_adjustment bigint;
  v_adjustment_id uuid;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the verified refund worker may adjust marketplace commission' using errcode='42501';
  end if;
  if p_refunded_merchandise_minor is null or p_refunded_merchandise_minor<=0
    or p_reason is null or char_length(btrim(p_reason)) not between 3 and 300 then
    raise exception 'A verified merchandise refund amount and reason are required' using errcode='22023';
  end if;
  select * into v_refund from public.commerce_refund_requests
  where id=p_refund_id and status='succeeded';
  if not found then raise exception 'Only provider-verified successful refunds may adjust commission' using errcode='23514'; end if;
  select * into v_commission from public.commerce_marketplace_commissions
  where order_id=v_refund.order_id and workspace_id=v_refund.workspace_id
  for update;
  if not found then return null; end if;
  if v_refund.currency<>v_commission.currency then raise exception 'Refund currency mismatch' using errcode='23514'; end if;
  if p_refunded_merchandise_minor>v_refund.amount_minor then
    raise exception 'Commissionable merchandise refund cannot exceed the provider-verified refund amount' using errcode='23514';
  end if;
  select coalesce(sum(refunded_merchandise_minor),0) into v_already_refunded
  from public.commerce_commission_adjustments where commission_id=v_commission.id;
  if p_refunded_merchandise_minor>v_commission.eligible_merchandise_minor-v_already_refunded then
    raise exception 'Refund exceeds the remaining commissionable merchandise amount' using errcode='23514';
  end if;
  v_adjustment:=case
    when p_refunded_merchandise_minor=v_commission.eligible_merchandise_minor-v_already_refunded
      then v_commission.commission_minor-coalesce((select sum(commission_adjustment_minor) from public.commerce_commission_adjustments where commission_id=v_commission.id),0)
    else floor(v_commission.commission_minor::numeric*p_refunded_merchandise_minor/v_commission.eligible_merchandise_minor)::bigint
  end;
  if v_adjustment<=0 then return null; end if;
  insert into public.commerce_commission_adjustments(
    workspace_id,commission_id,refund_id,refunded_merchandise_minor,commission_adjustment_minor,currency,reason
  ) values(
    v_commission.workspace_id,v_commission.id,p_refund_id,p_refunded_merchandise_minor,v_adjustment,
    v_commission.currency,btrim(p_reason)
  ) on conflict(refund_id) do nothing
  returning id into v_adjustment_id;
  if v_adjustment_id is null then
    select id into v_adjustment_id from public.commerce_commission_adjustments where refund_id=p_refund_id;
    return v_adjustment_id;
  end if;
  perform commerce_private.post_platform_journal_entry_internal(
    'marketplace-commission-refund:'||v_adjustment_id::text,'marketplace_commission_refund',v_adjustment_id,
    'Marketplace commission reversal for refund '||v_refund.id,v_commission.currency,
    jsonb_build_array(
      jsonb_build_object('account_code','4100','debit_minor',v_adjustment,'credit_minor',0,'description','Reverse earned marketplace commission'),
      jsonb_build_object('account_code','1100','debit_minor',0,'credit_minor',v_adjustment,'description','Reduce marketplace commission receivable')
    ),null
  );
  update public.commerce_marketplace_commissions set
    status=case when (
      select coalesce(sum(commission_adjustment_minor),0) from public.commerce_commission_adjustments where commission_id=v_commission.id
    )>=commission_minor then 'fully_reversed' else 'partially_adjusted' end,
    updated_at=now()
  where id=v_commission.id;
  return v_adjustment_id;
end;
$function$;
revoke all on function public.record_commerce_marketplace_commission_refund(uuid,bigint,text) from public,anon,authenticated;
grant execute on function public.record_commerce_marketplace_commission_refund(uuid,bigint,text) to service_role;

create or replace function public.create_commerce_merchant_settlement_statement(
  p_workspace_id uuid,p_period_start date,p_period_end date
)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_currency char(3);
  v_gmv bigint;
  v_commission bigint;
  v_refunds bigint;
  v_adjustments bigint;
  v_id uuid;
begin
  if v_actor is null or not exists(select 1 from public.commerce_workspace_members wm
    where wm.workspace_id=p_workspace_id and wm.user_id=v_actor and wm.role in ('owner','admin','finance_manager','accountant')) then
    raise exception 'Not permitted to create merchant settlement statements' using errcode='42501';
  end if;
  if p_period_start is null or p_period_end is null or p_period_end<p_period_start or p_period_end-p_period_start>366 then
    raise exception 'Settlement statement period is invalid' using errcode='22023';
  end if;
  select default_currency into v_currency from public.commerce_workspaces where id=p_workspace_id;
  if v_currency is null then raise exception 'Workspace not found' using errcode='23503'; end if;
  select coalesce(sum(c.eligible_merchandise_minor),0),coalesce(sum(c.commission_minor),0)
  into v_gmv,v_commission
  from public.commerce_marketplace_commissions c
  where c.workspace_id=p_workspace_id and c.currency=v_currency
      and c.created_at::date between p_period_start and p_period_end;
  select coalesce(sum(a.refunded_merchandise_minor),0),coalesce(sum(a.commission_adjustment_minor),0)
  into v_refunds,v_adjustments
  from public.commerce_commission_adjustments a
  join public.commerce_marketplace_commissions c on c.id=a.commission_id
  where c.workspace_id=p_workspace_id and c.currency=v_currency and a.currency=v_currency
      and a.created_at::date between p_period_start and p_period_end;
  insert into public.commerce_merchant_settlements(
    workspace_id,period_start,period_end,currency,eligible_marketplace_gmv_minor,
    commission_minor,refunded_merchandise_minor,commission_adjustments_minor,merchant_proceeds_minor,status
  ) values(
    p_workspace_id,p_period_start,p_period_end,v_currency,v_gmv,v_commission,v_refunds,v_adjustments,
    greatest(0,v_gmv-v_refunds-v_commission+v_adjustments),'statement_ready'
  ) on conflict(workspace_id,period_start,period_end) do update set
    eligible_marketplace_gmv_minor=excluded.eligible_marketplace_gmv_minor,
    commission_minor=excluded.commission_minor,
    refunded_merchandise_minor=excluded.refunded_merchandise_minor,
    commission_adjustments_minor=excluded.commission_adjustments_minor,
    merchant_proceeds_minor=excluded.merchant_proceeds_minor
  returning id into v_id;
  insert into public.commerce_financial_audit_events(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(p_workspace_id,v_actor,'merchant_settlement.statement_created','merchant_settlement',v_id,
    jsonb_build_object('period_start',p_period_start,'period_end',p_period_end));
  return v_id;
end;
$function$;
revoke all on function public.create_commerce_merchant_settlement_statement(uuid,date,date) from public,anon;
grant execute on function public.create_commerce_merchant_settlement_statement(uuid,date,date) to authenticated;

create or replace function public.record_commerce_platform_usage(
  p_idempotency_key text,p_workspace_id uuid,p_user_id uuid,p_feature_key text,
  p_usage_units bigint,p_input_tokens bigint,p_output_tokens bigint,p_cost_minor bigint,p_currency text
)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare v_id uuid;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Usage metering must be written by a trusted Commerce server' using errcode='42501';
  end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 200
    or p_workspace_id is null or p_feature_key is null or char_length(p_feature_key) not between 2 and 80
    or p_usage_units is null or p_usage_units<=0
    or coalesce(p_input_tokens,0)<0 or coalesce(p_output_tokens,0)<0 or coalesce(p_cost_minor,0)<0
    or p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$' then
    raise exception 'Invalid usage event' using errcode='22023';
  end if;
  insert into public.commerce_platform_usage_events(
    idempotency_key,workspace_id,user_id,feature_key,usage_units,input_tokens,output_tokens,cost_minor,currency
  ) values(
    p_idempotency_key,p_workspace_id,p_user_id,p_feature_key,p_usage_units,
    coalesce(p_input_tokens,0),coalesce(p_output_tokens,0),coalesce(p_cost_minor,0),upper(btrim(p_currency))
  ) on conflict(idempotency_key) do nothing returning id into v_id;
  if v_id is null then select id into v_id from public.commerce_platform_usage_events where idempotency_key=p_idempotency_key; end if;
  if p_cost_minor>0 then
    perform commerce_private.post_platform_journal_entry_internal(
      'usage-cost:'||v_id::text,'usage_cost',v_id,'Metered platform usage cost',upper(btrim(p_currency)),
      jsonb_build_array(
        jsonb_build_object('account_code',case when p_feature_key like 'ai_%' then '5100' else '5300' end,'debit_minor',p_cost_minor,'credit_minor',0,'description','Cost attributed to metered usage'),
        jsonb_build_object('account_code','1000','debit_minor',0,'credit_minor',p_cost_minor,'description','Provider clearing or accrued usage cost')
      ),null
    );
  end if;
  return v_id;
end;
$function$;
revoke all on function public.record_commerce_platform_usage(text,uuid,uuid,text,bigint,bigint,bigint,bigint,text) from public,anon,authenticated;
grant execute on function public.record_commerce_platform_usage(text,uuid,uuid,text,bigint,bigint,bigint,bigint,text) to service_role;

create or replace function public.record_commerce_platform_service_revenue(
  p_idempotency_key text,p_workspace_id uuid,p_service_type text,p_description text,
  p_revenue_minor bigint,p_direct_cost_minor bigint,p_currency text
)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare v_id uuid; v_entry uuid;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Service revenue must be recorded by a trusted Commerce server' using errcode='42501';
  end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 200
    or p_service_type not in ('ai_usage','logistics','supplier','dropshipping','premium_feature','enterprise','integration','other')
    or p_description is null or char_length(btrim(p_description)) not between 2 and 240
    or coalesce(p_revenue_minor,0)<0 or coalesce(p_direct_cost_minor,0)<0
    or coalesce(p_revenue_minor,0)=0 and coalesce(p_direct_cost_minor,0)=0
    or p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$' then
    raise exception 'Invalid service revenue record' using errcode='22023';
  end if;
  insert into public.commerce_service_revenue(
    idempotency_key,workspace_id,service_type,description,revenue_minor,direct_cost_minor,currency,journal_entry_id
  ) values(p_idempotency_key,p_workspace_id,p_service_type,btrim(p_description),p_revenue_minor,p_direct_cost_minor,
    upper(btrim(p_currency)),null)
  on conflict(idempotency_key) do nothing returning id into v_id;
  if v_id is null then select id into v_id from public.commerce_service_revenue where idempotency_key=p_idempotency_key; return v_id; end if;
  v_entry:=commerce_private.post_platform_journal_entry_internal(
    'service-revenue:'||v_id::text,'service_revenue',v_id,btrim(p_description),upper(btrim(p_currency)),
    case when p_revenue_minor>0 and p_direct_cost_minor>0 then jsonb_build_array(
      jsonb_build_object('account_code','1000','debit_minor',p_revenue_minor,'credit_minor',0,'description','Provider clearing from service transaction'),
      jsonb_build_object('account_code','4200','debit_minor',0,'credit_minor',p_revenue_minor,'description','Additional service revenue'),
      jsonb_build_object('account_code','5200','debit_minor',p_direct_cost_minor,'credit_minor',0,'description','Direct logistics or supplier service cost'),
      jsonb_build_object('account_code','1000','debit_minor',0,'credit_minor',p_direct_cost_minor,'description','Provider clearing for direct service cost')
    ) when p_revenue_minor>0 then jsonb_build_array(
      jsonb_build_object('account_code','1000','debit_minor',p_revenue_minor,'credit_minor',0,'description','Provider clearing'),
      jsonb_build_object('account_code','4200','debit_minor',0,'credit_minor',p_revenue_minor,'description','Additional service revenue')
    ) else jsonb_build_array(
      jsonb_build_object('account_code','5200','debit_minor',p_direct_cost_minor,'credit_minor',0,'description','Direct service cost'),
      jsonb_build_object('account_code','1000','debit_minor',0,'credit_minor',p_direct_cost_minor,'description','Provider clearing or accrued cost')
    ) end,null
  );
  update public.commerce_service_revenue set journal_entry_id=v_entry where id=v_id;
  return v_id;
end;
$function$;
revoke all on function public.record_commerce_platform_service_revenue(text,uuid,text,text,bigint,bigint,text) from public,anon,authenticated;
grant execute on function public.record_commerce_platform_service_revenue(text,uuid,text,text,bigint,bigint,text) to service_role;

create or replace function public.record_commerce_platform_expense(
  p_idempotency_key text,p_expense_date date,p_category text,p_vendor text,
  p_description text,p_amount_minor bigint,p_currency text,p_external_reference text
)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare v_id uuid; v_entry uuid; v_account text;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Platform expenses must be recorded by an authorized platform service' using errcode='42501';
  end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 200
    or p_category not in ('provider_fees','ai_inference','logistics','infrastructure','marketing','engineering','customer_support','security_compliance','administration')
    or p_description is null or char_length(btrim(p_description)) not between 2 and 240
    or p_amount_minor is null or p_amount_minor<=0
    or p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$' then
    raise exception 'Invalid platform expense' using errcode='22023';
  end if;
  v_account:=case p_category
    when 'provider_fees' then '5000' when 'ai_inference' then '5100'
    when 'logistics' then '5200' when 'infrastructure' then '5300'
    when 'marketing' then '5400' when 'engineering' then '5500'
    when 'customer_support' then '5600' else '5700' end;
  insert into public.commerce_platform_expenses(
    expense_date,category,vendor,description,amount_minor,currency,journal_entry_id,idempotency_key,external_reference
  ) values(
    coalesce(p_expense_date,current_date),p_category,nullif(btrim(p_vendor),''),btrim(p_description),
    p_amount_minor,upper(btrim(p_currency)),null,p_idempotency_key,nullif(btrim(p_external_reference),'')
  ) on conflict(idempotency_key) do nothing returning id into v_id;
  if v_id is null then
    select id into v_id from public.commerce_platform_expenses where idempotency_key=p_idempotency_key;
    return v_id;
  end if;
  v_entry:=commerce_private.post_platform_journal_entry_internal(
    'platform-expense:'||v_id::text,'platform_expense',v_id,btrim(p_description),upper(btrim(p_currency)),
    jsonb_build_array(
      jsonb_build_object('account_code',v_account,'debit_minor',p_amount_minor,'credit_minor',0,'description',btrim(p_description)),
      jsonb_build_object('account_code','1000','debit_minor',0,'credit_minor',p_amount_minor,'description','Provider clearing or cash payment')
    ),null
  );
  update public.commerce_platform_expenses set journal_entry_id=v_entry where id=v_id;
  return v_id;
end;
$function$;
revoke all on function public.record_commerce_platform_expense(text,date,text,text,text,bigint,text,text) from public,anon,authenticated;
grant execute on function public.record_commerce_platform_expense(text,date,text,text,text,bigint,text,text) to service_role;

create or replace function public.record_commerce_provider_reconciliation(
  p_provider text,p_environment text,p_statement_reference text,p_currency text,
  p_expected_minor bigint,p_reported_minor bigint,p_provider_fees_minor bigint,p_evidence_reference text
)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare v_id uuid;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Provider reconciliation must be recorded by a trusted finance process' using errcode='42501';
  end if;
  if p_provider not in ('paystack','flutterwave') or p_environment not in ('sandbox','production')
    or p_statement_reference is null or char_length(p_statement_reference) not between 3 and 180
    or p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$'
    or p_expected_minor is null or p_reported_minor is null or coalesce(p_provider_fees_minor,0)<0 then
    raise exception 'Invalid provider reconciliation statement' using errcode='22023';
  end if;
  insert into public.commerce_provider_reconciliations(
    provider,provider_environment,statement_reference,currency,expected_minor,reported_minor,
    provider_fees_minor,status,evidence_reference
  ) values(p_provider,p_environment,p_statement_reference,upper(btrim(p_currency)),
    p_expected_minor,p_reported_minor,coalesce(p_provider_fees_minor,0),
    case when p_expected_minor=p_reported_minor then 'matched' else 'needs_review' end,
    nullif(btrim(p_evidence_reference),''))
  on conflict(provider,provider_environment,statement_reference) do update set
    expected_minor=excluded.expected_minor,reported_minor=excluded.reported_minor,
    provider_fees_minor=excluded.provider_fees_minor,status=excluded.status,
    evidence_reference=excluded.evidence_reference
  returning id into v_id;
  if coalesce(p_provider_fees_minor,0)>0 then
    perform commerce_private.post_platform_journal_entry_internal(
      'provider-fee:'||v_id::text,'provider_fee',v_id,'Provider fees for statement '||p_statement_reference,
      upper(btrim(p_currency)),
      jsonb_build_array(
        jsonb_build_object('account_code','5000','debit_minor',p_provider_fees_minor,'credit_minor',0,'description','Payment processing fees'),
        jsonb_build_object('account_code','1000','debit_minor',0,'credit_minor',p_provider_fees_minor,'description','Provider clearing')
      ),null
    );
  end if;
  return v_id;
end;
$function$;
revoke all on function public.record_commerce_provider_reconciliation(text,text,text,text,bigint,bigint,bigint,text) from public,anon,authenticated;
grant execute on function public.record_commerce_provider_reconciliation(text,text,text,text,bigint,bigint,bigint,text) to service_role;

create or replace function public.get_commerce_platform_financial_summary()
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare
  v_revenue jsonb;
  v_expenses jsonb;
  v_subscriptions jsonb;
  v_marketplace jsonb;
  v_cash bigint;
  v_revenue_total bigint;
  v_expense_total bigint;
  v_paid_count bigint;
  v_mrr numeric;
  v_gmv bigint;
  v_commission bigint;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Platform financial information is restricted to authorized platform finance services' using errcode='42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'account_code',a.account_code,'account_name',a.account_name,'account_type',a.account_type,
    'balance_minor',case when a.normal_balance='debit' then coalesce(t.debits,0)-coalesce(t.credits,0)
      else coalesce(t.credits,0)-coalesce(t.debits,0) end
  ) order by a.account_code),'[]'::jsonb)
  into v_revenue
  from public.commerce_platform_accounts a
  left join lateral (
    select sum(l.debit_minor)::bigint as debits,sum(l.credit_minor)::bigint as credits
    from public.commerce_platform_journal_lines l
    join public.commerce_platform_journal_entries e on e.id=l.journal_entry_id
    where l.account_code=a.account_code and e.currency='NGN'
  ) t on true
  where a.is_active;
  select coalesce(sum(l.credit_minor-l.debit_minor),0)::bigint into v_revenue_total
  from public.commerce_platform_journal_lines l
  join public.commerce_platform_journal_entries e on e.id=l.journal_entry_id
  join public.commerce_platform_accounts a on a.account_code=l.account_code
  where a.account_type='revenue' and e.currency='NGN';
  select coalesce(sum(l.debit_minor-l.credit_minor),0)::bigint into v_expense_total
  from public.commerce_platform_journal_lines l
  join public.commerce_platform_journal_entries e on e.id=l.journal_entry_id
  join public.commerce_platform_accounts a on a.account_code=l.account_code
  where a.account_type='expense' and e.currency='NGN';
  select coalesce(jsonb_agg(jsonb_build_object(
    'category',a.account_name,'amount_minor',coalesce(t.amount_minor,0)
  ) order by a.account_code),'[]'::jsonb)
  into v_expenses
  from public.commerce_platform_accounts a
  left join lateral (
    select sum(l.debit_minor-l.credit_minor)::bigint as amount_minor
    from public.commerce_platform_journal_lines l
    join public.commerce_platform_journal_entries e on e.id=l.journal_entry_id
    where l.account_code=a.account_code and e.currency='NGN'
  ) t on true
  where a.account_type='expense' and a.is_active;
  select coalesce(sum(l.debit_minor-l.credit_minor),0)::bigint into v_cash
  from public.commerce_platform_journal_lines l
  join public.commerce_platform_journal_entries e on e.id=l.journal_entry_id
  where l.account_code='1000' and e.currency='NGN';
  select count(*) into v_paid_count from public.commerce_subscriptions
  where (status='active' or (status='past_due' and grace_ends_at is not null and grace_ends_at>=now()))
    and plan_code<>'free';
  select coalesce(sum(case when s.billing_interval='annual' then p.annual_price_minor/12.0 else p.monthly_price_minor end),0)
  into v_mrr
  from public.commerce_subscriptions s
  join public.commerce_subscription_plans p on p.plan_code=s.plan_code
  where (s.status='active' or (s.status='past_due' and s.grace_ends_at is not null and s.grace_ends_at>=now()))
    and s.plan_code<>'free';
  select coalesce(sum(c.eligible_merchandise_minor),0),coalesce(sum(c.commission_minor),0)
  into v_gmv,v_commission
  from public.commerce_marketplace_commissions c
  where c.created_at>=date_trunc('month',now()) and c.currency='NGN';
  v_subscriptions:=jsonb_build_object(
    'active_paying_merchants',v_paid_count,
    'free_merchants',(select count(*) from public.commerce_subscriptions where status='free'),
    'trial_merchants',(select count(*) from public.commerce_subscriptions where status='trialing'),
    'past_due_merchants',(select count(*) from public.commerce_subscriptions where status='past_due'),
    'suspended_merchants',(select count(*) from public.commerce_subscriptions where status='suspended'),
    'mrr_minor',round(v_mrr)::bigint,'arr_minor',round(v_mrr*12)::bigint
  );
  v_marketplace:=jsonb_build_object(
    'month_to_date_eligible_gmv_minor',v_gmv,
    'month_to_date_commission_assessed_minor',v_commission,
    'commission_rate_basis_points',(select commission_rate_basis_points from public.commerce_platform_settings where singleton),
    'commission_basis_policy',(select commission_basis_policy from public.commerce_platform_settings where singleton)
  );
  return jsonb_build_object(
    'currency','NGN','accounts',v_revenue,
    'recognized_platform_revenue_minor',v_revenue_total,
    'expenses_by_category',v_expenses,
    'recorded_platform_expenses_minor',v_expense_total,
    'gross_profit_minor',v_revenue_total-coalesce((
      select sum(l.debit_minor-l.credit_minor) from public.commerce_platform_journal_lines l
      where l.account_code in ('5000','5100','5200') and exists(select 1 from public.commerce_platform_journal_entries e where e.id=l.journal_entry_id and e.currency='NGN')
    ),0),
    'operating_profit_minor',v_revenue_total-v_expense_total,
    'operating_margin_basis_points',case when v_revenue_total>0
      then round((v_revenue_total-v_expense_total)::numeric*10000/v_revenue_total)::bigint else null end,
    'processor_clearing_ledger_balance_minor',v_cash,
    'subscriptions',v_subscriptions,'marketplace',v_marketplace,
    'cash_runway_months',null,
    'cac_minor',null,
    'ltv_cac_ratio',null,
    'generated_at',now()
  );
end;
$function$;
revoke all on function public.get_commerce_platform_financial_summary() from public,anon,authenticated;
grant execute on function public.get_commerce_platform_financial_summary() to service_role;

-- The platform ledger is append-only. Operational adjustments must use new journal entries.
create or replace function commerce_private.audit_platform_financial_change()
returns trigger language plpgsql security definer set search_path=''
as $function$
begin
  raise exception 'Platform financial audit records are append-only' using errcode='55000';
end;
$function$;
revoke all on function commerce_private.audit_platform_financial_change() from public,anon,authenticated,service_role;
drop trigger if exists commerce_platform_financial_audit_immutable on public.commerce_financial_audit_events;
create trigger commerce_platform_financial_audit_immutable
before update or delete on public.commerce_financial_audit_events
for each row execute function commerce_private.audit_platform_financial_change();

comment on table public.commerce_platform_journal_entries is
  'Commerce company ledger, separate from merchant workspace books; posted entries are immutable.';
comment on table public.commerce_marketplace_commissions is
  '2 percent server-attributed marketplace commissions, assessed only after verified paid orders.';
comment on table public.commerce_merchant_settlements is
  'Auditable settlement statements; a statement does not imply Commerce is licensed to hold customer or merchant funds.';
comment on column public.commerce_merchant_settlements.payout_state is
  'Statement-only by default. Provider payout is unavailable until merchant payee onboarding, transfer credentials and provider verification are implemented.';
comment on table public.commerce_platform_revenue_schedules is
  'Subscription cash receipts deferred and recognized over the associated service period.';
comment on column public.commerce_platform_settings.grace_period_days is
  'Null until the proposed seven-day grace policy receives explicit commercial approval.';
