
create or replace function commerce_private.process_commerce_payment_webhook_internal(
  p_provider text,
  p_event_id text,
  p_reference text,
  p_payment_status text,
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
    or p_payload_sha256 is null or char_length(p_payload_sha256) <> 64 then
    raise exception 'Invalid payment webhook data' using errcode = '22023';
  end if;

  insert into public.commerce_payment_webhook_events(provider, event_id, payload_sha256)
  values (p_provider, p_event_id, p_payload_sha256)
  on conflict (provider, event_id) do update
    set received_at = public.commerce_payment_webhook_events.received_at
    where public.commerce_payment_webhook_events.processed_at is null
  returning id into v_event_row;

  if v_event_row is null then
    return false;
  end if;

  update public.commerce_payment_attempts pa
  set status = p_payment_status,
      verified_at = case when p_payment_status = 'succeeded' then now() else pa.verified_at end
  where pa.id = (
    select candidate.id
    from public.commerce_payment_attempts candidate
    where candidate.provider = p_provider
      and candidate.provider_reference = p_reference
      and candidate.status = 'pending'
    order by candidate.created_at desc
    limit 1
    for update
  )
  returning pa.id, pa.workspace_id, pa.order_id
  into v_attempt_id, v_workspace_id, v_order_id;

  if v_attempt_id is null then
    update public.commerce_payment_webhook_events
    set processing_result = 'unmatched_payment_reference'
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

revoke all on function commerce_private.process_commerce_payment_webhook_internal(text, text, text, text, text) from public, anon, authenticated;
grant usage on schema commerce_private to service_role;
grant execute on function commerce_private.process_commerce_payment_webhook_internal(text, text, text, text, text) to service_role;

create or replace function public.process_commerce_payment_webhook(
  p_provider text,
  p_event_id text,
  p_reference text,
  p_payment_status text,
  p_payload_sha256 text
)
returns boolean
language sql
set search_path = ''
as $$
  select commerce_private.process_commerce_payment_webhook_internal(
    p_provider, p_event_id, p_reference, p_payment_status, p_payload_sha256
  );
$$;

revoke all on function public.process_commerce_payment_webhook(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.process_commerce_payment_webhook(text, text, text, text, text) to service_role;
