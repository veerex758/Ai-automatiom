# Commerce operations runbook

## Operations dashboard

The `/operations` merchant route is restricted to owner/admin users whose authenticated user ID is explicitly present in the server-side `COMMERCE_PLATFORM_OPERATOR_USER_IDS` allowlist. It reports heartbeat freshness, outbound webhook queue depth, dead-letter count, unresolved refund exceptions, unprocessed payment webhook events, and backup/restore evidence.

The dashboard classifies missing worker heartbeat as **not reporting**, stale heartbeats as **stale**, and backup archives without a successful isolated restore as **needs restore test**. It must not display green/healthy merely because an environment variable exists.

Configure `COMMERCE_PLATFORM_OPERATOR_USER_IDS` as a server-only comma-separated allowlist of the exact authenticated user IDs who may view platform-level operations. It is intentionally not a workspace-wide feature flag.

## Worker configuration

- `COMMERCE_WEBHOOK_ENCRYPTION_KEY`: base64-encoded 32-byte AES-256 key used for endpoint secret encryption/decryption.
- `COMMERCE_OUTBOUND_WEBHOOK_WORKER_SECRET`: independent high-entropy secret required by the outbound worker's `x-commerce-worker-secret` header.
- `COMMERCE_PLATFORM_OPERATOR_USER_IDS`: server-only exact user ID allowlist for the Operations dashboard.

Store these only in protected Commerce server environments; do not expose them to browser bundles or reuse secrets from ProofPort or Aivanta.

## Worker heartbeats

- `payment-webhook`: the Supabase Edge Function records a heartbeat after successful or failed batch execution.
- `outbound-webhooks`: the internal worker route records its outcome after processing a batch.
- Heartbeats are telemetry only. Failure to record a heartbeat must never acknowledge or reject a payment event or suppress an outbound delivery result.

## Queue operations

- Payment webhooks use the durable payment queue and a dead-letter queue. Follow `supabase/operations/payment-webhook-worker.md` for deployment and manual recovery.
- Outbound webhooks are at-least-once and use a 90-second lease, retry/backoff and dead-letter state.
- Inspect a dead-letter event before replay. Confirm the receiver is safe to receive a duplicate.
- Refunds in `needs_attention` or `needs_reconciliation` reserve the amount and require provider status retrieval. Do not initiate a second refund while the provider outcome is uncertain.

## Backups and restore drills

Follow `docs/commerce/backup-and-recovery.md`. The workflow remains manual-only until its protected GitHub environment and separate scratch restore target are configured.
