
drop function public.process_commerce_payment_webhook(text, text, text, text, text);
drop function commerce_private.process_commerce_payment_webhook_internal(text, text, text, text, text);

create or replace function commerce_private.process_commerce_payment_webhook_internal(
  p_provider text,
  p_event_id text,
  p_reference text,
  p_payment_status text,
  p_amount_minor bigint,
  p_currency char(3),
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
begin
  if p_provider is null or p_provider not in ('paystack','flutterwave')
    or p_event_id is null or char_length(p_event_id) not between 1 and 180
    or p_reference is null or char_length(p_reference) not between 1 and 180
    or p_payment_status not in ('succeeded','failed')
    or p_amount_minor is null or p_amount_minor < 0
    or p_currency is null or p_currency !~ '^[A-Z]{3}$'
    or p_payload_sha256 is null or char_length(p_payload_sha256) <> 64 then
    raise exception 'Invalid payment webhook data' using errcode = '22023';
  end if;

  insert into public.commerce_payment_webhook_events(provider, event_id, payload_sha256)
  values (p_provider, p_event_id, p_payload_sha256)
  on conflict (provider, event_id) do update
    set received_at = public.commerce_payment_webhook_events.received_at
    where public.commerce_payment_webhook_events.processed_at is null
  returning id into v_event_row;

  if v_event_row is null then return false; end if;

  update public.commerce_payment_attempts pa
  set status = p_payment_status,
      verified_at = case when p_payment_status = 'succeeded' then now() else pa.verified_at end
  where pa.id = (
    select candidate.id
    from public.commerce_payment_attempts candidate
    where candidate.provider = p_provider
      and candidate.provider_reference = p_reference
      and candidate.amount_minor = p_amount_minor
      and candidate.currency = p_currency
      and candidate.status = 'pending'
    order by candidate.created_at desc
    limit 1
    for update
  )
  returning pa.id, pa.workspace_id, pa.order_id
  into v_attempt_id, v_workspace_id, v_order_id;

  if v_attempt_id is null then
    update public.commerce_payment_webhook_events
    set processing_result = 'unmatched_or_amount_currency_mismatch'
    where id = v_event_row;
    return false;
  end if;

  update public.commerce_orders
  set payment_status = case when p_payment_status = 'succeeded' then 'paid' else 'failed' end,
      updated_at = now()
  where id = v_order_id and workspace_id = v_workspace_id;

  insert into public.commerce_audit_logs(workspace_id, action, entity_type, entity_id, metadata)
  values (v_workspace_id, 'payment.' || p_payment_status, 'payment_attempt', v_attempt_id,
    jsonb_build_object('provider', p_provider, 'order_id', v_order_id));

  update public.commerce_payment_webhook_events
  set processed_at = now(), processing_result = p_payment_status
  where id = v_event_row;

  return true;
end;
$$;
revoke all on function commerce_private.process_commerce_payment_webhook_internal(text, text, text, text, bigint, character, text) from public, anon, authenticated;
grant usage on schema commerce_private to service_role;
grant execute on function commerce_private.process_commerce_payment_webhook_internal(text, text, text, text, bigint, character, text) to service_role;

create or replace function public.process_commerce_payment_webhook(
  p_provider text,
  p_event_id text,
  p_reference text,
  p_payment_status text,
  p_amount_minor bigint,
  p_currency char(3),
  p_payload_sha256 text
)
returns boolean
language sql
set search_path = ''
as $$
  select commerce_private.process_commerce_payment_webhook_internal(
    p_provider, p_event_id, p_reference, p_payment_status, p_amount_minor, p_currency, p_payload_sha256
  );
$$;
revoke all on function public.process_commerce_payment_webhook(text, text, text, text, bigint, character, text) from public, anon, authenticated;
grant execute on function public.process_commerce_payment_webhook(text, text, text, text, bigint, character, text) to service_role;

create or replace function commerce_private.create_commerce_payment_retry_internal(
  p_workspace_id uuid,
  p_order_id uuid,
  p_provider text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt_id uuid;
  v_amount_minor bigint;
  v_currency char(3);
  v_order_status text;
  v_payment_status text;
begin
  if (select auth.uid()) is null or not commerce_private.is_workspace_member(p_workspace_id) then
    raise exception 'Not permitted to retry a payment for this workspace' using errcode = '42501';
  end if;
  if p_provider not in ('paystack','flutterwave') then
    raise exception 'Only supported online providers can be retried' using errcode = '22023';
  end if;

  select o.total_minor, o.currency, o.status, o.payment_status
  into v_amount_minor, v_currency, v_order_status, v_payment_status
  from public.commerce_orders o
  where o.id = p_order_id and o.workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'Order not found' using errcode = '23503'; end if;
  if v_order_status in ('cancelled','fulfilled') or v_payment_status in ('paid','refunded') then
    raise exception 'This order is not eligible for another payment attempt' using errcode = '23514';
  end if;

  select pa.id into v_attempt_id
  from public.commerce_payment_attempts pa
  where pa.workspace_id = p_workspace_id and pa.order_id = p_order_id
    and pa.provider = p_provider and pa.status = 'pending'
  order by pa.created_at desc limit 1 for update;
  if v_attempt_id is not null then
    raise exception 'A payment attempt is already pending' using errcode = '55000';
  end if;

  insert into public.commerce_payment_attempts(workspace_id, order_id, provider, amount_minor, currency, status)
  values (p_workspace_id, p_order_id, p_provider, v_amount_minor, v_currency, 'pending')
  returning id into v_attempt_id;

  update public.commerce_orders set payment_status = 'pending', updated_at = now()
  where id = p_order_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, (select auth.uid()), 'payment.retry_created', 'payment_attempt', v_attempt_id,
    jsonb_build_object('provider', p_provider, 'order_id', p_order_id));

  return v_attempt_id;
end;
$$;
revoke all on function commerce_private.create_commerce_payment_retry_internal(uuid, uuid, text) from public, anon;
grant execute on function commerce_private.create_commerce_payment_retry_internal(uuid, uuid, text) to authenticated;

create or replace function public.create_commerce_payment_retry(
  p_workspace_id uuid,
  p_order_id uuid,
  p_provider text
)
returns uuid language sql set search_path = ''
as $$
  select commerce_private.create_commerce_payment_retry_internal(p_workspace_id, p_order_id, p_provider);
$$;
revoke all on function public.create_commerce_payment_retry(uuid, uuid, text) from public, anon;
grant execute on function public.create_commerce_payment_retry(uuid, uuid, text) to authenticated;
