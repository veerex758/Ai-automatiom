begin;

set local role service_role;

do $$
declare
  v_first jsonb;
  v_duplicate jsonb;
  v_event_id uuid;
  v_message_id bigint;
  v_count integer;
  v_attempts integer;
  v_result text;
  v_dlq record;
  v_requeued jsonb;
  v_retry record;
begin
  v_first := public.enqueue_commerce_payment_webhook(
    'flutterwave',
    'wbk_test_opaque_01',
    'chg_Hq4oBRTJ4r',
    'charge.completed',
    'commerce_ref_queue_test',
    'succeeded',
    repeat('a',64)
  );
  if (v_first->>'queued')::boolean is not true then
    raise exception 'First webhook was not enqueued';
  end if;
  v_event_id := (v_first->>'event_id')::uuid;
  v_message_id := (v_first->>'message_id')::bigint;

  v_duplicate := public.enqueue_commerce_payment_webhook(
    'flutterwave',
    'wbk_test_opaque_01',
    'chg_Hq4oBRTJ4r',
    'charge.completed',
    'commerce_ref_queue_test',
    'succeeded',
    repeat('a',64)
  );
  if (v_duplicate->>'duplicate')::boolean is not true then
    raise exception 'Duplicate webhook delivery was not recognized';
  end if;

  select count(*) into v_count from public.commerce_payment_webhook_events
  where provider='flutterwave' and event_id='wbk_test_opaque_01';
  if v_count <> 1 then raise exception 'Duplicate webhook created more than one event ledger row'; end if;

  perform public.fail_commerce_payment_webhook_job(v_message_id, v_event_id, 2, 'transient provider timeout');
  select attempt_count into v_attempts from public.commerce_payment_webhook_events where id=v_event_id;
  if v_attempts <> 2 then raise exception 'Retry count was not recorded'; end if;

  perform public.fail_commerce_payment_webhook_job(v_message_id, v_event_id, 8, 'repeated provider outage');
  select attempt_count, processing_result into v_attempts, v_result
  from public.commerce_payment_webhook_events where id=v_event_id;
  if v_attempts <> 8 or v_result <> 'dead_letter' then
    raise exception 'Retry exhaustion did not move the event to dead-letter state';
  end if;

  select * into v_dlq from public.read_commerce_payment_webhook_dlq_jobs(30,10);
  if v_dlq.message->>'event_row_id' <> v_event_id::text then
    raise exception 'Dead-letter message could not be inspected';
  end if;

  v_requeued := public.requeue_commerce_payment_webhook_event(v_event_id);
  if (v_requeued->>'queued')::boolean is not true then
    raise exception 'Dead-letter replay did not enqueue a new queue message';
  end if;

  select * into v_retry from public.read_commerce_payment_webhook_jobs(30,10);
  if v_retry.message->>'event_row_id' <> v_event_id::text then
    raise exception 'Replayed event was not visible in the normal queue';
  end if;

  select attempt_count, processing_result into v_attempts, v_result
  from public.commerce_payment_webhook_events where id=v_event_id;
  if v_attempts <> 0 or v_result is not null then
    raise exception 'Dead-letter replay did not reset the event retry state';
  end if;

  perform public.archive_commerce_payment_webhook_job(v_retry.message_id);
  perform public.archive_commerce_payment_webhook_dlq_job(v_dlq.message_id);
end;
$$;

reset role;
rollback;
