# Commerce fulfilment and logistics

**Scope:** delivery pricing, dispatch origins, courier quotes and booking, tracking, supplier-origin dropshipping, returns, refunds and operational recovery.

**Implementation status:** the application, database migrations, worker source and local regression tests are implemented on the Commerce feature branch. This is not the same as a live-provider or production release approval. The connected Commerce project has a separate deployment gate described below.

## Implemented application paths

| Capability | Implementation |
| --- | --- |
| Dispatch settings | `/stores` — workspace-default/supplier pickup address, per-store pickup address, Nigerian state, contact details and parcel defaults. |
| Manual delivery pricing | `/stores` — per-store Nigerian state zones with a customer fee and estimated delivery window. This is a merchant-configured fallback, not a courier quote. |
| Live courier pricing | `POST /api/storefront/shipping/quotes` — server-side Shipbubble address validation and rate requests for supported NGN orders. |
| Courier adapter | `src/lib/logistics/shipbubble.ts` — address validation, rate requests, package reference data, shipment creation and paginated shipment lookup. |
| Merchant dispatch/tracking | `/shipping` — shipment queue, booking state, provider reference, delivery fee versus provider cost, last sync, retry time, exceptions and event timeline. |
| Order workflow | `/orders` — order progression, shipment state and tracking link, return request, approval/rejection and received-goods workflow. |
| Buyer tracking | `/order-status/[publicToken]` — opaque-token status page; courier tracking is queried only for paid orders and excludes recipient contact/address fields. |
| Supplier-origin dispatch | `/dropshipping` — supplier fulfilment must be packed before the reseller's paid shipment becomes eligible for courier booking. |
| Worker | `supabase/functions/commerce-payment-webhook-worker/index.ts` — payment queue processing, provider verification/reconciliation, shipment booking and tracking synchronization. |

## Data model and business invariants

The shipping migrations add:

- `commerce_shipping_origins`: one workspace-default origin and optional store-specific pickup origins.
- `commerce_shipping_quotes`: provider request token, origin/destination provider codes, selected courier/service, cart and destination fingerprints, package snapshot, customer fee, provider wallet cost and expiry/consumption state.
- `commerce_shipments`: tenant and origin workspace, order, quote, idempotency key, courier/service, customer fee, provider cost, provider shipment ID, tracking fields, booking attempts and recovery state.
- `commerce_shipment_events`: workspace-scoped, deduplicated provider event history.

The database and server enforce the following:

1. A quote is created from server-loaded products, variants, weights, quantities, addresses and a selected provider option. Browser-submitted prices, sender identity and provider booking identifiers are not trusted.
2. Quote use is bound to the workspace, store, origin, cart fingerprint, delivery destination, selected courier/service and expiry. The quote is consumed as part of order creation; the order stores the delivery fee in minor currency units.
3. Customer-facing delivery price and the courier account's wallet cost are stored separately. They may differ; neither is substituted for the other.
4. A merchant-origin shipment is queued only after the order has a verified paid state. A dropship shipment also waits until the supplier has packed the relevant fulfilment.
5. Booking claims use database locking and idempotent state transitions. Retryable failures receive bounded backoff. An ambiguous timeout/response is marked for operator verification and is not blindly booked again.
6. Tracking events are fingerprinted and deduplicated. Older provider events cannot downgrade a terminal delivered/cancelled state.
7. Workspace roles govern origin management, order/return operations and shipment reads. Shipping tables have RLS, direct client writes are restricted, and sensitive provider calls are made by server/worker code.
8. Buyer tracking is accessed through a high-entropy public token and returns a limited status payload, not the delivery address or phone number.

The associated SQL tests are `supabase/tests/shipbubble_shipments.sql` and `supabase/tests/commerce_returns_refunds.sql`.

### Delivery handoff OTP

When the carrier reports a shipment delivered, Commerce keeps it in `out_for_delivery` and records the carrier-reported timestamp. The buyer can request a six-digit handoff code from the private order-status page. Commerce sends it out-of-band by SMS to the phone number already saved on the order using Termii's transactional DND route. The code is never returned to the browser, placed in a URL, or shown in the merchant dashboard.

The code expires after 15 minutes, allows at most five incorrect attempts, and can be issued at most three times per shipment with a 60-second resend cooldown. Only an HMAC-SHA-256 hash is stored, keyed by the server-only `COMMERCE_HANDOFF_OTP_SECRET`. The verification transaction locks the shipment and OTP rows, checks tenant scope and payment state, and atomically marks the shipment delivered only after a correct code. Supplier-fulfilment delivery timestamps are updated in the same transaction. Provider delivery alone is not sufficient.

Required server-only settings are `TERMII_BASE_URL` (the per-account base URL from the Termii dashboard), `TERMII_API_KEY`, `TERMII_SENDER_ID` (an approved sender ID) and `COMMERCE_HANDOFF_OTP_SECRET` (at least 32 random bytes). Termii documents the DND route for transactional OTPs and says it must be enabled on the account; generic SMS is not used as a fallback. A provider acceptance response is not proof of handset delivery. SMS delivery receipts are not yet reconciled into Commerce.

The OTP proves access to the saved phone's SMS channel and a successful recipient handoff-code exchange. It does not prove legal identity, age, payment or residence. The private order-status token is still a bearer capability, so keep it confidential; possession of that page alone cannot reveal the OTP. Do not mark an order delivered manually from the order status dropdown; the shipment's handoff verification controls the final shipment state.

### Optional location-assisted delivery validation

At checkout, a customer may tap **Use my current location**. The browser requests geolocation permission only after that direct action. A single reading with device-reported accuracy of 250 metres or better is included in the Shipbubble address-validation request to help resolve the courier destination. The customer may deny permission or continue with the typed address; GPS is not required for checkout.

The reading is held in the active page state only. Commerce does not write raw latitude/longitude to customer, order-address, shipment or tracking tables, and does not run background or continuous tracking. The short-lived delivery quote fingerprint binds the typed address and optional normalized GPS point together so a different point cannot be substituted when the quote is consumed. The raw coordinates are not part of the public buyer-tracking response.

This is a convenience and address-matching signal, **not identity verification, proof of residence, proof of payment or proof of delivery**. Browser geolocation can be inaccurate or spoofed. Payment verification, workspace permissions, provider-confirmed shipment status and a separately implemented handoff proof remain the actual security controls. The coordinates are sent to the configured courier for address validation, so the provider's own privacy and retention terms still apply.

## Returns and refunds

The returns migration `20261218141000_commerce_returns_refunds.sql` adds:

- `commerce_return_requests`: item-level quantity, reason, status, creator/resolver and restock timestamps.
- `commerce_refund_requests`: idempotent provider refund request, reserved refund amount, provider references and reconciliation state.

A return can be requested only for a fulfilled, paid/refunded order line and only for the remaining unreturned quantity. An authorized operator can approve or reject it. Received goods are restocked only when the operator explicitly selects the restock action; the state transition is locked, audited and one-time. Returns do not automatically mean that a payment refund has been made.

Refunds are a separate financial process. Only a verified Paystack or Flutterwave payment can be refunded through this workflow. Amounts reserved by pending/uncertain requests prevent over-refunds. Provider acceptance is not treated as proof of successful repayment; pending outcomes require reconciliation.

**Reverse logistics limitation:** the application currently records and manages customer return requests and inventory receipt. It does not yet create a Shipbubble reverse-shipment label or arrange a courier pickup for returned goods. Do not describe a return request as a booked return shipment.

## Shipbubble integration boundaries

Shipbubble is the first courier adapter. The source implements address validation, rate lookup, label booking, paginated shipment reads and status normalization. It uses server-only credentials and the official API host; browser input cannot select an arbitrary upstream URL.

Current limitations that must remain visible:

- A live Nigeria account, supported origin, carrier coverage, merchant onboarding and commercial eligibility must be verified with the provider before activation.
- Termii DND transactional SMS must be activated for the account and the sender ID approved. The repository does not contain credentials, and live SMS delivery has not been demonstrated by CI.
- No live or sandbox label booking has been evidenced by this source change. A passing unit test or CI build is not a real carrier transaction.
- Tracking currently uses authenticated server-side polling by the worker. Do not accept unauthenticated browser-supplied carrier status as a delivery event.
- In-app cancellation is not implemented. Shipbubble's documented cancellation operation is restricted to scheduled future shipments; verify eligibility and current provider state before any manual cancellation.
- The available public Shipbubble return-rate operation is not equivalent to a reverse-label booking flow. Keep return requests separate until a documented and tested reverse-booking contract exists.
- Sendbox is a future adapter candidate, not an active production integration.

The customer price and provider wallet debit must both be checked during a real sandbox quote/booking. Keep the currency conversion at the API boundary and persist NGN values in minor units.

## Worker deployment and operations

The worker is not an ordinary Next.js route or a Vercel cron endpoint. It must be deployed as the Supabase Edge Function `commerce-payment-webhook-worker` in the dedicated Commerce project. It reads the Shipbubble and payment-provider credentials from Supabase Vault through the restricted worker-secret RPC. A scheduled `pg_cron` job invokes it through `pg_net`.

Follow the exact secrets, deployment, scheduling and verification procedure in [`supabase/operations/payment-webhook-worker.md`](../../supabase/operations/payment-webhook-worker.md). Before enabling the schedule, verify there is not already a duplicate job. Monitor:

- worker heartbeat success and duration;
- oldest webhook/queue item age, queue depth and dead-letter count;
- shipment booking attempts, retry schedule and `booking_unknown` / operator-review count;
- last successful tracking sync and provider API failures;
- provider wallet balance/booking failures and shipment exceptions.

A scheduled job existing is not evidence that it runs successfully. Check `cron.job_run_details`, Edge Function logs and persisted worker heartbeats. Alert on failed heartbeats, old queue items, non-empty dead-letter queues and unresolved ambiguous bookings. Keep provider API keys and worker secrets out of browser bundles, logs, screenshots and commits.

## Required verification and release gates

Run the repository CI on the exact PR head. CI must:

1. Install pinned dependencies and run high/critical dependency audit.
2. Run Deno type checking for the worker, ESLint, TypeScript, Vitest and the production Next.js build.
3. Start a disposable local Supabase project, apply every migration from a clean database, run database lint/advisors and execute every SQL regression file.
4. Run Playwright against loopback Next.js and disposable Supabase only. Synthetic users, workspaces, addresses, orders and stock must never be seeded in the shared Preview/Production database.

Fulfilment browser acceptance must cover:

- saving a store-specific pickup origin and a state-based delivery price, then reloading and proving persistence;
- rejecting checkout when a dispatch origin/valid live quote is absent;
- quote binding, expiry/reuse rejection, invalid address/weight and tampered fee/service input;
- payment-before-booking, concurrent booking claims, retry limits and ambiguous booking recovery;
- merchant shipment status/history, privacy-safe buyer tracking and cross-tenant isolation;
- handoff SMS generation only after the carrier reports out-for-delivery/delivery, expiry, five-attempt lockout, resend limits, tenant isolation and final delivery transition only after OTP verification;
- supplier-origin booking only after the supplier packs;
- return request quantity limits, approval/rejection, received-goods restock exactly once, and separate refund reconciliation.

A real provider acceptance run must then use a Shipbubble sandbox credential stored only in a protected Preview/server secret store. Configure a Termii DND-enabled account, approved sender ID and the four handoff server secrets before running SMS acceptance tests. Verify address validation, a real quote, a real label booking, provider shipment ID, tracking lookup and status synchronization. Do not mark this gate complete from mocked fetch responses alone.

## Connected Commerce project snapshot — 24 December 2026

The connected dedicated project is `ooflgfianrnbgtrnispu`. The live migration ledger was observed through `20261217231545_commerce_storefront_media`; the returns/refunds migration `20261218141000_commerce_returns_refunds` was not present. The project reported no deployed Edge Functions at the time of inspection. Therefore the return/refund tables and automated payment/fulfilment worker must be treated as **not live in that project** until deliberately deployed and verified.

The project’s health advisor returned no health lints. Its security advisor reported **Leaked Password Protection Disabled**; enable this in Supabase Auth before launch. Preview and Production share this Commerce database, so do not apply migrations, deploy a worker, seed fixtures or switch on production courier/payment processing as part of a code-only PR.

The connected database has not been changed by this workstream. Do not claim production readiness until migration application, worker/Vault/cron verification, provider sandbox acceptance, backup/restore evidence and browser acceptance are all complete.
