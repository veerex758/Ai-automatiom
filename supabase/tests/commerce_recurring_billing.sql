-- Recurring subscription regression: provider webhooks are only processed after
-- signed ingestion and provider transaction verification by the application worker.
-- This SQL suite verifies the trusted database hand-off, accounting and idempotency.
begin;

insert into auth.users(
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values (
  'c1100000-0000-4000-8000-000000000001','authenticated','authenticated',
  'recurring-billing-ci@example.invalid','',now(),
  '{"provider":"email","providers":["email"]}','{}',now(),now()
) on conflict(id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values (
  'c1100000-0000-4000-8000-000000000101',
  'Recurring Billing CI','recurring-billing-ci',
  'c1100000-0000-4000-8000-000000000001','NGN'
) on conflict(id) do nothing;

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values (
  'c1100000-0000-4000-8000-000000000101',
  'c1100000-0000-4000-8000-000000000001','owner'
) on conflict(workspace_id,user_id) do nothing;

insert into public.commerce_subscriptions(
  workspace_id,plan_code,status,billing_interval,currency,
  current_period_start,current_period_end,cancel_at_period_end
) values (
  'c1100000-0000-4000-8000-000000000101',
  'starter','active','monthly','NGN',current_date-interval '1 month',
  current_date-1,false
)
on conflict(workspace_id) do update set
  plan_code=excluded.plan_code,status=excluded.status,
  billing_interval=excluded.billing_interval,currency=excluded.currency,
  current_period_start=excluded.current_period_start,
  current_period_end=excluded.current_period_end,
  cancel_at_period_end=false;

set local role service_role;

do $test$
declare
  v_workspace uuid:='c1100000-0000-4000-8000-000000000101';
  v_subscription uuid;
  v_plan uuid;
  v_contract uuid;
  v_event jsonb;
  v_duplicate jsonb;
  v_processed jsonb;
  v_failed jsonb;
  v_invoice uuid;
  v_attempt uuid;
  v_invoice_count integer;
  v_attempt_count integer;
  v_journal_count integer;
  v_debits bigint;
  v_credits bigint;
  v_state text;
  v_grace_end timestamptz;
  v_event_count integer;
begin
  select id into v_subscription from public.commerce_subscriptions where workspace_id=v_workspace;
  if v_subscription is null then raise exception 'Recurring billing fixture subscription was not created'; end if;

  insert into public.commerce_subscription_provider_plans(
    workspace_id,provider,provider_environment,plan_code,billing_interval,
    currency,amount_minor,provider_plan_id,status
  ) values (
    v_workspace,'paystack','sandbox','starter','monthly','NGN',750000,
    'PLN_CI_RECURRING_01','ready'
  ) returning id into v_plan;

  insert into public.commerce_subscription_provider_contracts(
    workspace_id,subscription_id,provider,provider_environment,
    provider_plan_id,provider_subscription_id,provider_customer_id,
    provider_customer_email,amount_minor,currency,status,next_payment_at
  ) values (
    v_workspace,v_subscription,'paystack','sandbox','PLN_CI_RECURRING_01',
    'SUB_CI_RECURRING_01','CUS_CI_RECURRING_01',
    'recurring-billing-ci@example.invalid',750000,'NGN','active',
    (current_date+interval '1 month')::timestamptz
  ) returning id into v_contract;

  v_event:=public.enqueue_commerce_subscription_webhook(
    'paystack',
    'recurring-ci-charge-success-001',
    'TRX_CI_RECURRING_001',
    'charge.success',
    'commerce_recurring_ci_reference_001',
    'succeeded',
    repeat('a',64),
    jsonb_build_object(
      'provider_environment','sandbox',
      'provider_plan_id','PLN_CI_RECURRING_01',
      'provider_subscription_id','SUB_CI_RECURRING_01',
      'provider_customer_id','CUS_CI_RECURRING_01',
      'provider_customer_email','recurring-billing-ci@example.invalid'
    )
  );
  if coalesce((v_event->>'queued')::boolean,false) is not true then
    raise exception 'Recurring success webhook was not durably queued';
  end if;

  v_processed:=public.process_commerce_recurring_subscription_charge_v1(
    'paystack','sandbox','recurring-ci-charge-success-001',repeat('a',64),
    'PLN_CI_RECURRING_01','SUB_CI_RECURRING_01','CUS_CI_RECURRING_01',
    'recurring-billing-ci@example.invalid',
    'commerce_recurring_ci_reference_001','TRX_CI_RECURRING_001',
    750000,'NGN',now(),(current_date+interval '1 month')::timestamptz
  );
  if coalesce((v_processed->>'processed')::boolean,false) is not true
    or coalesce((v_processed->>'duplicate')::boolean,true) is true then
    raise exception 'Verified recurring success did not process exactly once';
  end if;

  v_invoice:=(v_processed->>'invoice_id')::uuid;
  v_attempt:=(v_processed->>'payment_attempt_id')::uuid;
  if v_invoice is null or v_attempt is null then
    raise exception 'Recurring renewal did not create an invoice and payment attempt';
  end if;

  select status into v_state from public.commerce_billing_invoices where id=v_invoice;
  if v_state<>'paid' then raise exception 'Recurring invoice was not marked paid'; end if;
  select count(*) into v_invoice_count from public.commerce_billing_invoices
  where subscription_id=v_subscription and period_start=current_date;
  if v_invoice_count<>1 then raise exception 'Recurring period created more than one invoice'; end if;

  select count(*) into v_attempt_count from public.commerce_subscription_payment_attempts
  where id=v_attempt and status='succeeded' and reconciliation_status='resolved'
    and provider_transaction_id='TRX_CI_RECURRING_001';
  if v_attempt_count<>1 then raise exception 'Verified recurring payment attempt was not persisted'; end if;

  -- Company-wide journal tables are intentionally not directly readable by
  -- service_role. Their accounting evidence is checked below as the migration owner.

  select status,grace_ends_at into v_state,v_grace_end
  from public.commerce_subscriptions where id=v_subscription;
  if v_state<>'active' or v_grace_end is not null then
    raise exception 'Successful renewal did not restore active status or incorrectly applied an unapproved grace period';
  end if;

  v_duplicate:=public.enqueue_commerce_subscription_webhook(
    'paystack',
    'recurring-ci-charge-success-001',
    'TRX_CI_RECURRING_001',
    'charge.success',
    'commerce_recurring_ci_reference_001',
    'succeeded',
    repeat('a',64),
    jsonb_build_object(
      'provider_environment','sandbox',
      'provider_plan_id','PLN_CI_RECURRING_01',
      'provider_subscription_id','SUB_CI_RECURRING_01',
      'provider_customer_id','CUS_CI_RECURRING_01',
      'provider_customer_email','recurring-billing-ci@example.invalid'
    )
  );
  if coalesce((v_duplicate->>'duplicate')::boolean,false) is not true then
    raise exception 'Duplicate recurring webhook was not recognized';
  end if;

  v_processed:=public.process_commerce_recurring_subscription_charge_v1(
    'paystack','sandbox','recurring-ci-charge-success-001',repeat('a',64),
    'PLN_CI_RECURRING_01','SUB_CI_RECURRING_01','CUS_CI_RECURRING_01',
    'recurring-billing-ci@example.invalid',
    'commerce_recurring_ci_reference_001','TRX_CI_RECURRING_001',
    750000,'NGN',now(),(current_date+interval '1 month')::timestamptz
  );
  if coalesce((v_processed->>'duplicate')::boolean,false) is not true then
    raise exception 'Recurring success replay was not idempotent';
  end if;

  select count(*) into v_invoice_count from public.commerce_billing_invoices
  where subscription_id=v_subscription and period_start=current_date;
  select count(*) into v_attempt_count from public.commerce_subscription_payment_attempts
  where subscription_id=v_subscription and provider_transaction_id='TRX_CI_RECURRING_001';
  if v_invoice_count<>1 or v_attempt_count<>1 then
    raise exception 'Recurring webhook replay duplicated invoice or payment attempt';
  end if;

  perform public.enqueue_commerce_subscription_webhook(
    'paystack',
    'recurring-ci-charge-failed-001',
    'TRX_CI_RECURRING_002',
    'invoice.payment_failed',
    'commerce_recurring_ci_failure_001',
    'failed',
    repeat('b',64),
    jsonb_build_object(
      'provider_environment','sandbox',
      'provider_plan_id','PLN_CI_RECURRING_01',
      'provider_subscription_id','SUB_CI_RECURRING_01',
      'provider_customer_id','CUS_CI_RECURRING_01',
      'provider_customer_email','recurring-billing-ci@example.invalid'
    )
  );

  v_failed:=public.process_commerce_recurring_subscription_failure_v1(
    'paystack','sandbox','recurring-ci-charge-failed-001',repeat('b',64),
    'PLN_CI_RECURRING_01','SUB_CI_RECURRING_01',
    'CUS_CI_RECURRING_01','recurring-billing-ci@example.invalid',
    'provider_invoice_payment_failed'
  );
  if coalesce((v_failed->>'processed')::boolean,false) is not true
    or coalesce((v_failed->>'duplicate')::boolean,true) is true then
    raise exception 'Recurring payment failure was not processed exactly once';
  end if;

  select status,grace_ends_at into v_state,v_grace_end
  from public.commerce_subscriptions where id=v_subscription;
  if v_state<>'past_due' or v_grace_end is not null then
    raise exception 'Failed recurring charge did not set past_due without unapproved grace';
  end if;

  select count(*) into v_event_count
  from public.commerce_billing_notifications
  where workspace_id=v_workspace and notification_key='recurring-failed:recurring-ci-charge-failed-001';
  if v_event_count<>1 then raise exception 'Recurring payment failure notification was not stored'; end if;

  if not exists(
    select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='commerce_subscription_provider_contracts' and c.relrowsecurity
  ) or has_table_privilege('anon','public.commerce_subscription_provider_contracts','SELECT')
    or has_table_privilege('authenticated','public.commerce_subscription_provider_contracts','SELECT') then
    raise exception 'Provider contract table is not protected by RLS and service-only grants';
  end if;
  if has_function_privilege('anon',
    'public.process_commerce_recurring_subscription_charge_v1(text,text,text,text,text,text,text,text,text,text,bigint,text,timestamptz,timestamptz)',
    'EXECUTE')
    or not has_function_privilege('service_role',
    'public.process_commerce_recurring_subscription_charge_v1(text,text,text,text,text,text,text,text,text,text,bigint,text,timestamptz,timestamptz)',
    'EXECUTE') then
    raise exception 'Recurring charge processor grants are unsafe';
  end if;
  if exists(
    select 1 from information_schema.columns
    where table_schema='public' and table_name='commerce_subscription_provider_contracts'
      and column_name ~* '(card_number|cvv|cvc|authorization_code|email_token)'
  ) then
    raise exception 'Commerce provider contract table must not store reusable payment credentials';
  end if;
end;
$test$;

reset role;

-- Inspect service-only company journal and deferred-revenue tables as the
-- migration owner. Do not widen table grants for service-role test visibility.
do $accounting_assertion$
declare
  v_attempt uuid;
  v_journal_count integer;
  v_debits bigint;
  v_credits bigint;
begin
  select id into v_attempt from public.commerce_subscription_payment_attempts
  where provider='paystack' and provider_transaction_id='TRX_CI_RECURRING_001';
  if v_attempt is null then raise exception 'Recurring payment attempt is unavailable for accounting assertions'; end if;

  select count(*) into v_journal_count from public.commerce_platform_journal_entries
  where source_type='subscription_payment' and source_id=v_attempt;
  if v_journal_count<>1 then raise exception 'Recurring renewal did not create exactly one accounting journal'; end if;

  select coalesce(sum(l.debit_minor),0)::bigint,coalesce(sum(l.credit_minor),0)::bigint
  into v_debits,v_credits
  from public.commerce_platform_journal_lines l
  join public.commerce_platform_journal_entries e on e.id=l.journal_entry_id
  where e.source_type='subscription_payment' and e.source_id=v_attempt;
  if v_debits<>750000 or v_credits<>750000 then
    raise exception 'Recurring renewal journal is not balanced: debit %, credit %',v_debits,v_credits;
  end if;
end;
$accounting_assertion$;

-- Inspect the service-only deferred-revenue schedule as the migration owner,
-- not as service_role. The production table remains service-only; the test does
-- not widen application grants merely to observe an internal accounting row.
do $revenue_schedule_assertion$
declare
  v_schedule_count integer;
begin
  select count(*) into v_schedule_count
  from public.commerce_platform_revenue_schedules rs
  join public.commerce_billing_invoices i on i.id=rs.invoice_id
  where rs.workspace_id='c1100000-0000-4000-8000-000000000101'
    and i.subscription_id=(
      select id from public.commerce_subscriptions
      where workspace_id='c1100000-0000-4000-8000-000000000101'
    )
    and i.period_start=current_date and i.status='paid';
  if v_schedule_count<>1 then
    raise exception 'Recurring invoice did not create exactly one deferred-revenue schedule';
  end if;
end;
$revenue_schedule_assertion$;

update public.commerce_subscriptions
set current_period_start=current_date-interval '1 month',
    current_period_end=current_date+interval '15 days',
    status='past_due'
where workspace_id='c1100000-0000-4000-8000-000000000101';

set local role authenticated;
select set_config('request.jwt.claim.sub','c1100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"c1100000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $membership$
declare
  v_workspace uuid:='c1100000-0000-4000-8000-000000000101';
  v_contract jsonb;
  v_next_payment timestamptz:=(current_date+interval '2 months')::timestamptz;
  v_cancelled boolean;
  v_reactivated boolean;
begin
  -- Paystack recovery after a failed recurring charge does not require a scheduled cancellation.
  v_reactivated:=public.reactivate_commerce_subscription_renewal(v_workspace,v_next_payment);
  if v_reactivated is not true then raise exception 'Workspace owner could not restore a failed Paystack renewal mandate'; end if;
  v_contract:=public.get_commerce_subscription_provider_contract(v_workspace);
  if v_contract->>'status'<>'past_due'
    or (v_contract->>'next_payment_at')::timestamptz<>v_next_payment then
    raise exception 'Paystack mandate recovery changed paid access before a verified renewal';
  end if;

  v_cancelled:=public.cancel_commerce_subscription_renewal(v_workspace);
  if v_cancelled is not true then raise exception 'Workspace owner could not cancel recurring renewal'; end if;

  v_contract:=public.get_commerce_subscription_provider_contract(v_workspace);
  if v_contract->>'status'<>'cancel_at_period_end' then
    raise exception 'Provider contract did not enter cancel-at-period-end state';
  end if;

  v_reactivated:=public.reactivate_commerce_subscription_renewal(v_workspace,v_next_payment);
  if v_reactivated is not true then raise exception 'Workspace owner could not reactivate recurring renewal'; end if;

  v_contract:=public.get_commerce_subscription_provider_contract(v_workspace);
  if v_contract->>'status'<>'past_due'
    or (v_contract->>'next_payment_at')::timestamptz<>v_next_payment then
    raise exception 'Provider reactivation did not restore the provider status and next payment date';
  end if;

  v_cancelled:=public.cancel_commerce_subscription_renewal(v_workspace);
  if v_cancelled is not true then raise exception 'Workspace owner could not cancel recurring renewal a second time'; end if;

end;
$membership$;

reset role;

-- Simulate the trusted lifecycle worker expiring the non-renewing paid period
-- as the database owner, then verify an owner can prepare the next checkout.
update public.commerce_subscriptions set
  plan_code='free',status='free',billing_interval='monthly',
  current_period_start=null,current_period_end=null,cancel_at_period_end=false,
  cancelled_at=now(),updated_at=now()
where workspace_id='c1100000-0000-4000-8000-000000000101';

set local role authenticated;
select set_config('request.jwt.claim.sub','c1100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"c1100000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $prepare_new$
declare
  v_result boolean;
begin
  v_result:=public.prepare_commerce_subscription_for_new_checkout(
    'c1100000-0000-4000-8000-000000000101'
  );
  if v_result is not true then
    raise exception 'Owner could not prepare a new recurring plan after the old paid period expired';
  end if;
end;
$prepare_new$;

reset role;

set local role service_role;
do $reattach$
declare
  v_workspace uuid:='c1100000-0000-4000-8000-000000000101';
  v_subscription uuid;
  v_old_contract uuid;
  v_new_contract uuid;
  v_invoice uuid;
  v_attempt uuid;
  v_status text;
  v_saved_subscription_id text;
begin
  select id into v_subscription from public.commerce_subscriptions where workspace_id=v_workspace;
  select id into v_old_contract from public.commerce_subscription_provider_contracts
  where workspace_id=v_workspace and provider='paystack' and provider_environment='sandbox'
    and provider_plan_id='PLN_CI_RECURRING_01';

  insert into public.commerce_billing_invoices(
    workspace_id,subscription_id,plan_code,billing_interval,currency,subtotal_minor,tax_minor,total_minor,
    period_start,period_end,status,created_by
  ) values(
    v_workspace,v_subscription,'starter','monthly','NGN',750000,0,750000,
    current_date,(current_date+interval '1 month')::date-1,'open',
    'c1100000-0000-4000-8000-000000000001'
  ) returning id into v_invoice;

  insert into public.commerce_subscription_payment_attempts(
    workspace_id,subscription_id,invoice_id,provider,provider_reference,
    provider_environment,amount_minor,currency
  ) values(
    v_workspace,v_subscription,v_invoice,'paystack',
    'commerce_sub_ci_reuse_contract_0001','sandbox',750000,'NGN'
  ) returning id into v_attempt;

  v_new_contract:=public.attach_commerce_subscription_provider_plan_to_attempt(
    v_attempt,'PLN_CI_RECURRING_01','new-billing-contact@example.invalid'
  );
  if v_new_contract<>v_old_contract then
    raise exception 'A cancelled provider plan row was duplicated instead of safely reused';
  end if;

  select status,provider_subscription_id into v_status,v_saved_subscription_id
  from public.commerce_subscription_provider_contracts where id=v_new_contract;
  if v_status<>'pending' or v_saved_subscription_id is not null then
    raise exception 'Reused cancelled provider contract retained stale provider state';
  end if;

  update public.commerce_subscription_payment_attempts
  set status='succeeded',verified_at=now(),provider_transaction_id='TRX_CI_RECURRING_002'
  where id=v_attempt;

  if public.activate_commerce_subscription_provider_contract(
    v_attempt,'CUS_CI_RECURRING_02','SUB_CI_RECURRING_02',
    (current_date+interval '1 month')::timestamptz
  ) is not true then
    raise exception 'Verified initial payment did not activate the reused recurring contract';
  end if;

  select status,provider_subscription_id into v_status,v_saved_subscription_id
  from public.commerce_subscription_provider_contracts where id=v_new_contract;
  if v_status<>'active' or v_saved_subscription_id<>'SUB_CI_RECURRING_02' then
    raise exception 'Reused contract did not store the new provider subscription identifier';
  end if;
end;
$reattach$;



-- Exercise bounded retries for subscription renewals and the real trial-expiry
-- lifecycle function with an explicit worker timestamp. All fixtures roll back.
do $subscription_retry_and_trial_expiry$
declare
  v_workspace uuid:='c1100000-0000-4000-8000-000000000101';
  v_actor uuid:='c1100000-0000-4000-8000-000000000001';
  v_subscription uuid;
  v_invoice uuid;
  v_attempt uuid;
  v_job record;
  v_claim_count integer;
  v_attempts integer;
  v_reconciliation_status text;
  v_next timestamptz;
  v_expiry jsonb;
  v_status text;
  v_trial_end timestamptz;
begin
  select id into v_subscription from public.commerce_subscriptions
  where workspace_id=v_workspace;

  insert into public.commerce_billing_invoices(
    workspace_id,subscription_id,plan_code,billing_interval,currency,
    subtotal_minor,tax_minor,total_minor,period_start,period_end,status,created_by
  ) values(
    v_workspace,v_subscription,'starter','monthly','NGN',
    750000,0,750000,current_date,(current_date+interval '1 month')::date-1,
    'open',v_actor
  ) returning id into v_invoice;

  insert into public.commerce_subscription_payment_attempts(
    workspace_id,subscription_id,invoice_id,provider,provider_reference,
    provider_environment,amount_minor,currency,status,reconciliation_status,
    reconciliation_attempts,next_reconciliation_at
  ) values(
    v_workspace,v_subscription,v_invoice,'paystack',
    'commerce_sub_ci_retry_001','sandbox',750000,'NGN','failed','pending',
    0,now()-interval '1 minute'
  ) returning id into v_attempt;

  select * into v_job
  from public.claim_commerce_subscription_reconciliation_jobs(5);
  if v_job.payment_attempt_id<>v_attempt or v_job.reconciliation_attempts<>1 then
    raise exception 'Due subscription payment retry was not claimed and incremented';
  end if;

  select count(*) into v_claim_count
  from public.claim_commerce_subscription_reconciliation_jobs(5);
  if v_claim_count<>0 then
    raise exception 'Subscription payment retry was claimed again before its scheduled retry time';
  end if;

  select reconciliation_attempts,reconciliation_status,next_reconciliation_at
  into v_attempts,v_reconciliation_status,v_next
  from public.commerce_subscription_payment_attempts where id=v_attempt;
  if v_attempts<>1 or v_reconciliation_status<>'pending' or v_next<=now() then
    raise exception 'Subscription payment retry schedule was not persisted';
  end if;

  update public.commerce_subscription_payment_attempts
  set reconciliation_attempts=11,next_reconciliation_at=now()-interval '1 minute'
  where id=v_attempt;

  select * into v_job
  from public.claim_commerce_subscription_reconciliation_jobs(5);
  if v_job.payment_attempt_id<>v_attempt or v_job.reconciliation_attempts<>12 then
    raise exception 'Final bounded subscription retry was not claimed';
  end if;

  select reconciliation_status,next_reconciliation_at
  into v_reconciliation_status,v_next
  from public.commerce_subscription_payment_attempts where id=v_attempt;
  if v_reconciliation_status<>'manual_review' or v_next is null then
    raise exception 'Exhausted subscription retries did not move to manual review with a valid audit timestamp';
  end if;

  select count(*) into v_claim_count
  from public.claim_commerce_subscription_reconciliation_jobs(5);
  if v_claim_count<>0 then
    raise exception 'Manual-review subscription attempt was claimed again';
  end if;

  insert into public.commerce_subscription_trials(
    owner_user_id,workspace_id,plan_code,started_at,ends_at
  ) values(
    v_actor,v_workspace,'starter',now()-interval '15 days',now()-interval '1 day'
  );

  update public.commerce_subscriptions set
    plan_code='starter',status='trialing',billing_interval='monthly',
    current_period_start=null,current_period_end=null,
    trial_started_at=now()-interval '15 days',
    trial_ends_at=now()-interval '1 day',
    grace_started_at=null,grace_ends_at=null,cancel_at_period_end=false
  where id=v_subscription;

  v_expiry:=public.expire_commerce_subscription_lifecycle(now());
  if coalesce((v_expiry->>'trials_downgraded_to_free')::integer,0)<>1 then
    raise exception 'Expired trial was not downgraded by the lifecycle worker';
  end if;

  select status,trial_ends_at into v_status,v_trial_end
  from public.commerce_subscriptions where id=v_subscription;
  if v_status<>'free' or v_trial_end is not null then
    raise exception 'Trial expiry did not restore the Free plan and clear the trial end';
  end if;

  if not exists(
    select 1 from public.commerce_billing_notifications
    where workspace_id=v_workspace
      and notification_key='trial-expired:'||v_subscription
      and notification_type='trial_expired'
  ) then
    raise exception 'Trial expiry notification was not persisted';
  end if;
end;
$subscription_retry_and_trial_expiry$;

reset role;
rollback;
