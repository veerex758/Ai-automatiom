# Commerce operations runbook

## Operations dashboard

The `/operations` merchant route is restricted to owner/admin users whose authenticated user ID is explicitly present in the server-side `COMMERCE_PLATFORM_OPERATOR_USER_IDS` allowlist. It reports heartbeat freshness, outbound webhook queue depth, dead-letter count, unresolved refund exceptions, unprocessed payment webhook events, and backup/restore evidence.

The dashboard classifies missing worker heartbeat as **not reporting**, stale heartbeats as **stale**, and backup archives without a successful isolated restore as **needs restore test**. It must not display green/healthy merely because an environment variable exists.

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
