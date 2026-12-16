# Nigerian Commerce logistics partner integration

**Status:** implementation plan; no provider connection or commercial partnership is claimed.
**Primary integration candidate:** Shipbubble, behind a provider-neutral adapter.
**Secondary candidate:** Sendbox; direct carrier integrations can follow where useful.

## Product decision

Commerce uses partner-first delivery. Merchants sell through independent stores; customers check out on the merchant's storefront. Commerce owns the shipping workflow and customer experience, while a logistics provider supplies courier availability, pricing, shipment booking and carrier tracking.

The platform must not pretend a booking exists until the provider confirms it. A merchant-configured state delivery rate is a temporary/manual fallback, not proof that a courier was booked.

## What exists today

The dedicated Commerce Supabase project currently has:
- 23 public tables, all 23 with RLS enabled, and 40 public policies.
- commerce_store_delivery_rates for merchant-entered Nigerian state fees and delivery windows.
- commerce_dropship_fulfilments with supplier workflow status, carrier text and tracking reference.
- 32 applied migrations, including public account IDs, dropshipping and Nigerian delivery rates.

A server-only Shipbubble client has now been added under src/lib/logistics/shipbubble.ts. It supports address validation, rate requests, shipment creation, paginated shipment listing, package-category and package-dimension reference data, normalized documented statuses, and separate NGN kobo mapping for the customer rate versus provider wallet charge; focused unit tests have been added. This is provider API plumbing only: it is not yet wired into checkout, order actions, or the supplier fulfilment UI. The project still has no normalized shipment/quote tables, no external booking route, and no deployed logistics webhook/reconciliation worker. Supplier fulfilment can still carry a manually entered carrier and tracking reference, but that is not a complete logistics integration. Vercel currently has no Shipbubble or Sendbox credential configured, and no provider sandbox request has been verified.

## Provider shortlist

### Shipbubble — first adapter candidate

Shipbubble documents a REST API at https://api.shipbubble.com/v1. Its documentation covers address validation, rate requests, shipment label creation and tracking. The rate flow returns a request token and courier options; shipment creation uses the request token plus the selected courier's service code and courier ID. The provider's account dashboard issues test and live API keys. Test keys use the sb_sandbox prefix and live keys use sb_prod; requests use a Bearer token.

The official documentation also states that its API currently supports shipping from the account's country of origin. Confirm Nigeria account eligibility, required onboarding, carrier coverage, pricing and service terms with Shipbubble before enabling it for merchants.

Two rate fields must remain separate: the documented rate_card_amount is the amount displayed to the customer, while total is the amount charged from the Shipbubble shipping wallet. They can differ when a courier account is connected. Commerce must convert both NGN major-unit values into kobo and retain the difference for delivery margin reconciliation; never substitute total for the shopper's quote. Shipbubble also documents a seven-day rate-token lifetime and says requests after 6 PM (GMT+1) are scheduled for the following day, so quote expiry and pickup scheduling must be handled explicitly.

### Sendbox — second adapter candidate

Sendbox documents a staging API at https://sandbox.staging.sendbox.co/shipping and production at https://live.sendbox.co/shipping/. Its developer documentation requires an application and access token, and recommends completing testing on staging before production. Add it after the shared adapter contract and first provider acceptance tests exist.

No integration with either company is active until a provider account, credentials, terms and real test bookings are verified.

## Architecture

Use a server-only provider interface so checkout, merchant orders and dropshipping do not depend on a provider's request/response format.

Proposed responsibilities:

- LogisticsProvider: validate/normalize serviceability, request quotes, book a shipment, cancel where supported, retrieve current status and produce a customer-safe tracking URL.
- ShipbubbleProvider: maps Commerce address/package data to Shipbubble address validation, rate request, and shipment label APIs.
- SendboxProvider: later adapter using the Sendbox staging and live base URLs.
- ShipmentService: enforces workspace and fulfilment authorization, idempotency, booking state transitions, provider retries, event deduplication and audit records.
- Store provider credentials only in server-side Vercel environment variables or the dedicated Supabase Edge Function secrets. Never use NEXT_PUBLIC_ for provider credentials.

Suggested environment contract:
- SHIPBUBBLE_API_KEY — server-only; test key in Preview and live key only after release approval.
- SHIPBUBBLE_API_BASE_URL — fixed allow-listed provider base URL; default to the official v1 API host.
- SENDBOX_ACCESS_TOKEN — server-only; staging token in Preview.
- SENDBOX_API_BASE_URL — server-only, allow-listed staging or production host.

Do not accept an arbitrary base URL from a browser request. Use an allow-list to prevent server-side request forgery.

## Quote-to-delivery workflow

1. Merchant configures a real dispatch/pickup address and package defaults; a dropship supplier uses the supplier's own dispatch location.
2. Customer enters delivery address at checkout. Validate and normalize the address; do not expose the full address to unrelated merchant staff or other tenants.
3. Resolve pickup and destination provider address codes. Cache only provider codes and safe address metadata with a documented refresh/expiry rule.
4. Send actual item description, declared value, quantity, weight and dimensions to the provider. Add product/variant shipping weight and package dimensions before requesting live rates; do not invent package weights.
5. Show available courier names, total fees, service type and delivery ETA before the customer pays. Keep a quote token and selected service details server-side and bind them to the cart/order, tenant, origin, destination and short expiry.
6. Recompute or validate the selected quote server-side during order creation. Store the exact shipping amount in minor currency units and include it in the gateway payment amount. Never trust a fee submitted by the browser.
7. After payment is verified, create one idempotent booking per fulfilment package. For dropshipping, the supplier's address is the sender; the reseller is not the pickup origin.
8. Save the provider shipment/order ID, courier, service, tracking number, tracking URL, shipment status and timestamps. Only show a shipment as booked after the provider returns a confirmed success response.
9. Publish status updates to the merchant and a privacy-safe buyer tracking page. A provider event must be deduplicated and authenticated; where webhook signatures or authenticity are not documented/configured, fetch the shipment's current state directly from the provider before applying a transition.
10. Reconcile stale pending bookings and retry only operations with idempotency protection. Never create duplicate labels because a network request timed out.

## Data model to add in a reviewed migration

Do not apply this design directly to the shared database. Implement and test the following additive schema in disposable local Supabase first:

- commerce_logistics_providers: provider key, display name, enabled flag, supported regions and non-secret configuration.
- commerce_shipping_quotes: workspace/store/cart or order scope, provider, origin and destination references, provider quote token (encrypted or minimized where appropriate), selected service, fee in NGN minor units, ETA, expiry and quote state.
- commerce_shipments: workspace, order, optional dropship fulfilment, provider, provider shipment ID, idempotency key, courier/service, tracking number/URL, fee, status and timestamps.
- commerce_shipment_events: shipment, provider event ID, normalized status, event time, safe metadata and processing outcome. Unique provider/event identity prevents duplicate updates.
- Add package weight and dimensions at a clear product-variant or fulfilment-package level; validate positive ranges and explicit units.

Every workspace-owned table must have RLS. Do not expose raw provider payloads, access tokens, recipient addresses or internal shipment credentials through public storefront queries. Customer tracking should use an opaque high-entropy token and return only safe shipment progress.

## Status mapping

Maintain a canonical Commerce status independent of provider vocabulary:

- quote_pending, quoted, booking_pending, booked, picked_up, in_transit, out_for_delivery, delivered, delivery_failed, cancel_pending, cancelled, exception.

Map a provider's statuses in its adapter. Enforce allowed transitions in server/database code. A supplier's manual fulfilment status must not override a provider-confirmed state or mark an order delivered without trusted confirmation.

## Acceptance gates for the first partner

- Sandbox credential is stored only in the Preview server environment.
- Address validation covers Nigerian phone/address formats and invalid/unserviceable locations.
- Rate request rejects missing/invalid weight, dimensions, address codes and expired request tokens.
- Browser cannot change the quote amount, tenant, sender address, selected service or provider booking key.
- Booking happens only after payment verification and is idempotent under duplicate requests and timeouts.
- Provider booking failure leaves a visible recoverable state and never falsely marks an order shipped.
- Duplicate, malformed and untrusted webhook events cannot move a shipment forward; status is verified against the provider.
- A normal merchant order and a supplier-origin dropshipping order both produce the correct sender/receiver pair.
- Two-merchant tests prove that one tenant cannot read or alter another tenant's quotes, shipments, addresses or tracking events.
- Buyer tracking reveals only order reference and safe shipping progress, not supplier costs, merchant-only details or full recipient PII.
- Cancellation, delivery exceptions, retry and reconciliation are tested before live use.

## Delivery sequence

1. Confirm Shipbubble's Nigerian onboarding, carrier coverage, commercial terms and test key.
2. Implement the normalized adapter and deterministic unit tests.
3. Add the additive shipment schema and rollback-only RLS/transition tests.
4. Add merchant shipping settings and checkout quote selection.
5. Add post-payment shipment booking, supplier-origin dropshipping support and buyer tracking.
6. Add verified webhook/poll reconciliation and operations visibility.
7. Run a real provider sandbox shipment end-to-end in Preview; keep Production disabled until reviewed and explicitly approved.

## Release boundaries

- Target only the dedicated Commerce project ooflgfianrnbgtrnispu; never use ProofPort/Bistre or Aivanta resources.
- The Preview and Production environments currently share the dedicated Commerce Supabase database. Schema changes therefore need deliberate coordination; do not apply migrations casually.
- Do not create a production deployment, switch on live payments or register production webhooks until CI, database security, provider sandbox, backup/restore and owner release gates pass.
- Existing merchant-entered delivery rates can remain as a separately labelled manual fallback during the provider rollout; they must not be presented as live courier quotes.
