begin;

do $$
declare
 v_name text;
 v_signature text;
 v_function regprocedure;
begin
 for v_name,v_signature in
   select * from (values
     ('archive_commerce_payment_webhook_dlq_job','bigint'),
     ('archive_commerce_payment_webhook_job','bigint'),
     ('claim_commerce_payment_reconciliation_jobs','integer'),
     ('claim_commerce_shipments_for_booking','integer'),
     ('commerce_get_worker_secret','text'),
     ('complete_commerce_payment_reconciliation','uuid'),
     ('complete_commerce_shipment_booking','uuid,text,text,text,text,text'),
     ('enqueue_commerce_payment_webhook','text,text,text,text,text,text,text'),
     ('fail_commerce_payment_webhook_job','bigint,uuid,integer,text'),
     ('fail_commerce_shipment_booking','uuid,text'),
     ('mark_commerce_payment_webhook_terminal','uuid,text'),
     ('read_commerce_payment_webhook_dlq_jobs','integer,integer'),
     ('read_commerce_payment_webhook_jobs','integer,integer'),
     ('record_commerce_payment_reconciliation_error','uuid,text'),
     ('record_commerce_shipment_event','uuid,text,text,text,text,text,text,timestamptz,text,text,text'),
     ('requeue_commerce_payment_webhook_event','uuid')
   ) as worker_functions(name,signature)
 loop
   v_function := to_regprocedure('public.' || v_name || '(' || v_signature || ')');
   if v_function is null then
     raise exception 'Expected worker function missing: %(%)',v_name,v_signature;
   end if;
   if has_function_privilege('anon',v_function,'EXECUTE') then
     raise exception 'Anonymous can execute worker-only function %',v_function;
   end if;
   if has_function_privilege('authenticated',v_function,'EXECUTE') then
     raise exception 'Authenticated can execute worker-only function %',v_function;
   end if;
   if not has_function_privilege('service_role',v_function,'EXECUTE') then
     raise exception 'Service role cannot execute worker function %',v_function;
   end if;
 end loop;

 -- Guest-facing order creation and server-side rate limiting remain available.
 if not has_function_privilege('anon','public.create_guest_commerce_order(text,text,text,text,text,jsonb,text,text,text,text,text)'::regprocedure,'EXECUTE') then
   raise exception 'Anonymous guest checkout RPC was unintentionally disabled';
 end if;
 if not has_function_privilege('anon','public.consume_commerce_shipping_quote_rate_limit(text)'::regprocedure,'EXECUTE') then
   raise exception 'Anonymous shipping-quote rate limiting RPC was unintentionally disabled';
 end if;
end;
$$;

rollback;
