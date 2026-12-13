-- Durable, idempotent payment webhook delivery for the isolated Commerce database only.
-- Keep this migration out of the shared ProofPort database.

create extension if not exists pgmq;
select pgmq.create('commerce_payment_webhooks');
select pgmq.create('commerce_payment_webhooks_dlq');

alter table public.commerce_payment_webhook_events
  add column if not exists transaction_id text,
  add column if not exists event_type text,
  add column if not exists reference text,
  add column if not exists payment_status text,
  add column if not exists attempt_count integer not null default 0,
  add column if not exists last_error text;

alter table public.commerce_payment_webhook_events
  add constraint commerce_payment_webhook_event_status_check
  check (payment_status is null or payment_status in ('succeeded','failed'));

create index if not exists commerce_payment_webhook_pending_idx
  on public.commerce_payment_webhook_events(received_at)
  where processed_at is null;

create or replace function commerce_private.enqueue_commerce_payment_webhook_internal(
  p_provider text,
  p_event_id text,
  p_transaction_id text,
  p_event_type text,
  p_reference text,
  p_payment_status text,
  p_payload_sha256 text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_row uuid;
  v_existing_hash text;
  v_existing_processed_at timestamptz;
  v_message_id bigint;
begin
  if p_provider is null or p_provider not in ('paystack','flutterwave')
    or p_event_id is null or char_length(p_event_id) not between 1 and 180
    or p_transaction_id is null or char_length(p_transaction_id) not between 1 and 180
    or p_event_type is null or char_length(p_event_type) > 120
    or p_reference is null or char_length(p_reference) not between 1 and 180
    or p_payment_status is null or p_payment_status not in ('succeeded','failed')
    or p_payload_sha256 is null or p_payload_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid payment webhook envelope' using errcode = '22023';
  end if;

  insert into public.commerce_payment_webhook_events(
    provider, event_id, payload_sha256, transaction_id, event_type, reference, payment_status
  )
  values (
    p_provider, p_event_id, p_payload_sha256, p_transaction_id, p_event_type, p_reference, p_payment_status
  )
  on conflict (provider, event_id) do nothing
  returning id into v_event_row;

  if v_event_row is null then
    select id, payload_sha256, processed_at
      into v_event_row, v_existing_hash, v_existing_processed_at
    from public.commerce_payment_webhook_events
    where provider = p_provider and event_id = p_event_id
    for update;

    if v_event_row is null then
      raise exception 'Webhook idempotency record could not be resolved' using errcode = '40001';
    end if;

    if v_existing_hash <> p_payload_sha256 then
      raise exception 'Webhook event identifier was reused with a different payload' using errcode = '22023';
    end if;

    return jsonb_build_object(
      'queued', false,
      'duplicate', true,
      'event_id', v_event_row,
      'processed', v_existing_processed_at is not null
    );
  end if;

  -- Insert the ledger row and PGMQ message in the same transaction. The queue
  -- therefore cannot lose a webhook after the receiver has acknowledged it.
  select pgmq.send(
    'commerce_payment_webhooks',
    jsonb_build_object('event_row_id', v_event_row)
  ) into v_message_id;

  if v_message_id is null then
    raise exception 'Could not enqueue payment webhook' using errcode = '58000';
  end if;

  return jsonb_build_object(
    'queued', true,
    'duplicate', false,
    'event_id', v_event_row,
    'message_id', v_message_id,
    'processed', false
  );
end;
$$;

revoke all on function commerce_private.enqueue_commerce_payment_webhook_internal(text,text,text,text,text,text,text) from public, anon, authenticated;
grant usage on schema commerce_private to service_role;
grant execute on function commerce_private.enqueue_commerce_payment_webhook_internal(text,text,text,text,text,text,text) to service_role;

create or replace function public.enqueue_commerce_payment_webhook(
  p_provider text,
  p_event_id text,
  p_transaction_id text,
  p_event_type text,
  p_reference text,
  p_payment_status text,
  p_payload_sha256 text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select commerce_private.enqueue_commerce_payment_webhook_internal(
    p_provider, p_event_id, p_transaction_id, p_event_type, p_reference, p_payment_status, p_payload_sha256
  );
$$;

revoke all on function public.enqueue_commerce_payment_webhook(text,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.enqueue_commerce_payment_webhook(text,text,text,text,text,text,text) to service_role;

create or replace function public.read_commerce_payment_webhook_jobs(
  p_visibility_timeout_seconds integer default 90,
  p_batch_size integer default 5
)
returns table(message_id bigint, read_count bigint, message jsonb)
language sql
security definer
set search_path = ''
as $$
  select q.msg_id, q.read_ct, q.message
  from pgmq.read(
    'commerce_payment_webhooks',
    greatest(30, least(coalesce(p_visibility_timeout_seconds, 90), 300)),
    greatest(1, least(coalesce(p_batch_size, 5), 20))
  ) q;
$$;

revoke all on function public.read_commerce_payment_webhook_jobs(integer,integer) from public, anon, authenticated;
grant execute on function public.read_commerce_payment_webhook_jobs(integer,integer) to service_role;

create or replace function public.archive_commerce_payment_webhook_job(p_message_id bigint)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select pgmq.archive('commerce_payment_webhooks', p_message_id);
$$;

revoke all on function public.archive_commerce_payment_webhook_job(bigint) from public, anon, authenticated;
grant execute on function public.archive_commerce_payment_webhook_job(bigint) to service_role;

create or replace function public.mark_commerce_payment_webhook_terminal(
  p_event_row_id uuid,
  p_result text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_result is null or p_result not in (
    'unmatched_payment_reference',
    'provider_verification_mismatch',
    'invalid_provider_transaction'
  ) then
    raise exception 'Invalid terminal webhook result' using errcode = '22023';
  end if;

  update public.commerce_payment_webhook_events
  set processed_at = coalesce(processed_at, now()),
      processing_result = coalesce(processing_result, p_result)
  where id = p_event_row_id;

  return found;
end;
$$;

revoke all on function public.mark_commerce_payment_webhook_terminal(uuid,text) from public, anon, authenticated;
grant execute on function public.mark_commerce_payment_webhook_terminal(uuid,text) to service_role;

create or replace function public.fail_commerce_payment_webhook_job(
  p_message_id bigint,
  p_event_row_id uuid,
  p_read_count integer,
  p_error text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempts integer := greatest(1, coalesce(p_read_count, 1));
  v_message_id bigint;
begin
  if p_message_id is null or p_event_row_id is null then
    raise exception 'Queue message and event identifiers are required' using errcode = '22023';
  end if;

  update public.commerce_payment_webhook_events
  set attempt_count = greatest(attempt_count, v_attempts),
      last_error = left(coalesce(p_error, 'Worker failed without a detail'), 500)
  where id = p_event_row_id;

  if not found then
    raise exception 'Payment webhook ledger row was not found' using errcode = 'P0002';
  end if;

  if v_attempts >= 8 then
    update public.commerce_payment_webhook_events
    set processed_at = coalesce(processed_at, now()),
        processing_result = 'dead_letter'
    where id = p_event_row_id;

    select pgmq.send(
      'commerce_payment_webhooks_dlq',
      jsonb_build_object(
        'event_row_id', p_event_row_id,
        'attempt_count', v_attempts,
        'reason', left(coalesce(p_error, 'Retry limit exhausted'), 300)
      )
    ) into v_message_id;

    perform pgmq.archive('commerce_payment_webhooks', p_message_id);
    return true;
  end if;

  -- Leave the message in the source queue. PGMQ's visibility timeout makes it
  -- available for another worker invocation without releasing it prematurely.
  return false;
end;
$$;

revoke all on function public.fail_commerce_payment_webhook_job(bigint,uuid,integer,text) from public, anon, authenticated;
grant execute on function public.fail_commerce_payment_webhook_job(bigint,uuid,integer,text) to service_role;



create or replace function public.read_commerce_payment_webhook_dlq_jobs(
  p_visibility_timeout_seconds integer default 60,
  p_batch_size integer default 10
)
returns table(message_id bigint, read_count bigint, message jsonb)
language sql
security definer
set search_path = ''
as $$
  select q.msg_id, q.read_ct, q.message
  from pgmq.read(
    'commerce_payment_webhooks_dlq',
    greatest(30, least(coalesce(p_visibility_timeout_seconds, 60), 300)),
    greatest(1, least(coalesce(p_batch_size, 10), 20))
  ) q;
$$;

revoke all on function public.read_commerce_payment_webhook_dlq_jobs(integer,integer) from public, anon, authenticated;
grant execute on function public.read_commerce_payment_webhook_dlq_jobs(integer,integer) to service_role;

create or replace function public.requeue_commerce_payment_webhook_event(p_event_row_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message_id bigint;
begin
  update public.commerce_payment_webhook_events
  set processed_at = null,
      processing_result = null,
      attempt_count = 0,
      last_error = null
  where id = p_event_row_id
    and processed_at is not null
    and processing_result = 'dead_letter';

  if not found then
    raise exception 'Only a dead-lettered payment webhook can be requeued' using errcode = '22023';
  end if;

  select pgmq.send(
    'commerce_payment_webhooks',
    jsonb_build_object('event_row_id', p_event_row_id)
  ) into v_message_id;

  if v_message_id is null then
    raise exception 'Could not requeue dead-lettered payment webhook' using errcode = '58000';
  end if;

  return jsonb_build_object('queued', true, 'event_row_id', p_event_row_id, 'message_id', v_message_id);
end;
$$;

revoke all on function public.requeue_commerce_payment_webhook_event(uuid) from public, anon, authenticated;
grant execute on function public.requeue_commerce_payment_webhook_event(uuid) to service_role;

create or replace function public.archive_commerce_payment_webhook_dlq_job(p_message_id bigint)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select pgmq.archive('commerce_payment_webhooks_dlq', p_message_id);
$$;

revoke all on function public.archive_commerce_payment_webhook_dlq_job(bigint) from public, anon, authenticated;
grant execute on function public.archive_commerce_payment_webhook_dlq_job(bigint) to service_role;
