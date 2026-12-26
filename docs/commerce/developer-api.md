# Commerce Developer API

The first public API release is intentionally read-only. It gives a warehouse tool, reporting service or trusted integration controlled access to one Commerce workspace without exposing customer contact details, payment credentials or private media.

## Credentials

Create API keys from **Merchant workspace → Developer tools**. Only workspace owners and admins can create or revoke keys.

- Use one key per integration and grant only the required scopes.
- A newly created secret is displayed once. Commerce stores only its SHA-256 digest and a short prefix for identification.
- Keys expire within 1–365 days and can be revoked immediately.
- Each workspace can have at most ten active keys.
- Never put a key in browser JavaScript, a mobile app bundle, a URL, a source repository or a support ticket.

Send the credential as an HTTP bearer token:

```http
Authorization: Bearer cm_live_<secret>
```

## Endpoints

### List products

`GET /api/v1/products?limit=25`

Scope: `catalog:read`.

Returns active products, category/tags and variant identifiers, SKUs, prices and currencies. It does not return private storage paths or customer records.

### List orders

`GET /api/v1/orders?limit=25`

Scope: `orders:read`.

Returns order status, payment status, totals and item snapshots. Customer names, email addresses, phone numbers and delivery addresses are intentionally excluded.

Both endpoints support `limit` from 1 to 100 and an opaque `cursor` returned as `page.next_cursor`. Responses are not cacheable. Each key is rate limited to 60 requests per minute.

## Error contract

- `401`: missing, invalid, expired or revoked key.
- `403`: key does not carry the required scope.
- `400`: invalid limit or cursor.
- `429`: rate limit reached.
- `503`: credential storage, configuration, database read or rate limiting is unavailable.

Do not retry 401/403 responses. Retry 429 after the next minute window. Retry transient 503 responses with bounded exponential backoff and a request ID in your own integration logs.

## Current boundary

This release has no write scopes, customer PII access, payment operations, outbound webhook delivery or extension runtime. Those require separate permission models, event delivery retry/signature handling, idempotency guarantees and audit coverage before activation. An API key is not a substitute for a merchant OAuth consent screen.
