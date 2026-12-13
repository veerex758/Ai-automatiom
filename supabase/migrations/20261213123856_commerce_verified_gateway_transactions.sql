-- Require the server to submit transaction data independently verified against each provider API.
-- This migration belongs to the dedicated Commerce database. Do not apply it to the shared Proofport database.

create or replace function commerce_private.process_commerce_payment_webhook_v2_internal(
  p_provider text,
  p_event_id text,
  p_reference text,
  p_payment_status text,
  p_amount_minor bigint,
  p_currency text,
  p_payload_sha256 text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_row uuid;
  v_workspace_id uuid;
  v_order_id uuid;
  v_attempt_id uuid;
  v_expected_amount bigint;
  v_expected_currency char(3);
  v_order_total bigint;
  v_order_currency char(3);
begin
  if p_provider is null or p_provider not in ('paystack','flutterwave')
    or p_event_id is null or char_length(p_event_id) not between 1 and 180
    or p_reference is null or char_length(p_reference) not between 1 and 180
    or p_payment_status is null or p_payment_status not in ('succeeded','failed')
    or p_amount_minor is null or p_amount_minor < 0
    or p_currency is null or upper(btrim(p_currency)) !~ '^[A-Z]{3}$'
    or p_payload_sha256 is null or p_payload_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid verified payment data' using errcode = '22023';
  end if;

  insert into public.commerce_payment_webhook_events(provider, event_id, payload_sha256)
  values (p_provider, p_event_id, p_payload_sha256)
  on conflict (provider, event_id) do update
    set received_at = public.commerce_payment_webhook_events.received_at
    where public.commerce_payment_webhook_events.processed_at is null
      and public.commerce_payment_webhook_events.payload_sha256 = excluded.payload_sha256
  returning id into v_event_row;

  if v_event_row is null then
    return false;
  end if;

  select pa.id, pa.workspace_id, pa.order_id, pa.amount_minor, pa.currency, o.total_minor, o.currency
  into v_attempt_id, v_workspace_id, v_order_id, v_expected_amount, v_expected_currency, v_order_total, v_order_currency
  from public.commerce_payment_attempts pa
  join public.commerce_orders o
    on o.id = pa.order_id and o.workspace_id = pa.workspace_id
  where pa.provider = p_provider
    and pa.provider_reference = p_reference
    and pa.status in ('pending','failed')
    and o.payment_status in ('pending','failed')
  order by pa.created_at desc
  limit 1
  for update of pa, o;

  if v_attempt_id is null then
    update public.commerce_payment_webhook_events
    set processed_at = now(), processing_result = 'unmatched_payment_reference'
    where id = v_event_row;
    return false;
  end if;

  if v_expected_amount <> p_amount_minor
    or upper(btrim(v_expected_currency::text)) <> upper(btrim(p_currency))
    or v_order_total <> p_amount_minor
    or upper(btrim(v_order_currency::text)) <> upper(btrim(p_currency)) then
    update public.commerce_payment_webhook_events
    set processed_at = now(), processing_result = 'amount_or_currency_mismatch'
    where id = v_event_row;
    return false;
  end if;

  update public.commerce_payment_attempts
  set status = p_payment_status,
      verified_at = case when p_payment_status = 'succeeded' then now() else verified_at end
  where id = v_attempt_id and workspace_id = v_workspace_id;

  update public.commerce_orders
  set payment_status = case when p_payment_status = 'succeeded' then 'paid' else 'failed' end,
      updated_at = now()
  where id = v_order_id and workspace_id = v_workspace_id;

  insert into public.commerce_audit_logs(workspace_id, action, entity_type, entity_id, metadata)
  values (v_workspace_id, 'payment.' || p_payment_status, 'payment_attempt', v_attempt_id,
    jsonb_build_object('provider', p_provider, 'order_id', v_order_id, 'amount_minor', p_amount_minor, 'currency', upper(btrim(p_currency))));

  update public.commerce_payment_webhook_events
  set processed_at = now(), processing_result = p_payment_status
  where id = v_event_row;

  return true;
end;
$$;

revoke all on function commerce_private.process_commerce_payment_webhook_v2_internal(text,text,text,text,bigint,text,text) from public, anon, authenticated;
grant usage on schema commerce_private to service_role;
grant execute on function commerce_private.process_commerce_payment_webhook_v2_internal(text,text,text,text,bigint,text,text) to service_role;

create or replace function public.process_commerce_payment_webhook_v2(
  p_provider text,
  p_event_id text,
  p_reference text,
  p_payment_status text,
  p_amount_minor bigint,
  p_currency text,
  p_payload_sha256 text
)
returns boolean
language sql
set search_path = ''
as $$
  select commerce_private.process_commerce_payment_webhook_v2_internal(
    p_provider, p_event_id, p_reference, p_payment_status,
    p_amount_minor, p_currency, p_payload_sha256
  );
$$;

revoke all on function public.process_commerce_payment_webhook_v2(text,text,text,text,bigint,text,text) from public, anon, authenticated;
grant execute on function public.process_commerce_payment_webhook_v2(text,text,text,text,bigint,text,text) to service_role;

-- Fail closed for old app versions that could otherwise process only the webhook reference.
-- Some existing installations may not have deployed the original webhook RPC yet.
do $revoke$
begin
  if pg_catalog.to_regprocedure('commerce_private.process_commerce_payment_webhook_internal(text,text,text,text,text)') is not null then
    execute 'revoke all on function commerce_private.process_commerce_payment_webhook_internal(text,text,text,text,text) from public, anon, authenticated, service_role';
  end if;
  if pg_catalog.to_regprocedure('public.process_commerce_payment_webhook(text,text,text,text,text)') is not null then
    execute 'revoke all on function public.process_commerce_payment_webhook(text,text,text,text,text) from public, anon, authenticated, service_role';
  end if;
end;
$revoke$;
