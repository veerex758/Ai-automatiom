# Customer discovery, merchant growth and transactional notifications

This implementation is additive to the existing Commerce application. It reuses the current workspace, store, product, inventory, order, payment, fulfilment and customer records.

## Customer discovery

- Merchants explicitly opt each active store into Commerce Discover. New stores default to not listed.
- Public discovery includes only products whose store is active and opted in, whose online-store channel is active, whose product is active, and whose variant has available stock.
- Public surfaces include /discover, /categories/{categorySlug}, /p/{workspaceSlug}/{storeSlug}/{productSlug} and the existing /s/{workspaceSlug}/{storeSlug} route.
- Public catalogue RPCs return a limited projection. They do not grant anonymous access to merchant-private tables.
- A product discovered centrally continues into the same merchant-scoped storefront cart and the existing guest checkout. A cart cannot mix merchants.
- Checkout continues to use existing delivery quotes, persisted orders/inventory reservations, Paystack/Flutterwave adapters, provider verification and secure guest order status.

## Merchant acquisition and measurement

- Merchants with the required workspace role can create and revoke tracked store/product links.
- Share actions include the native device share sheet, copy link and WhatsApp deep link. QR codes encode the same public campaign URL.
- Campaign tags are source/medium/campaign/content. Attribution is tagged or direct; the dashboard uses a documented last-touched valid share-link model. It does not infer ad spend or claim multi-touch accuracy.
- Store and product funnel events are optional. The customer must grant analytics consent before events are stored. Declining analytics does not prevent browsing, cart, checkout or order tracking.
- Visitor identifiers are session-scoped and HMAC pseudonyms at rest. Event tables do not store raw IPs, phone numbers, email addresses or raw referrer query payloads.
- Coupons are recalculated from server-side catalogue/order data, rate-limited on preview, reserved idempotently by checkout key, and attached to the pending order/payment attempt before gateway initialization. The database enforces usage limits.
- Reviews can be submitted only for paid order items after delivery has been confirmed; each item can be reviewed once and a merchant must approve a review before publication.

## Transactional SMS notifications

The transactional SMS outbox is independent of marketing analytics and marketing messages.

- commerce_order_addresses.transactional_sms_opt_in defaults to false. Checkout shows an unchecked, optional consent checkbox.
- Payment-confirmed and shipment-status transitions enqueue a deduplicated notification record only for an opted-in customer. An opted-out customer is recorded as suppressed; no SMS is sent.
- The outbox stores order/shipment references, notification type, retry/lease state and provider message reference. It does not store phone numbers, email addresses or message bodies. The worker resolves the phone only when it is ready to send.
- The worker is /api/cron/commerce-notifications. It requires CRON_SECRET, TERMII_API_KEY, TERMII_BASE_URL and a valid approved TERMII_SENDER_ID. It checks the configuration before claiming jobs, so incomplete provider configuration leaves messages queued.
- Jobs use leases, bounded retries/backoff and dead-letter state. Provider acceptance is recorded as sent; it is not proof of handset delivery. The worker is at-least-once across network failure boundaries.
- GitHub Actions runs the dispatcher every five minutes and reuses the established repository variable COMMERCE_OPERATIONS_CRON_URL and secret CRON_SECRET. The variable must be the HTTPS URL for the existing /api/cron/commerce-operations route so the dispatcher can derive the notifications route.

## Required environment and operational gates

| Configuration | Purpose | Current known status |
|---|---|---|
| TERMII_API_KEY | Server-only Termii credential | Preview value present; not independently validated by this implementation |
| TERMII_BASE_URL | HTTPS Termii API root; worker appends /api/sms/send | Preview configured as https://v4.api.termii.com |
| TERMII_SENDER_ID | Approved 3–11 character Termii sender ID | Not configured; sender registration/application is still pending |
| CRON_SECRET | Authenticates the protected notification worker | Existing cron secret entries are present but caller/value matching must be verified |
| GitHub variable COMMERCE_OPERATIONS_CRON_URL | HTTPS operations cron endpoint used by the scheduled dispatcher | Existing variable documented; scheduled dispatch must be verified |

**Do not mark SMS delivery operational until** the sender ID is approved, the correct Preview variables are set, a consented test number receives a provider-accepted SMS, and delivery/retry/dead-letter monitoring is observed. Do not use Production credentials or send live test messages without separate approval.

Email notifications and official WhatsApp Business Platform notifications are not implemented by this outbox. They require their own provider configuration, consent/template policies and delivery verification.

## Verification boundary

The feature branch must pass Application CI, Database CI and browser acceptance before merge. A safe payment end-to-end test also requires an isolated Preview database; the current Preview environment shares the Commerce database with Production, so it must not be used to create test orders or charges. No Production migration, merge, production deployment, real payment or outbound SMS is performed by this implementation branch.


## Campaign drafts and AI copy

- Campaign drafts persist their store, channel, copy, optional tracked-link reference and audience notes in a tenant-scoped table.
- A merchant owner/admin/manager can save a draft with a planned share time (stored in UTC), then explicitly approve it for sharing. Approval is audited and does not automatically send messages, publish posts or spend advertising budget. The planned time is a merchant planning field, not an automated scheduler.
- The campaign copy assistant uses the configured Groq OpenAI-compatible chat-completions endpoint. It requires server-side GROQ_API_KEY and GROQ_MODEL values. The model receives only the selected store name, optional active product facts, channel, requested goal and tone.
- The assistant returns draft copy only. It must not invent stock, prices, discount terms, shipping promises, guarantees, testimonials or product features. The merchant reviews and copies the generated text into a persisted campaign draft before approving it.
- If the Groq configuration is absent, the UI reports that the assistant is not configured; it does not return fabricated AI output.
