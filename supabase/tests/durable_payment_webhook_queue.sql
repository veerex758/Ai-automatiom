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
end;
$$;

reset role;
rollback;
