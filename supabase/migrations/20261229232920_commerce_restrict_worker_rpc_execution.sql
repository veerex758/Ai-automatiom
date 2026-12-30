-- Worker-only RPCs must never be executable by anonymous or authenticated API clients.
-- Server-side Next.js routes and the Supabase Edge Function call these RPCs
-- using the dedicated Commerce service-role credential. Guest checkout and
-- rate-limit RPCs intentionally remain available to anonymous customers.
revoke all privileges on function public.archive_commerce_payment_webhook_dlq_job(bigint) from public, anon, authenticated;
grant execute on function public.archive_commerce_payment_webhook_dlq_job(bigint) to service_role;

revoke all privileges on function public.archive_commerce_payment_webhook_job(bigint) from public, anon, authenticated;
grant execute on function public.archive_commerce_payment_webhook_job(bigint) to service_role;

revoke all privileges on function public.claim_commerce_payment_reconciliation_jobs(integer) from public, anon, authenticated;
grant execute on function public.claim_commerce_payment_reconciliation_jobs(integer) to service_role;

revoke all privileges on function public.claim_commerce_shipments_for_booking(integer) from public, anon, authenticated;
grant execute on function public.claim_commerce_shipments_for_booking(integer) to service_role;

revoke all privileges on function public.commerce_get_worker_secret(text) from public, anon, authenticated;
grant execute on function public.commerce_get_worker_secret(text) to service_role;

revoke all privileges on function public.complete_commerce_payment_reconciliation(uuid) from public, anon, authenticated;
grant execute on function public.complete_commerce_payment_reconciliation(uuid) to service_role;

revoke all privileges on function public.complete_commerce_shipment_booking(uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.complete_commerce_shipment_booking(uuid,text,text,text,text,text) to service_role;

revoke all privileges on function public.enqueue_commerce_payment_webhook(text,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.enqueue_commerce_payment_webhook(text,text,text,text,text,text,text) to service_role;

revoke all privileges on function public.fail_commerce_payment_webhook_job(bigint,uuid,integer,text) from public, anon, authenticated;
grant execute on function public.fail_commerce_payment_webhook_job(bigint,uuid,integer,text) to service_role;

revoke all privileges on function public.fail_commerce_shipment_booking(uuid,text) from public, anon, authenticated;
grant execute on function public.fail_commerce_shipment_booking(uuid,text) to service_role;

revoke all privileges on function public.mark_commerce_payment_webhook_terminal(uuid,text) from public, anon, authenticated;
grant execute on function public.mark_commerce_payment_webhook_terminal(uuid,text) to service_role;

revoke all privileges on function public.read_commerce_payment_webhook_dlq_jobs(integer,integer) from public, anon, authenticated;
grant execute on function public.read_commerce_payment_webhook_dlq_jobs(integer,integer) to service_role;

revoke all privileges on function public.read_commerce_payment_webhook_jobs(integer,integer) from public, anon, authenticated;
grant execute on function public.read_commerce_payment_webhook_jobs(integer,integer) to service_role;

revoke all privileges on function public.record_commerce_payment_reconciliation_error(uuid,text) from public, anon, authenticated;
grant execute on function public.record_commerce_payment_reconciliation_error(uuid,text) to service_role;

revoke all privileges on function public.record_commerce_shipment_event(uuid,text,text,text,text,text,text,timestamptz,text,text,text) from public, anon, authenticated;
grant execute on function public.record_commerce_shipment_event(uuid,text,text,text,text,text,text,timestamptz,text,text,text) to service_role;

revoke all privileges on function public.requeue_commerce_payment_webhook_event(uuid) from public, anon, authenticated;
grant execute on function public.requeue_commerce_payment_webhook_event(uuid) to service_role;
