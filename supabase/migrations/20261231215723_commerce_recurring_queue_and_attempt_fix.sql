-- Repair the rehearsal database where the durable queue migration history exists
-- but the pgmq extension/queue objects were not provisioned.
do $install_pgmq$
begin
  if not exists (select 1 from pg_extension where extname='pgmq') then
    execute 'create extension pgmq';
  end if;
end;
$install_pgmq$;

do $create_queues$
begin
  if to_regclass('pgmq.meta') is null then
    raise exception 'PGMQ metadata table is missing after extension installation';
  end if;
  if not exists(select 1 from pgmq.meta where queue_name='commerce_payment_webhooks') then
    perform pgmq.create('commerce_payment_webhooks');
  end if;
  if not exists(select 1 from pgmq.meta where queue_name='commerce_payment_webhooks_dlq') then
    perform pgmq.create('commerce_payment_webhooks_dlq');
  end if;
end;
$create_queues$;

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
