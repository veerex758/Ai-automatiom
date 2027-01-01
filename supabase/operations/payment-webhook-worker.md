# Commerce payment and fulfilment worker

This worker is deployed only to the isolated Commerce rehearsal/Preview project
`jrfypotibqlloknhycsi`. Production Commerce remains the separate project
`ooflgfianrnbgtrnispu` and is not changed by this runbook. Never use the
ProofPort-shared `supabase-bistre-mirror` or any Aivanta project.

## Verified Preview state — 2026-12-31

- Rehearsal Supabase is `ACTIVE_HEALTHY`; the recurring-billing, financial-model,
  scheduler-extension and queue-repair SQL are recorded in its migration history.
- The current feature branch has 105 SQL migration files. The rehearsal ledger has
  117 records. See
  `docs/commerce/preview-migration-reconciliation-2026-12-31.csv` for the
  one-to-one mapping: 41 exact version/name matches, 61 timestamp/name aliases,
  three superseded legacy files, and 15 rehearsal-only records. The three
  superseded cashier/staff/multi-workspace migrations must not be replayed or
  fabricated into migration history.
- Branch-scoped Vercel Preview variables point to the rehearsal URL, publishable
  key and project reference; payment environment is `sandbox`. The branch-scoped
  worker flag is `false`. `COMMERCE_SUPABASE_SECRET_KEY` is an intentional
  fail-closed placeholder and must be replaced with a server-only secret key
  generated for this rehearsal project. Never copy the Production key.
- The `commerce-payment-webhook-worker` Edge Function is deployed and active
  (version 2, JWT verification disabled). It authenticates requests using the
  existing high-entropy Vault header secret.
- `pg_cron`, `pg_net` and `pgmq` are installed; both payment queues exist.
  One worker cron job is configured for every minute but deliberately inactive.
- Vault currently contains the rehearsal project URL, publishable API key and
  worker header secret. The Paystack and Flutterwave sandbox API secrets are not
  yet present in Vault, so the worker schedule must remain inactive and
  `COMMERCE_PAYMENT_WORKER_ENABLED` must remain `false`.
- One old Paystack `charge.success` event remains unprocessed in the webhook
  event ledger, but no queue message is currently visible for it. Review that
  event before activating the worker.

Do not point Preview at Production, replay superseded role migrations, or enable
payment retries merely because the Edge Function has been deployed.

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
| `COMMERCE_SUPABASE_SECRET_KEY` | Server-only secret key generated for rehearsal project `jrfypotibqlloknhycsi`; scope it to Preview and this feature branch only. Current value is a fail-closed placeholder. |
| `COMMERCE_PAYMENT_ENVIRONMENT` | `sandbox` |
| `PAYSTACK_SECRET_KEY` | Paystack test secret key; set as a branch-scoped Preview variable after verifying Test Mode. |
| `PAYSTACK_WEBHOOK_SECRETS` | One `whsec_...` signing secret copied from Paystack Test Mode; no `whk_...` ID is required. Set branch-scoped; during rotation use a JSON array of current and previous secrets. |
| `FLUTTERWAVE_SECRET_KEY` | Flutterwave test secret key; set as a branch-scoped Preview variable. |
| `FLUTTERWAVE_WEBHOOK_SECRET_HASH` | Flutterwave sandbox webhook verification hash; set as a branch-scoped Preview variable. |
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

The first three baseline entries below are already installed and verified. Do not
recreate them. Add only the three missing provider sandbox secrets.

| Vault name | Secret value |
| --- | --- |
| `commerce_project_url` | `https://jrfypotibqlloknhycsi.supabase.co` |
| `commerce_worker_api_key` | Commerce project's publishable API key (only for the PostgREST/functions `apikey` header) |
| `commerce_worker_header_secret` | Already installed high-entropy value; keep private and rotate only with a coordinated update |
| `commerce_paystack_preview_secret` | Paystack test secret key (**not yet installed**; required before activation) |
| `commerce_flutterwave_preview_secret` | Flutterwave test secret key (**not yet installed**; required before activation) |
| `commerce_shipbubble_api_key` | Shipbubble sandbox API key (**not yet installed**) |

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

The function has already been deployed to rehearsal. Deploy it again only after
changing its source. Before activating the worker, add and verify both provider
sandbox API keys in Vault and finish the branch-scoped Vercel secret configuration.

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
-- Read-only check: this must return 'preview'; stop on any other result.
select name,
  case when decrypted_secret = 'https://jrfypotibqlloknhycsi.supabase.co'
       then 'preview' else 'STOP: target mismatch' end as destination
from vault.decrypted_secrets
where name = 'commerce_project_url';

-- These baseline entries already exist. Do not recreate or rotate them:
--   commerce_project_url
--   commerce_worker_api_key
--   commerce_worker_header_secret
-- Add only the missing provider secrets through the Preview project's Vault UI:
--   commerce_paystack_preview_secret
--   commerce_flutterwave_preview_secret
--   commerce_shipbubble_api_key
-- Never put populated provider credentials in SQL history.

-- After credentials and sandbox acceptance pass, activate the existing job:
select cron.alter_job(
  (select jobid from cron.job where jobname='commerce-payment-webhook-worker'),
  active := true
);
```

The existing rehearsal job is already configured at `* * * * *` and must remain
`active=false` until the provider secrets below are present, the queued-event
ledger review is complete, and the sandbox acceptance tests pass. Then activate
that same job with the `cron.alter_job(..., active := true)` statement above.
Confirm exactly one job exists and only one is active. Inspect
`cron.job_run_details`, function logs, queue depth, oldest queued-event age,
retry count and dead-letter count. Provide alerts for a failed heartbeat, growing
queue age, or a non-empty DLQ.

## Provider webhook URLs

Register these only after the Preview origin is confirmed reachable by provider
webhook services and its deployment protection does not block external POSTs:

- Paystack: `https://<COMMERCE_PREVIEW_ORIGIN>/api/webhooks/paystack`
- Flutterwave: `https://<COMMERCE_PREVIEW_ORIGIN>/api/webhooks/flutterwave`

Never allow Preview to share Production's database. The feature branch already has
branch-scoped overrides for the rehearsal Supabase URL, publishable key, project
reference, `COMMERCE_PAYMENT_ENVIRONMENT=sandbox`, and
`COMMERCE_PAYMENT_WORKER_ENABLED=false`. Its server-only
`COMMERCE_SUPABASE_SECRET_KEY` is still a fail-closed placeholder; replace it
with a secret API key generated by the rehearsal Supabase project and scope it to
Preview plus this branch. Do not copy Production's key.

The current project is the isolated rehearsal/Preview database. Its recurring
schema and queue repair are applied, the Edge Function is deployed, and the
one-minute cron job is configured but inactive. Before enabling checkout or
activating the job, add `commerce_paystack_preview_secret` and
`commerce_flutterwave_preview_secret` to this project's Vault, set the matching
Paystack/Flutterwave sandbox webhook signing values as branch-scoped Vercel
Preview variables, review the stale unprocessed webhook event, and pass sandbox
acceptance.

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
