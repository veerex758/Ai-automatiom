# Commerce outbound webhooks

The outbound webhook foundation is implemented on the feature branch. The migration and worker are not deployed or active until the migration is approved/applied and the worker is deployed with its protected secrets.

## Events

Supported event types:

- `orders.created`
- `orders.status_changed`
- `orders.payment_status_changed`
- `products.created`
- `products.updated`

Events are inserted by database triggers in the same transaction as the source order/product change. Unique endpoint/event keys prevent duplicate enqueueing for the same event key. Payloads exclude customer contact details, delivery addresses, payment secrets and private media object paths.

## Endpoint setup

Only workspace owners/admins may create or activate endpoints from **Developer tools → Outbound webhooks**.

- Destinations must be HTTPS public hostnames.
- New endpoints are created disabled.
- The signing secret is displayed once. Commerce stores it encrypted with AES-256-GCM.
- Configure `COMMERCE_WEBHOOK_ENCRYPTION_KEY` as a server-only base64-encoded 32-byte key.
- Configure `COMMERCE_OUTBOUND_WEBHOOK_WORKER_SECRET` as a separate high-entropy secret for the worker's `x-commerce-worker-secret` header.

## Delivery signature

Commerce sends:

- `X-Commerce-Event`
- `X-Commerce-Delivery`
- `X-Commerce-Timestamp`
- `X-Commerce-Signature`

The HMAC SHA-256 signature is calculated over the exact UTF-8 request body with the timestamp prefix:

```text
HMAC_SHA256(secret, timestamp + "." + rawBody)
```

The signature header uses `v1=<hex-digest>`. Verify the signature against the raw request body, require a recent timestamp (for example, within five minutes), compare signatures in constant time, and deduplicate using `X-Commerce-Delivery`. Do not parse/re-serialize JSON before signature verification.

## Delivery lifecycle

The worker claims deliveries with database row locks and a time-limited lease. It resolves A/AAAA records, rejects any private/reserved/local/mixed DNS answer, pins the TLS request to the resolved public IP, enforces a timeout, and does not follow redirects.

- 2xx responses are recorded delivered.
- Non-2xx responses are retried with bounded exponential backoff.
- After 12 attempts the delivery enters dead-letter.
- Owners/admins may manually replay a dead-lettered event.

Deploy the authenticated worker endpoint `/api/internal/outbound-webhooks/worker` and schedule it only after its environment secrets and telemetry migration are configured. This branch has no schedule or live endpoint activation. Delivery is at-least-once: receiving systems must be idempotent.
