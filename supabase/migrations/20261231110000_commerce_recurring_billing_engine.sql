-- Provider-managed recurring billing for Commerce merchant subscriptions.
-- This migration is code-only until reviewed and applied to an isolated Preview database.
-- Card numbers are never stored. Recurring schedules are owned by Paystack/Flutterwave;
-- Commerce verifies every charge and owns tenant state, invoices and its accounting ledger.

alter table public.commerce_payment_webhook_events
  add column if not exists provider_metadata jsonb not null default '{}'::jsonb;

create table if not exists public.commerce_subscription_provider_plans (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  provider text not null check (provider in ('paystack','flutterwave')),
  provider_environment text not null check (provider_environment in ('sandbox','production')),
  plan_code text not null references public.commerce_subscription_plans(plan_code),
  billing_interval text not null check (billing_interval in ('monthly','annual')),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  amount_minor bigint not null check (amount_minor > 0),
  provider_plan_id text,
  status text not null default 'provisioning'
    check (status in ('provisioning','ready','needs_review','disabled')),
  reservation_token uuid not null default gen_random_uuid(),
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id,provider,provider_environment,plan_code,billing_interval,currency,amount_minor),
  unique (provider,provider_environment,provider_plan_id)
);

create table if not exists public.commerce_subscription_provider_contracts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  subscription_id uuid not null references public.commerce_subscriptions(id) on delete cascade,
  provider text not null check (provider in ('paystack','flutterwave')),
  provider_environment text not null check (provider_environment in ('sandbox','production')),
  provider_plan_id text not null,
  provider_subscription_id text,
  provider_customer_id text,
  provider_customer_email text not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'pending'
    check (status in ('pending','active','past_due','cancel_at_period_end','cancelled','needs_review')),
  next_payment_at timestamptz,
  last_payment_at timestamptz,
  last_provider_event_id text,
  last_provider_event_at timestamptz,
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider,provider_environment,subscription_id,provider_plan_id),
  unique (provider,provider_environment,provider_subscription_id)
);

create unique index if not exists commerce_subscription_payment_provider_transaction_key
  on public.commerce_subscription_payment_attempts(provider,provider_transaction_id)
  where provider_transaction_id is not null;

create unique index if not exists commerce_subscription_one_live_provider_contract_idx
  on public.commerce_subscription_provider_contracts(workspace_id)
  where status in ('pending','active','past_due','cancel_at_period_end');

create index if not exists commerce_subscription_provider_contracts_due_idx
  on public.commerce_subscription_provider_contracts(status,next_payment_at)
  where status in ('active','past_due');

alter table public.commerce_subscription_provider_plans enable row level security;
alter table public.commerce_subscription_provider_contracts enable row level security;
revoke all on public.commerce_subscription_provider_plans,
  public.commerce_subscription_provider_contracts from public,anon,authenticated;
grant all on public.commerce_subscription_provider_plans,
  public.commerce_subscription_provider_contracts to service_role;

create or replace function public.reserve_commerce_subscription_provider_plan(
  p_workspace_id uuid,p_plan_code text,p_billing_interval text,p_provider text,
  p_provider_environment text,p_amount_minor bigint,p_currency text
)
returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
  v_row public.commerce_subscription_provider_plans%rowtype;
  v_expected bigint;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the Commerce billing service may provision provider plans' using errcode='42501';
  end if;
  if p_workspace_id is null or p_plan_code not in ('starter','growth','pro')
    or p_billing_interval not in ('monthly','annual')
    or p_provider not in ('paystack','flutterwave')
    or p_provider_environment not in ('sandbox','production')
    or p_amount_minor is null or p_amount_minor<=0
    or p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$' then
    raise exception 'Invalid provider plan reservation' using errcode='22023';
  end if;

  select case when p_billing_interval='annual' then annual_price_minor else monthly_price_minor end
    into v_expected
  from public.commerce_subscription_plans
  where plan_code=p_plan_code and is_active and currency=upper(btrim(p_currency));
  if v_expected is null or v_expected<>p_amount_minor then
    raise exception 'Provider plan amount does not match the active Commerce price book' using errcode='23514';
  end if;
  if not exists(select 1 from public.commerce_workspaces where id=p_workspace_id) then
    raise exception 'Commerce workspace was not found' using errcode='P0002';
  end if;

  select * into v_row
  from public.commerce_subscription_provider_plans
  where workspace_id=p_workspace_id and provider=p_provider
    and provider_environment=p_provider_environment and plan_code=p_plan_code
    and billing_interval=p_billing_interval and currency=upper(btrim(p_currency))
    and amount_minor=p_amount_minor
  for update;

  if found and v_row.status='ready' and v_row.provider_plan_id is not null then
    return jsonb_build_object('status','ready','row_id',v_row.id,'provider_plan_id',v_row.provider_plan_id);
  end if;
  if found and v_row.status='provisioning' and v_row.updated_at>now()-interval '10 minutes' then
    return jsonb_build_object('status','in_progress','row_id',v_row.id);
  end if;
  if found and v_row.status='needs_review' then
    return jsonb_build_object('status','needs_review','row_id',v_row.id);
  end if;

  if not found then
    insert into public.commerce_subscription_provider_plans(
      workspace_id,provider,provider_environment,plan_code,billing_interval,currency,amount_minor
    ) values(
      p_workspace_id,p_provider,p_provider_environment,p_plan_code,p_billing_interval,
      upper(btrim(p_currency)),p_amount_minor
    ) returning * into v_row;
  else
    -- A timed-out provider create is ambiguous. Never auto-create a second provider
    -- plan: mark for reconciliation instead of risking orphaned recurring products.
    update public.commerce_subscription_provider_plans
    set status='needs_review',last_error_code='provider_plan_create_outcome_ambiguous',updated_at=now()
    where id=v_row.id;
    return jsonb_build_object('status','needs_review','row_id',v_row.id);
  end if;

  return jsonb_build_object(
    'status','provision','row_id',v_row.id,'reservation_token',v_row.reservation_token
  );
end;
$function$;
revoke all on function public.reserve_commerce_subscription_provider_plan(uuid,text,text,text,text,bigint,text)
  from public,anon,authenticated;
grant execute on function public.reserve_commerce_subscription_provider_plan(uuid,text,text,text,text,bigint,text)
  to service_role;

create or replace function public.complete_commerce_subscription_provider_plan(
  p_row_id uuid,p_reservation_token uuid,p_provider_plan_id text
)
returns boolean
language plpgsql security definer set search_path=''
as $function$
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the Commerce billing service may complete provider plan provisioning' using errcode='42501';
  end if;
  if p_row_id is null or p_reservation_token is null
    or p_provider_plan_id is null or char_length(btrim(p_provider_plan_id)) not between 1 and 180 then
    raise exception 'Invalid provider plan completion envelope' using errcode='22023';
  end if;
  update public.commerce_subscription_provider_plans
  set provider_plan_id=btrim(p_provider_plan_id),status='ready',
      last_error_code=null,updated_at=now()
  where id=p_row_id and reservation_token=p_reservation_token and status='provisioning';
  if not found then raise exception 'Provider plan reservation has changed; reconcile before retrying' using errcode='40001'; end if;
  return true;
end;
$function$;
revoke all on function public.complete_commerce_subscription_provider_plan(uuid,uuid,text)
  from public,anon,authenticated;
grant execute on function public.complete_commerce_subscription_provider_plan(uuid,uuid,text)
  to service_role;

create or replace function public.fail_commerce_subscription_provider_plan(
  p_row_id uuid,p_reservation_token uuid,p_error_code text
)
returns boolean
language plpgsql security definer set search_path=''
as $function$
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the Commerce billing service may record provider plan failures' using errcode='42501';
  end if;
  if p_error_code is null or p_error_code !~ '^[a-z0-9_:-]{3,80}$' then
    raise exception 'Invalid provider plan failure code' using errcode='22023';
  end if;
  update public.commerce_subscription_provider_plans
  set status='needs_review',last_error_code=p_error_code,updated_at=now()
  where id=p_row_id and reservation_token=p_reservation_token and status='provisioning';
  return found;
end;
$function$;
revoke all on function public.fail_commerce_subscription_provider_plan(uuid,uuid,text)
  from public,anon,authenticated;
grant execute on function public.fail_commerce_subscription_provider_plan(uuid,uuid,text)
  to service_role;

create or replace function public.attach_commerce_subscription_provider_plan_to_attempt(
  p_payment_attempt_id uuid,p_provider_plan_id text,p_billing_email text
)
returns uuid
language plpgsql security definer set search_path=''
as $function$
declare
  v_attempt public.commerce_subscription_payment_attempts%rowtype;
  v_invoice public.commerce_billing_invoices%rowtype;
  v_plan public.commerce_subscription_provider_plans%rowtype;
  v_contract public.commerce_subscription_provider_contracts%rowtype;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the Commerce billing service may attach recurring plan details' using errcode='42501';
  end if;
  if p_payment_attempt_id is null or p_provider_plan_id is null
    or p_billing_email is null or char_length(btrim(p_billing_email)) not between 5 and 254
    or position('@' in p_billing_email)=0 then
    raise exception 'Invalid recurring checkout contract' using errcode='22023';
  end if;

  select * into v_attempt from public.commerce_subscription_payment_attempts
  where id=p_payment_attempt_id and status='pending' for update;
  if not found then raise exception 'Pending subscription payment attempt not found' using errcode='P0002'; end if;
  select * into v_invoice from public.commerce_billing_invoices
  where id=v_attempt.invoice_id and workspace_id=v_attempt.workspace_id;
  select * into v_plan from public.commerce_subscription_provider_plans
  where workspace_id=v_attempt.workspace_id and provider=v_attempt.provider
    and provider_environment=v_attempt.provider_environment and plan_code=v_invoice.plan_code
    and billing_interval=v_invoice.billing_interval and provider_plan_id=p_provider_plan_id
    and status='ready';
  if not found or v_plan.amount_minor<>v_attempt.amount_minor or v_plan.currency<>v_attempt.currency then
    raise exception 'Recurring provider plan does not match the pending invoice' using errcode='23514';
  end if;

  select * into v_contract from public.commerce_subscription_provider_contracts
  where subscription_id=v_attempt.subscription_id and provider=v_attempt.provider
    and provider_environment=v_attempt.provider_environment and provider_plan_id=p_provider_plan_id
  for update;
  if found then
    if v_contract.status='cancelled' then
      update public.commerce_subscription_provider_contracts set
        provider_customer_email=lower(btrim(p_billing_email)),
        provider_subscription_id=null,provider_customer_id=null,
        status='pending',next_payment_at=null,last_payment_at=null,
        last_provider_event_id=null,last_provider_event_at=null,last_error_code=null,
        updated_at=now()
      where id=v_contract.id;
      return v_contract.id;
    end if;
    if v_contract.provider_customer_email<>lower(btrim(p_billing_email)) then
      raise exception 'A different billing email is already attached to this provider contract' using errcode='23514';
    end if;
    if v_contract.status not in ('pending','active','past_due') then
      raise exception 'Provider contract must be reconciled before another checkout' using errcode='23514';
    end if;
    return v_contract.id;
  end if;

  insert into public.commerce_subscription_provider_contracts(
    workspace_id,subscription_id,provider,provider_environment,provider_plan_id,
    provider_customer_email,amount_minor,currency,status
  ) values(
    v_attempt.workspace_id,v_attempt.subscription_id,v_attempt.provider,v_attempt.provider_environment,
    p_provider_plan_id,lower(btrim(p_billing_email)),v_attempt.amount_minor,v_attempt.currency,'pending'
  ) returning id into v_contract.id;
  return v_contract.id;
end;
$function$;
revoke all on function public.attach_commerce_subscription_provider_plan_to_attempt(uuid,text,text)
  from public,anon,authenticated;
grant execute on function public.attach_commerce_subscription_provider_plan_to_attempt(uuid,text,text)
  to service_role;

create or replace function public.enqueue_commerce_subscription_webhook(
  p_provider text,p_event_id text,p_transaction_id text,p_event_type text,p_reference text,
  p_payment_status text,p_payload_sha256 text,p_provider_metadata jsonb
)
returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare v_result jsonb; v_row_id uuid;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the verified webhook receiver may enqueue provider subscription events' using errcode='42501';
  end if;
  if p_provider_metadata is null or jsonb_typeof(p_provider_metadata)<>'object'
    or pg_column_size(p_provider_metadata)>4096 then
    raise exception 'Invalid recurring provider metadata' using errcode='22023';
  end if;
  v_result:=commerce_private.enqueue_commerce_payment_webhook_internal(
    p_provider,p_event_id,p_transaction_id,p_event_type,p_reference,p_payment_status,p_payload_sha256
  );
  v_row_id:=(v_result->>'event_id')::uuid;
  update public.commerce_payment_webhook_events
  set provider_metadata=p_provider_metadata
  where id=v_row_id and provider=p_provider and payload_sha256=p_payload_sha256;
  if not found then raise exception 'Webhook metadata could not be committed with its queue record' using errcode='40001'; end if;
  return v_result;
end;
$function$;
revoke all on function public.enqueue_commerce_subscription_webhook(text,text,text,text,text,text,text,jsonb)
  from public,anon,authenticated;
grant execute on function public.enqueue_commerce_subscription_webhook(text,text,text,text,text,text,text,jsonb)
  to service_role;

create or replace function public.record_commerce_subscription_provider_lifecycle_event(
  p_provider text,p_provider_environment text,p_event_id text,p_event_type text,
  p_provider_subscription_id text,p_provider_plan_id text,p_provider_customer_id text,
  p_provider_customer_email text,p_next_payment_at timestamptz
)
returns boolean
language plpgsql security definer set search_path=''
as $function$
declare
  v_contract public.commerce_subscription_provider_contracts%rowtype;
  v_plan public.commerce_subscription_provider_plans%rowtype;
  v_status text;
  v_match_count integer:=0;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only a verified provider webhook may update recurring contract links' using errcode='42501';
  end if;
  if p_provider not in ('paystack','flutterwave')
    or p_provider_environment not in ('sandbox','production')
    or p_event_id is null or char_length(p_event_id) not between 1 and 180
    or p_event_type is null or char_length(p_event_type)>120 then
    raise exception 'Invalid provider lifecycle event envelope' using errcode='22023';
  end if;
  if p_provider_subscription_id is not null
    and char_length(p_provider_subscription_id) not between 1 and 180 then
    raise exception 'Invalid provider subscription identifier' using errcode='22023';
  end if;
  if p_provider_plan_id is not null then
    select * into v_plan from public.commerce_subscription_provider_plans
    where provider=p_provider and provider_environment=p_provider_environment
      and provider_plan_id=p_provider_plan_id and status='ready';
  end if;

  if p_event_type='subscription.create' then
    if p_provider_subscription_id is null then
      raise exception 'Paystack subscription event omitted its subscription identifier' using errcode='23514';
    end if;
    select count(*) into v_match_count
    from public.commerce_subscription_provider_contracts c
    where c.provider=p_provider and c.provider_environment=p_provider_environment
      and c.status in ('pending','active','past_due')
      and (
        (v_plan.id is not null and c.workspace_id=v_plan.workspace_id and c.provider_plan_id=p_provider_plan_id)
        or (v_plan.id is null and (
          (p_provider_customer_id is not null and c.provider_customer_id=p_provider_customer_id)
          or (p_provider_customer_email is not null and lower(c.provider_customer_email)=lower(p_provider_customer_email))
        ))
      );
    if v_match_count<>1 then
      raise exception 'Paystack subscription could not be mapped to exactly one pending Commerce contract' using errcode='23514';
    end if;
    update public.commerce_subscription_provider_contracts c
    set provider_subscription_id=p_provider_subscription_id,
        provider_customer_id=coalesce(nullif(p_provider_customer_id,''),c.provider_customer_id),
        next_payment_at=coalesce(p_next_payment_at,c.next_payment_at),
        status=case when exists(select 1 from public.commerce_subscriptions s
          where s.id=c.subscription_id and s.status='active') then 'active' else c.status end,
        last_provider_event_id=p_event_id,last_provider_event_at=now(),updated_at=now()
    where c.provider=p_provider and c.provider_environment=p_provider_environment
      and c.status in ('pending','active','past_due')
      and (
        (v_plan.id is not null and c.workspace_id=v_plan.workspace_id and c.provider_plan_id=p_provider_plan_id)
        or (v_plan.id is null and (
          (p_provider_customer_id is not null and c.provider_customer_id=p_provider_customer_id)
          or (p_provider_customer_email is not null and lower(c.provider_customer_email)=lower(p_provider_customer_email))
        ))
      );
    return found;
  end if;

  -- Prefer an exact provider subscription ID. If Flutterwave omits it, use the
  -- signed payload's plan + billing email, but reject ambiguous multi-plan matches.
  select count(*) into v_match_count
  from public.commerce_subscription_provider_contracts c
  where c.provider=p_provider and c.provider_environment=p_provider_environment
    and (
      (p_provider_subscription_id is not null and c.provider_subscription_id=p_provider_subscription_id)
      or (
        p_provider_subscription_id is null and p_provider_plan_id is not null
        and c.provider_plan_id=p_provider_plan_id
        and (
          (p_provider='flutterwave' and p_provider_customer_email is not null
            and lower(c.provider_customer_email)=lower(p_provider_customer_email))
          or (p_provider='paystack' and p_provider_customer_id is not null
            and c.provider_customer_id=p_provider_customer_id)
        )
      )
    );
  if v_match_count=0 then return false; end if;
  if v_match_count<>1 then
    raise exception 'Provider lifecycle event maps to multiple Commerce subscription contracts' using errcode='23514';
  end if;

  select * into v_contract
  from public.commerce_subscription_provider_contracts c
  where c.provider=p_provider and c.provider_environment=p_provider_environment
    and (
      (p_provider_subscription_id is not null and c.provider_subscription_id=p_provider_subscription_id)
      or (
        p_provider_subscription_id is null and p_provider_plan_id is not null
        and c.provider_plan_id=p_provider_plan_id
        and (
          (p_provider='flutterwave' and p_provider_customer_email is not null
            and lower(c.provider_customer_email)=lower(p_provider_customer_email))
          or (p_provider='paystack' and p_provider_customer_id is not null
            and c.provider_customer_id=p_provider_customer_id)
        )
      )
    )
  for update;

  v_status:=case
    when p_event_type='subscription.not_renew' then 'cancel_at_period_end'
    when p_event_type in ('subscription.disable','subscription.cancelled','subscription.cancel') then 'cancelled'
    else v_contract.status end;

  update public.commerce_subscription_provider_contracts
  set status=v_status,
      next_payment_at=case when v_status in ('cancel_at_period_end','cancelled') then null else coalesce(p_next_payment_at,next_payment_at) end,
      last_provider_event_id=p_event_id,last_provider_event_at=now(),updated_at=now()
  where id=v_contract.id;

  if v_status in ('cancel_at_period_end','cancelled') then
    update public.commerce_subscriptions
    set cancel_at_period_end=true,updated_at=now()
    where id=v_contract.subscription_id and status in ('active','past_due');
  end if;
  return true;
end;
$function$;
revoke all on function public.record_commerce_subscription_provider_lifecycle_event(text,text,text,text,text,text,text,text,timestamptz)
  from public,anon,authenticated;
grant execute on function public.record_commerce_subscription_provider_lifecycle_event(text,text,text,text,text,text,text,text,timestamptz)
  to service_role;

create or replace function public.activate_commerce_subscription_provider_contract(
  p_payment_attempt_id uuid,p_provider_customer_id text,p_provider_subscription_id text,p_next_payment_at timestamptz
)
returns boolean
language plpgsql security definer set search_path=''
as $function$
declare
  v_attempt public.commerce_subscription_payment_attempts%rowtype;
  v_invoice public.commerce_billing_invoices%rowtype;
  v_provider_plan_id text;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the verified Commerce payment worker may activate a recurring contract' using errcode='42501';
  end if;
  select * into v_attempt from public.commerce_subscription_payment_attempts
  where id=p_payment_attempt_id and status='succeeded' for update;
  if not found then return false; end if;

  select * into v_invoice from public.commerce_billing_invoices
  where id=v_attempt.invoice_id and workspace_id=v_attempt.workspace_id;
  select provider_plan_id into v_provider_plan_id
  from public.commerce_subscription_provider_plans
  where workspace_id=v_attempt.workspace_id and provider=v_attempt.provider
    and provider_environment=v_attempt.provider_environment and plan_code=v_invoice.plan_code
    and billing_interval=v_invoice.billing_interval and status='ready'
    and currency=v_invoice.currency and amount_minor=v_invoice.total_minor;
  if v_provider_plan_id is null then return false; end if;

  update public.commerce_subscription_provider_contracts
  set status='active',
      provider_customer_id=coalesce(nullif(p_provider_customer_id,''),provider_customer_id),
      provider_subscription_id=coalesce(nullif(p_provider_subscription_id,''),provider_subscription_id),
      next_payment_at=coalesce(
        p_next_payment_at,
        next_payment_at,
        (select (s.current_period_end+1)::timestamptz
          from public.commerce_subscriptions s
          where s.id=v_attempt.subscription_id and s.workspace_id=v_attempt.workspace_id)
      ),
      last_payment_at=now(),last_error_code=null,updated_at=now()
  where workspace_id=v_attempt.workspace_id and subscription_id=v_attempt.subscription_id
    and provider=v_attempt.provider and provider_environment=v_attempt.provider_environment
    and provider_plan_id=v_provider_plan_id and status in ('pending','active');
  return found;
end;
$function$;
revoke all on function public.activate_commerce_subscription_provider_contract(uuid,text,text,timestamptz)
  from public,anon,authenticated;
grant execute on function public.activate_commerce_subscription_provider_contract(uuid,text,text,timestamptz)
  to service_role;

create or replace function public.process_commerce_recurring_subscription_charge_v1(
  p_provider text,p_provider_environment text,p_event_id text,p_payload_sha256 text,
  p_provider_plan_id text,p_provider_subscription_id text,p_provider_customer_id text,
  p_provider_customer_email text,p_reference text,p_transaction_id text,p_amount_minor bigint,
  p_currency text,p_paid_at timestamptz,p_next_payment_at timestamptz default null
)
returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
  v_event public.commerce_payment_webhook_events%rowtype;
  v_contract public.commerce_subscription_provider_contracts%rowtype;
  v_subscription public.commerce_subscriptions%rowtype;
  v_plan public.commerce_subscription_plans%rowtype;
  v_invoice public.commerce_billing_invoices%rowtype;
  v_attempt public.commerce_subscription_payment_attempts%rowtype;
  v_existing public.commerce_subscription_payment_attempts%rowtype;
  v_period_start date;
  v_period_end date;
  v_paid_at timestamptz:=coalesce(p_paid_at,now());
  v_existing_count integer;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the provider-verified Commerce payment worker may post recurring charges' using errcode='42501';
  end if;
  if p_provider not in ('paystack','flutterwave')
    or p_provider_environment not in ('sandbox','production')
    or p_event_id is null or char_length(p_event_id) not between 1 and 180
    or p_payload_sha256 is null or p_payload_sha256 !~ '^[0-9a-f]{64}$'
    or p_reference is null or char_length(p_reference) not between 1 and 180
    or p_transaction_id is null or char_length(p_transaction_id) not between 1 and 180
    or p_amount_minor is null or p_amount_minor<=0
    or p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$' then
    raise exception 'Invalid verified recurring charge envelope' using errcode='22023';
  end if;

  select * into v_event from public.commerce_payment_webhook_events
  where provider=p_provider and event_id=p_event_id for update;
  if not found or v_event.payload_sha256<>p_payload_sha256 then
    raise exception 'Recurring charge webhook was not durably verified and enqueued' using errcode='23514';
  end if;
  if v_event.processed_at is not null then
    return jsonb_build_object('processed',true,'duplicate',true);
  end if;

  select count(*) into v_existing_count
  from public.commerce_subscription_provider_contracts c
  where c.provider=p_provider and c.provider_environment=p_provider_environment
    and c.status in ('pending','active','past_due','cancel_at_period_end')
    and (
      (p_provider='paystack' and (
        (p_provider_subscription_id is not null and c.provider_subscription_id=p_provider_subscription_id)
        or (p_provider_subscription_id is null and p_provider_plan_id is not null
          and c.provider_plan_id=p_provider_plan_id
          and (p_provider_customer_id is null or c.provider_customer_id is null or c.provider_customer_id=p_provider_customer_id))
      ))
      or (p_provider='flutterwave' and p_provider_customer_email is not null
        and lower(c.provider_customer_email)=lower(p_provider_customer_email))
    );
  if v_existing_count<>1 then
    raise exception 'Recurring charge could not be mapped to exactly one Commerce subscription' using errcode='23514';
  end if;

  select * into v_contract
  from public.commerce_subscription_provider_contracts c
  where c.provider=p_provider and c.provider_environment=p_provider_environment
    and c.status in ('pending','active','past_due','cancel_at_period_end')
    and (
      (p_provider='paystack' and (
        (p_provider_subscription_id is not null and c.provider_subscription_id=p_provider_subscription_id)
        or (p_provider_subscription_id is null and p_provider_plan_id is not null
          and c.provider_plan_id=p_provider_plan_id
          and (p_provider_customer_id is null or c.provider_customer_id is null or c.provider_customer_id=p_provider_customer_id))
      ))
      or (p_provider='flutterwave' and p_provider_customer_email is not null
        and lower(c.provider_customer_email)=lower(p_provider_customer_email))
    )
  for update;
  select * into v_subscription from public.commerce_subscriptions
  where id=v_contract.subscription_id and workspace_id=v_contract.workspace_id
  for update;
  select * into v_plan from public.commerce_subscription_plans where plan_code=v_subscription.plan_code;
  if v_contract.amount_minor<>p_amount_minor or v_contract.currency<>upper(btrim(p_currency))
    or v_plan.currency<>upper(btrim(p_currency)) then
    raise exception 'Recurring charge does not match the stored subscription amount and currency' using errcode='23514';
  end if;

  select * into v_existing from public.commerce_subscription_payment_attempts
  where provider=p_provider and provider_transaction_id=p_transaction_id;
  if found then
    if v_existing.provider_reference<>p_reference or v_existing.amount_minor<>p_amount_minor
      or v_existing.currency<>upper(btrim(p_currency)) or v_existing.status<>'succeeded' then
      raise exception 'Provider transaction identifier was reused with different payment data' using errcode='23514';
    end if;
    update public.commerce_payment_webhook_events
    set processed_at=now(),processing_result='recurring_payment_duplicate'
    where id=v_event.id;
    return jsonb_build_object('processed',true,'duplicate',true,'payment_attempt_id',v_existing.id);
  end if;

  if v_subscription.current_period_end is null then
    raise exception 'Recurring renewal arrived before the initial subscription period was established' using errcode='23514';
  end if;
  v_period_start:=greatest(v_subscription.current_period_end+1,v_paid_at::date);
  if p_next_payment_at is not null and p_next_payment_at::date>v_period_start then
    v_period_end:=p_next_payment_at::date-1;
  elsif v_subscription.billing_interval='annual' then
    v_period_end:=(v_period_start+interval '1 year')::date-1;
  else
    v_period_end:=(v_period_start+interval '1 month')::date-1;
  end if;
  if v_period_end<v_period_start then
    raise exception 'Provider next payment date precedes the recurring service period' using errcode='23514';
  end if;

  select * into v_invoice from public.commerce_billing_invoices
  where subscription_id=v_subscription.id and period_start=v_period_start and period_end=v_period_end
  and status in ('open','past_due') for update;
  if not found then
    insert into public.commerce_billing_invoices(
      workspace_id,subscription_id,plan_code,billing_interval,currency,subtotal_minor,tax_minor,total_minor,
      period_start,period_end,status,paid_at
    ) values(
      v_contract.workspace_id,v_subscription.id,v_subscription.plan_code,v_subscription.billing_interval,
      v_contract.currency,v_contract.amount_minor,0,v_contract.amount_minor,
      v_period_start,v_period_end,'paid',v_paid_at
    ) returning * into v_invoice;
    insert into public.commerce_billing_invoice_items(
      workspace_id,invoice_id,description,quantity,unit_price_minor,line_total_minor
    ) values(
      v_contract.workspace_id,v_invoice.id,
      initcap(v_subscription.plan_code)||' recurring subscription ('||v_subscription.billing_interval||')',
      1,v_contract.amount_minor,v_contract.amount_minor
    );
  else
    update public.commerce_billing_invoices
    set status='paid',paid_at=v_paid_at
    where id=v_invoice.id returning * into v_invoice;
  end if;

  insert into public.commerce_subscription_payment_attempts(
    workspace_id,subscription_id,invoice_id,provider,provider_reference,provider_transaction_id,
    provider_environment,amount_minor,currency,status,verified_at,reconciliation_status,
    next_reconciliation_at,last_reconciled_at
  ) values(
    v_contract.workspace_id,v_subscription.id,v_invoice.id,p_provider,p_reference,p_transaction_id,
    p_provider_environment,p_amount_minor,upper(btrim(p_currency)),'succeeded',now(),'resolved',now(),now()
  ) returning * into v_attempt;

  perform commerce_private.post_platform_journal_entry_internal(
    'subscription-payment:'||v_attempt.id::text,'subscription_payment',v_attempt.id,
    'Verified recurring subscription payment '||v_invoice.invoice_number,v_attempt.currency,
    jsonb_build_array(
      jsonb_build_object('account_code','1000','debit_minor',v_attempt.amount_minor,'credit_minor',0,'description','Provider clearing for verified recurring subscription payment'),
      jsonb_build_object('account_code','2000','debit_minor',0,'credit_minor',v_attempt.amount_minor,'description','Deferred recurring subscription revenue')
    ),null
  );
  insert into public.commerce_platform_revenue_schedules(
    invoice_id,workspace_id,amount_minor,currency,service_period_start,service_period_end
  ) values(v_invoice.id,v_contract.workspace_id,v_invoice.total_minor,v_invoice.currency,v_invoice.period_start,v_invoice.period_end)
  on conflict(invoice_id) do nothing;

  update public.commerce_subscriptions set
    status='active',current_period_start=v_period_start,current_period_end=v_period_end,
    grace_started_at=null,grace_ends_at=null,updated_at=now()
  where id=v_subscription.id;

  update public.commerce_subscription_provider_contracts set
    status=case when status='cancel_at_period_end' then status else 'active' end,
    last_payment_at=v_paid_at,
    next_payment_at=coalesce(p_next_payment_at,(v_period_end+1)::timestamptz),
    provider_customer_id=coalesce(nullif(p_provider_customer_id,''),provider_customer_id),
    last_provider_event_id=p_event_id,last_provider_event_at=now(),
    last_error_code=null,updated_at=now()
  where id=v_contract.id;

  insert into public.commerce_billing_notifications(workspace_id,notification_key,notification_type,title,message)
  values(v_contract.workspace_id,'recurring-paid:'||v_attempt.id,'subscription_changed',
    'Subscription renewed','Your '||initcap(v_subscription.plan_code)||' subscription payment was verified and the next service period is active through '||to_char(v_period_end,'DD Mon YYYY')||'.')
  on conflict(workspace_id,notification_key) do nothing;

  insert into public.commerce_financial_audit_events(workspace_id,action,entity_type,entity_id,metadata)
  values(v_contract.workspace_id,'subscription.recurring_payment_verified','subscription_payment_attempt',v_attempt.id,
    jsonb_build_object('provider',p_provider,'invoice_id',v_invoice.id,'amount_minor',p_amount_minor,
      'currency',upper(btrim(p_currency)),'period_start',v_period_start,'period_end',v_period_end));

  update public.commerce_payment_webhook_events
  set processed_at=now(),processing_result='recurring_subscription_payment_succeeded'
  where id=v_event.id;
  return jsonb_build_object('processed',true,'duplicate',false,'payment_attempt_id',v_attempt.id,'invoice_id',v_invoice.id);
end;
$function$;
revoke all on function public.process_commerce_recurring_subscription_charge_v1(text,text,text,text,text,text,text,text,text,text,bigint,text,timestamptz,timestamptz)
  from public,anon,authenticated;
grant execute on function public.process_commerce_recurring_subscription_charge_v1(text,text,text,text,text,text,text,text,text,text,bigint,text,timestamptz,timestamptz)
  to service_role;

create or replace function public.process_commerce_recurring_subscription_failure_v1(
  p_provider text,p_provider_environment text,p_event_id text,p_payload_sha256 text,
  p_provider_plan_id text,p_provider_subscription_id text,p_provider_customer_id text,
  p_provider_customer_email text,p_error_code text
)
returns jsonb
language plpgsql security definer set search_path=''
as $function$
declare
  v_event public.commerce_payment_webhook_events%rowtype;
  v_contract public.commerce_subscription_provider_contracts%rowtype;
  v_subscription public.commerce_subscriptions%rowtype;
  v_count integer;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only a verified provider webhook may report a recurring charge failure' using errcode='42501';
  end if;
  if p_provider not in ('paystack','flutterwave')
    or p_provider_environment not in ('sandbox','production')
    or p_event_id is null or char_length(p_event_id) not between 1 and 180
    or p_payload_sha256 is null or p_payload_sha256 !~ '^[0-9a-f]{64}$'
    or p_error_code is null or p_error_code !~ '^[a-z0-9_:-]{3,80}$' then
    raise exception 'Invalid recurring failure envelope' using errcode='22023';
  end if;
  select * into v_event from public.commerce_payment_webhook_events
  where provider=p_provider and event_id=p_event_id for update;
  if not found or v_event.payload_sha256<>p_payload_sha256 then
    raise exception 'Recurring failure webhook is not present in the signed webhook ledger' using errcode='23514';
  end if;
  if v_event.processed_at is not null then
    return jsonb_build_object('processed',true,'duplicate',true);
  end if;

  select count(*) into v_count
  from public.commerce_subscription_provider_contracts c
  where c.provider=p_provider and c.provider_environment=p_provider_environment
    and c.status in ('pending','active','past_due','cancel_at_period_end')
    and (
      (p_provider='paystack' and (
        (p_provider_subscription_id is not null and c.provider_subscription_id=p_provider_subscription_id)
        or (p_provider_subscription_id is null and p_provider_plan_id is not null
          and c.provider_plan_id=p_provider_plan_id
          and (p_provider_customer_id is null or c.provider_customer_id is null or c.provider_customer_id=p_provider_customer_id))
      ))
      or (p_provider='flutterwave' and p_provider_customer_email is not null
        and lower(c.provider_customer_email)=lower(p_provider_customer_email))
    );
  if v_count<>1 then
    raise exception 'Failed renewal could not be mapped to exactly one Commerce subscription' using errcode='23514';
  end if;
  select * into v_contract from public.commerce_subscription_provider_contracts c
  where c.provider=p_provider and c.provider_environment=p_provider_environment
    and c.status in ('pending','active','past_due','cancel_at_period_end')
    and (
      (p_provider='paystack' and (
        (p_provider_subscription_id is not null and c.provider_subscription_id=p_provider_subscription_id)
        or (p_provider_subscription_id is null and p_provider_plan_id is not null
          and c.provider_plan_id=p_provider_plan_id
          and (p_provider_customer_id is null or c.provider_customer_id is null or c.provider_customer_id=p_provider_customer_id))
      ))
      or (p_provider='flutterwave' and p_provider_customer_email is not null
        and lower(c.provider_customer_email)=lower(p_provider_customer_email))
    ) for update;
  select * into v_subscription from public.commerce_subscriptions
  where id=v_contract.subscription_id and workspace_id=v_contract.workspace_id for update;

  update public.commerce_subscription_provider_contracts
  set status='past_due',last_error_code=p_error_code,last_provider_event_id=p_event_id,
      last_provider_event_at=now(),updated_at=now()
  where id=v_contract.id and status<>'cancel_at_period_end';

  update public.commerce_subscriptions set
    status='past_due',grace_started_at=coalesce(grace_started_at,now()),
    grace_ends_at=case when exists(select 1 from public.commerce_platform_settings s
      where s.singleton and s.grace_period_policy_approved)
      then coalesce(grace_ends_at,now()+(select make_interval(days=>grace_period_days)
        from public.commerce_platform_settings where singleton))
      else null end,
    updated_at=now()
  where id=v_subscription.id and status in ('active','past_due');

  insert into public.commerce_billing_notifications(workspace_id,notification_key,notification_type,title,message)
  values(v_contract.workspace_id,'recurring-failed:'||p_event_id,'payment_failed',
    'Subscription renewal needs attention',
    case when p_provider='paystack'
      then 'Paystack reported a failed recurring charge and does not automatically retry subscription charges. Update the payment method or complete a one-time recovery payment.'
      else 'Flutterwave reported a failed recurring charge. Flutterwave will retry the charge up to three more times; update the payment method if the retry cycle is exhausted.' end)
  on conflict(workspace_id,notification_key) do nothing;

  insert into public.commerce_financial_audit_events(workspace_id,action,entity_type,entity_id,metadata)
  values(v_contract.workspace_id,'subscription.recurring_payment_failed','subscription',v_subscription.id,
    jsonb_build_object('provider',p_provider,'event_id',p_event_id,'error_code',p_error_code));

  update public.commerce_payment_webhook_events
  set processed_at=now(),processing_result='recurring_subscription_payment_failed'
  where id=v_event.id;
  return jsonb_build_object('processed',true,'duplicate',false,'subscription_id',v_subscription.id);
end;
$function$;
revoke all on function public.process_commerce_recurring_subscription_failure_v1(text,text,text,text,text,text,text,text,text)
  from public,anon,authenticated;
grant execute on function public.process_commerce_recurring_subscription_failure_v1(text,text,text,text,text,text,text,text,text)
  to service_role;

create or replace function public.get_commerce_subscription_provider_contract(p_workspace_id uuid)
returns jsonb
language plpgsql stable security definer set search_path=''
as $function$
declare
  v_contract public.commerce_subscription_provider_contracts%rowtype;
  v_subscription public.commerce_subscriptions%rowtype;
  v_can_reactivate boolean:=false;
  v_can_start_new boolean:=false;
begin
  if auth.uid() is null or not exists(
    select 1 from public.commerce_workspace_members wm
    where wm.workspace_id=p_workspace_id and wm.user_id=auth.uid() and wm.role in ('owner','admin')
  ) then
    raise exception 'Only workspace owners and admins may manage subscription payment methods' using errcode='42501';
  end if;

  select * into v_subscription from public.commerce_subscriptions
  where workspace_id=p_workspace_id;
  if not found then return null; end if;

  select * into v_contract from public.commerce_subscription_provider_contracts
  where workspace_id=p_workspace_id
  order by case when status in ('pending','active','past_due','cancel_at_period_end') then 0 else 1 end,
    updated_at desc
  limit 1;
  if not found then return null; end if;

  v_can_reactivate:=v_subscription.current_period_end is not null
    and v_subscription.current_period_end>=current_date
    and v_subscription.status in ('active','past_due')
    and (
      v_contract.status in ('cancel_at_period_end','cancelled')
      or (v_contract.status='past_due' and v_contract.provider='paystack')
    );

  v_can_start_new:=
    (v_subscription.status='free' and v_subscription.current_period_end is null
      and v_subscription.cancelled_at is not null)
    or
    (v_subscription.status='past_due' and v_subscription.current_period_end is not null
      and v_subscription.current_period_end<current_date
      and v_contract.status in ('cancelled','cancel_at_period_end'));

  return jsonb_build_object(
    'provider',v_contract.provider,
    'provider_environment',v_contract.provider_environment,
    'provider_subscription_id',v_contract.provider_subscription_id,
    'provider_plan_id',v_contract.provider_plan_id,
    'status',v_contract.status,
    'next_payment_at',v_contract.next_payment_at,
    'can_reactivate',v_can_reactivate,
    'can_start_new_subscription',v_can_start_new
  );
end;
$function$;
revoke all on function public.get_commerce_subscription_provider_contract(uuid) from public,anon;
grant execute on function public.get_commerce_subscription_provider_contract(uuid) to authenticated;

create or replace function public.cancel_commerce_subscription_renewal(p_workspace_id uuid)
returns boolean language plpgsql security definer set search_path=''
as $function$
declare
  v_actor uuid:=auth.uid();
  v_contract public.commerce_subscription_provider_contracts%rowtype;
  v_subscription public.commerce_subscriptions%rowtype;
begin
  if v_actor is null or not exists(
    select 1 from public.commerce_workspace_members wm
    where wm.workspace_id=p_workspace_id and wm.user_id=v_actor and wm.role in ('owner','admin')
  ) then
    raise exception 'Only workspace owners and admins can change subscription renewal' using errcode='42501';
  end if;

  select * into v_contract from public.commerce_subscription_provider_contracts
  where workspace_id=p_workspace_id and status in ('active','past_due','cancel_at_period_end','cancelled')
  order by updated_at desc limit 1 for update;
  if not found then raise exception 'There is no provider subscription to cancel' using errcode='23514'; end if;

  select * into v_subscription from public.commerce_subscriptions
  where id=v_contract.subscription_id and workspace_id=p_workspace_id
    and status in ('active','past_due') and current_period_end is not null
  for update;
  if not found then raise exception 'There is no active paid subscription period to cancel' using errcode='23514'; end if;

  update public.commerce_subscriptions set cancel_at_period_end=true,updated_at=now()
  where id=v_subscription.id;
  update public.commerce_subscription_provider_contracts set
    status=case when status in ('active','past_due') then 'cancel_at_period_end' else status end,
    next_payment_at=null,updated_at=now()
  where id=v_contract.id;
  insert into public.commerce_financial_audit_events(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(p_workspace_id,v_actor,'subscription.renewal_cancelled','subscription',v_subscription.id,
    jsonb_build_object('period_end',v_subscription.current_period_end,'provider',v_contract.provider));
  return true;
end;
$function$;
revoke all on function public.cancel_commerce_subscription_renewal(uuid) from public,anon;
grant execute on function public.cancel_commerce_subscription_renewal(uuid) to authenticated;

create or replace function public.reactivate_commerce_subscription_renewal(
  p_workspace_id uuid,p_next_payment_at timestamptz default null
)
returns boolean language plpgsql security definer set search_path=''
as $function$
declare
  v_actor uuid:=auth.uid();
  v_contract public.commerce_subscription_provider_contracts%rowtype;
  v_subscription public.commerce_subscriptions%rowtype;
begin
  if v_actor is null or not exists(
    select 1 from public.commerce_workspace_members wm
    where wm.workspace_id=p_workspace_id and wm.user_id=v_actor and wm.role in ('owner','admin')
  ) then
    raise exception 'Only workspace owners and admins can reactivate subscription renewal' using errcode='42501';
  end if;

  select * into v_contract from public.commerce_subscription_provider_contracts
  where workspace_id=p_workspace_id and status in ('cancel_at_period_end','cancelled','past_due')
  order by updated_at desc limit 1 for update;
  if not found then raise exception 'There is no provider subscription to reactivate' using errcode='23514'; end if;

  select * into v_subscription from public.commerce_subscriptions
  where id=v_contract.subscription_id and workspace_id=p_workspace_id
    and status in ('active','past_due')
    and current_period_end>=current_date
    and (
      cancel_at_period_end=true
      or (v_contract.status='past_due' and v_contract.provider='paystack' and cancel_at_period_end=false)
    )
  for update;
  if not found then raise exception 'The paid subscription period has ended or is not eligible for reactivation' using errcode='23514'; end if;

  update public.commerce_subscriptions set cancel_at_period_end=false,updated_at=now()
  where id=v_subscription.id;
  update public.commerce_subscription_provider_contracts set
    status=case when v_subscription.status='past_due' then 'past_due' else 'active' end,
    next_payment_at=coalesce(p_next_payment_at,next_payment_at),
    updated_at=now()
  where id=v_contract.id;
  insert into public.commerce_financial_audit_events(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(p_workspace_id,v_actor,'subscription.renewal_reactivated','subscription',v_subscription.id,
    jsonb_build_object('period_end',v_subscription.current_period_end,
      'provider',v_contract.provider,'next_payment_at',p_next_payment_at));
  return true;
end;
$function$;
revoke all on function public.reactivate_commerce_subscription_renewal(uuid,timestamptz) from public,anon;
grant execute on function public.reactivate_commerce_subscription_renewal(uuid,timestamptz) to authenticated;


-- Permit a fresh plan only after the old provider contract is confirmed non-renewing
-- and the local lifecycle worker has moved the expired paid period to Free.
create or replace function public.prepare_commerce_subscription_for_new_checkout(p_workspace_id uuid)
returns boolean
language plpgsql security definer set search_path=''
as $function$
declare
  v_actor uuid:=auth.uid();
  v_subscription public.commerce_subscriptions%rowtype;
  v_live_contracts integer;
begin
  if v_actor is null or not exists(
    select 1 from public.commerce_workspace_members wm
    where wm.workspace_id=p_workspace_id and wm.user_id=v_actor and wm.role in ('owner','admin')
  ) then
    raise exception 'Only workspace owners and admins may start a new subscription' using errcode='42501';
  end if;

  -- Match the payment worker's lock order: provider contract rows first, subscription second.
  perform c.id from public.commerce_subscription_provider_contracts c
  where c.workspace_id=p_workspace_id order by c.id for update;

  select * into v_subscription from public.commerce_subscriptions
  where workspace_id=p_workspace_id for update;
  if not found then raise exception 'Workspace subscription record was not found' using errcode='P0002'; end if;

  if not (
    (v_subscription.status='free' and v_subscription.current_period_end is null
      and not v_subscription.cancel_at_period_end and v_subscription.cancelled_at is not null)
    or
    (v_subscription.status='past_due' and v_subscription.current_period_end is not null
      and v_subscription.current_period_end<current_date)
  ) then
    raise exception 'The previous paid subscription period has not completed' using errcode='23514';
  end if;

  select count(*) into v_live_contracts
  from public.commerce_subscription_provider_contracts c
  where c.workspace_id=p_workspace_id
    and c.status in ('pending','active','past_due');
  if v_live_contracts<>0 then
    raise exception 'A provider subscription is still active or unresolved; reconcile it before starting another plan' using errcode='23514';
  end if;

  update public.commerce_subscription_provider_contracts
  set status='cancelled',next_payment_at=null,updated_at=now()
  where workspace_id=p_workspace_id and status='cancel_at_period_end';

  update public.commerce_subscriptions set
    plan_code='free',status='free',billing_interval='monthly',
    current_period_start=null,current_period_end=null,cancel_at_period_end=false,
    trial_started_at=null,trial_ends_at=null,grace_started_at=null,grace_ends_at=null,
    cancelled_at=coalesce(cancelled_at,now()),updated_at=now()
  where id=v_subscription.id and status='past_due';

  insert into public.commerce_financial_audit_events(
    workspace_id,actor_user_id,action,entity_type,entity_id,metadata
  ) values(
    p_workspace_id,v_actor,'subscription.new_checkout_prepared','subscription',v_subscription.id,
    jsonb_build_object('previous_subscription_cancelled_at',v_subscription.cancelled_at)
  );
  return true;
end;
$function$;
revoke all on function public.prepare_commerce_subscription_for_new_checkout(uuid) from public,anon;
grant execute on function public.prepare_commerce_subscription_for_new_checkout(uuid) to authenticated;
