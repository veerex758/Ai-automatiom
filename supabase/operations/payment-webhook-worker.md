# Commerce payment and fulfilment worker

This is an isolated Commerce deployment prerequisite. Production Commerce uses
`ooflgfianrnbgtrnispu`. Preview must use a separate, isolated Supabase project
with branch-specific credentials. Never use the ProofPort-shared
`supabase-bistre-mirror` or any Aivanta project.

**Preview deployment is currently blocked.** The Vercel project's default Preview
Supabase URL/secret configuration points to the active Commerce database
(`ooflgfianrnbgtrnispu`), and the recurring-billing feature branch does not yet
have a complete branch-specific override. The rehearsal project
(`jrfypotibqlloknhycsi`) currently has migration-history/schema drift, no deployed
payment worker, and no `pg_cron`/`pg_net` extensions. Do not deploy this branch
until that rehearsal database is reconciled, the recurring-billing migration is
applied there, and the branch-specific Vercel credentials are verified. Never let
Preview inherit Production's database URL or service key.

## What runs where

- Vercel handles storefront checkout, provider initialization, raw-body webhook
  signature verification, and durable insertion into the webhook ledger/PGMQ queue.
- The Supabase Edge Function consumes queued events, re-verifies the transaction
  directly with Paystack or Flutterwave, reconciles pending order and subscription
  attempts, expires completed trials, recognizes due subscription revenue, books
  eligible paid shipments, and syncs courier tracking.
- The worker reads provider credentials and its request-authentication secret
  through the restricted `commerce_get_worker_secret` RPC from Supabase Vault.
- Supabase automatically provides `SUPABASE_URL` and
  `SUPABASE_SERVICE_ROLE_KEY` inside the Edge Function runtime. Do not copy the
  service-role key into Vercel, Vault, browser code, or this repository.

## Required Preview configuration

Configure these as encrypted/sensitive **Preview-only** variables in the Vercel
`commerce-platform` project. Do not create Production values as part of Preview
testing.

| Variable | Preview value |
| --- | --- |
| `COMMERCE_SUPABASE_SECRET_KEY` | Secret key for the dedicated Commerce Supabase project |
| `COMMERCE_PAYMENT_ENVIRONMENT` | `sandbox` |
| `PAYSTACK_SECRET_KEY` | Paystack test secret key |
| `PAYSTACK_WEBHOOK_SECRETS` | One `whsec_...` signing secret copied from Paystack Test Mode; no `whk_...` ID is required. During rotation, use a JSON array of current and previous `whsec_...` secrets. |
| `FLUTTERWAVE_SECRET_KEY` | Flutterwave test secret key |
| `FLUTTERWAVE_WEBHOOK_SECRET_HASH` | Flutterwave sandbox webhook verification hash |
| `SHIPBUBBLE_API_KEY` | Shipbubble sandbox API key |
| `NEXT_PUBLIC_SITE_URL` | The verified Commerce Preview origin |
| `NEXT_PUBLIC_COMMERCE_SUPABASE_URL` | Isolated Preview Supabase URL (not Production) |
| `NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY` | Publishable key for that same Preview project |
| `COMMERCE_SUPABASE_PROJECT_REF` | Exact Preview Supabase project reference |
| `COMMERCE_PAYMENT_WORKER_ENABLED` | `false` until worker, Vault and cron verification pass; only then `true` for Preview |


Paystack's API secret and webhook signing secret are different credentials. The
`whsec_...` value is the only Paystack webhook secret you need to copy from the
dashboard. Paystack supplies the `whk_...` signing key ID in the
`Paystack-Signature` request header. The verifier validates that header against
the configured signing secret; it does not require the key ID to be configured.
Keep old and new secrets in the JSON array during an approved signing-secret
rotation overlap, then remove the old secret.

The app's checkout code fails closed until the matching provider secret and webhook
verification material exist. Never configure sandbox values for Production.

## Supabase Vault entries used by the worker

Create the following secrets in the dedicated Commerce database's Vault. Use the
actual sandbox credentials; placeholders below are instructions, not literal values.

| Vault name | Secret value |
| --- | --- |
| `commerce_project_url` | `https://ooflgfianrnbgtrnispu.supabase.co` |
| `commerce_worker_api_key` | Commerce project's publishable API key (only for the PostgREST/functions `apikey` header) |
| `commerce_worker_header_secret` | A newly generated, high-entropy random value |
| `commerce_paystack_preview_secret` | Paystack test secret key |
| `commerce_flutterwave_preview_secret` | Flutterwave test secret key |
| `commerce_shipbubble_api_key` | Shipbubble sandbox API key |

For an explicitly approved live-payment release, add separate
`commerce_paystack_production_secret` and
`commerce_flutterwave_production_secret` Vault entries. Do not use them in Preview.
The worker maps `provider_environment=sandbox` to the `*_preview_secret` names
and `provider_environment=production` to the `*_production_secret` names; an
unknown environment is rejected.

The Edge Function source does **not** read a
`COMMERCE_WEBHOOK_WORKER_SECRET` function environment variable. The worker
authorization value is read from Vault as `commerce_worker_header_secret` and is
sent by the cron invocation in the `x-worker-secret` header. Do not rely on an
unused Edge Function secret with a similar name.

## Deploy the worker

After all Preview-only Vault entries are present and verified in the dedicated
Commerce project:

```sh
supabase functions deploy commerce-payment-webhook-worker --project-ref <PREVIEW_SUPABASE_PROJECT_REF>
```

The function is configured with JWT verification disabled because it authenticates
each request by constant-time comparison of `x-worker-secret` against the Vault
secret. Do not expose the value in logs or commit it. The built-in Supabase
service-role credential remains inside the function runtime.

## Schedule every minute

Run this only in the dedicated Commerce database, after confirming that pg_cron,
pg_net and Vault are installed. Replace each placeholder with the exact value
stored in the secure credential manager. Do not commit populated SQL.

```sql
select vault.create_secret('https://ooflgfianrnbgtrnispu.supabase.co', 'commerce_project_url');
select vault.create_secret('<COMMERCE_PUBLISHABLE_API_KEY>', 'commerce_worker_api_key');
select vault.create_secret('<HIGH_ENTROPY_WORKER_HEADER_SECRET>', 'commerce_worker_header_secret');
select vault.create_secret('<PAYSTACK_TEST_SECRET_KEY>', 'commerce_paystack_preview_secret');
select vault.create_secret('<FLUTTERWAVE_TEST_SECRET_KEY>', 'commerce_flutterwave_preview_secret');
select vault.create_secret('<SHIPBUBBLE_SANDBOX_API_KEY>', 'commerce_shipbubble_api_key');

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

Before scheduling, confirm the cron job does not already exist. After scheduling,
verify one active job only; inspect `cron.job_run_details`, function logs, queue
depth, oldest queued-event age, retry count, and dead-letter count. Provide alerts
for a failed heartbeat, growing queue age, or a non-empty DLQ.

## Provider webhook URLs

Register these only after the Preview origin is confirmed reachable by provider
webhook services and its deployment protection does not block external POSTs:

- Paystack: `https://<COMMERCE_PREVIEW_ORIGIN>/api/webhooks/paystack`
- Flutterwave: `https://<COMMERCE_PREVIEW_ORIGIN>/api/webhooks/flutterwave`

Never allow Preview to share Production's database. The Vercel branch environment
must explicitly override every Supabase URL, publishable key, project reference and
server secret with values belonging to the isolated Preview project. Do not enable
checkout until the worker and recurring-billing migration have been verified there.

The current rehearsal project is not yet an acceptable Preview target because its
migration history/schema is not aligned and its worker schedule is absent. Use a
disposable local Supabase instance for SQL/browser regression until the rehearsal
baseline is reconciled; only then promote the rehearsal project as the Preview DB.

## Required acceptance before enabling payments

Run genuine provider sandbox tests for success, failure, duplicate delivery,
invalid signature, replayed/expired Paystack signature, mismatched transaction ID,
reference, amount and currency, provider timeout, initialization failure, webhook
queue outage, worker restart, bounded retry, DLQ and operator replay. Confirm that a
browser redirect alone never marks an order paid and that the worker changes payment
state only after provider API verification and exact amount/currency/reference checks.

For fulfilment, test quote expiry/reuse, selected-courier binding, payment-before-
booking, concurrent worker claims, ambiguous carrier timeout (no duplicate booking),
tracking event deduplication, delivery completion, supplier-origin dropshipping,
and tenant/address privacy.
A successful Vercel build is not proof of a live provider or courier transaction.
