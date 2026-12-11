# Commerce payment webhook worker

This is an isolated Commerce deployment prerequisite. Do not execute these steps against the shared ProofPort Supabase project.

## Architecture

1. The Paystack route validates the raw-body HMAC; the Flutterwave route compares the configured `verif-hash`. Both durably enqueue a minimal event envelope alongside the ledger row in one database transaction.
2. Supabase Queues provides persistent messages, visibility timeouts and an archive. The worker independently fetches the provider transaction and checks reference, transaction id, status, exact amount and currency before the database can mark an order paid.
3. Transient failures are retried by queue visibility timeout. After eight reads, the event is moved to a dead-letter queue for operator review. The queue contains only an event-row UUID; no raw webhook body, customer profile or payment-card data is copied to it.

4. Operators can inspect the service-role-only dead-letter reader, correct the underlying issue (provider configuration, credentials or payment record), call `requeue_commerce_payment_webhook_event(event_row_id)` to reset the bounded retry state, and archive the inspected dead-letter message with `archive_commerce_payment_webhook_dlq_job(message_id)`. Replays are recorded through the original event ledger and provider re-verification; they never mark an order paid by themselves.

## Deploy to the dedicated Commerce project

After a dedicated project in Victor is available and the migrations are applied:

1. Set function secrets in that project only:
   `supabase secrets set --project-ref <COMMERCE_PROJECT_REF> COMMERCE_WEBHOOK_WORKER_SECRET=<long-random-secret> PAYSTACK_SECRET_KEY=<paystack-secret> FLUTTERWAVE_SECRET_KEY=<flutterwave-secret>`
2. Deploy the worker:
   `supabase functions deploy commerce-payment-webhook-worker --project-ref <COMMERCE_PROJECT_REF>`
3. Add a Supabase project secret API key to Vault using the SQL below, together with the project URL and the same worker header secret. The worker uses the dedicated project's built-in service-role JWT inside the Edge Function runtime. Store a separate secret API key in Vault only for the scheduled Edge Function HTTP invocation.

## Schedule every minute

Run this only in the dedicated Commerce database after enabling pg_cron, pg_net and Vault. Replace every placeholder before executing. Do not commit populated secrets.

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('https://<COMMERCE_PROJECT_REF>.supabase.co', 'commerce_project_url');
select vault.create_secret('<COMMERCE_SECRET_API_KEY>', 'commerce_worker_api_key');
select vault.create_secret('<SAME_COMMERCE_WEBHOOK_WORKER_SECRET>', 'commerce_worker_header_secret');

select cron.schedule(
  'commerce-payment-webhook-worker',
  '* * * * *',
  $$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'commerce_project_url')
        || '/functions/v1/commerce-payment-webhook-worker',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'commerce_worker_api_key'),
        'x-worker-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'commerce_worker_header_secret')
      ),
      body := '{}'::jsonb
    );
  $$
);
```

Store the provider's webhook URL in each dashboard:
- Paystack: `https://<COMMERCE_DOMAIN>/api/webhooks/paystack`
- Flutterwave: `https://<COMMERCE_DOMAIN>/api/webhooks/flutterwave`

Before live payments, test provider sandbox success/failure, duplicate deliveries, underpayment, wrong currency, a provider timeout, worker termination and dead-letter recovery. The worker must be monitored for queue depth, oldest pending event age and dead-letter count.
