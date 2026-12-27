# Phase 4 — market expansion and multi-merchant checkout readiness

## Current shipping boundary

Commerce V1 deliberately keeps one store and one merchant per cart, checkout, order, payment attempt and fulfilment flow. Phase 4 improves discovery and catalogue export without changing this invariant.

The existing data model is workspace-centred: products, variants, inventory, orders, customers and the active online-store sales channel belong to a workspace. Public storefront URLs are scoped by workspace and store. A cross-store product listing must therefore not be interpreted as permission to create a cart spanning merchants.

## Search and product discovery

The search ranking is deterministic and explainable:

1. Exact product-title matches and title prefixes rank first.
2. Category and product-tag matches rank above broad description matches.
3. Weighted full-text relevance ranks the remaining matches.
4. Paid-order popularity and recency provide secondary tie-breakers.

Same-store recommendations use current availability, category/tags, recent consented product-view events and paid order lines. They are not personalised machine-learning rankings and do not use protected customer attributes.

## Market expansion gates

Nigeria and NGN remain the only enabled market/currency for the current feed implementation. Other markets must remain feature-disabled until an expansion review records all of the following:

- Confirmed legal, tax, consumer-protection, privacy and product-category requirements for the target country.
- A supported payment provider and settlement/FX design, including failed payment, refund, chargeback and payout reconciliation.
- A verified logistics partner network with coverage, price quotes, tracking, proof of delivery, return handling and service-level monitoring.
- Country-specific currency minor-unit rules, tax-inclusive/exclusive display, invoices and pricing.
- Customer support hours, languages, dispute handling and escalation ownership.
- Merchant onboarding/KYC, sanctions/fraud checks where required, and a supportable payout model.
- Actual pilot demand, successful-delivery rate, refund/return rate, repeat purchase, contribution margin and support workload.

A country code or currency field is configuration, not evidence that Commerce can operate there. No additional country, currency, tax regime, payment route or delivery region is enabled by this phase.

## Multi-merchant checkout decision

Do not add a multi-merchant basket until a separate architecture and commercial review is approved. A future design must not create one payment attempt spanning independent merchant orders unless the payment provider, platform ledger, refunds, settlements and disputes can reconcile every allocation.

Required design work before implementation:

- Cart decomposition into independently addressable merchant sub-orders.
- A parent checkout/session with an idempotent allocation for every child order.
- Payment split/marketplace settlement contracts, platform fees, merchant balances, reserves, failed transfers and payout reconciliation.
- Separate shipping quotes, origins, dispatches, delivery events and proof of delivery per merchant.
- Partial cancellation, partial fulfilment, partial refund, returns and dispute allocation by child order.
- Inventory reservations and rollback per merchant without cross-tenant access.
- Tax/invoice allocation and clear customer-facing support responsibilities.
- Failure recovery when one merchant's stock, courier quote, payment allocation or payout fails while another succeeds.

Until those controls are implemented and audited, the customer must complete one checkout per store. The product page may recommend or link to another store, but the cart does not merge merchants.

## Creator and social-channel posture

Creator and affiliate work is handled through approved affiliate records, tracked share links, commission snapshots, delivery/return windows and append-only ledger entries. Campaign copy remains an approved draft. Social posting, creator payments and ad spend are not automatically executed by Commerce.

## Feed scope

The optional feed is an XML export for active, in-stock product variants from an enabled workspace/store. It reports product/variant identifiers, title, description, category, canonical product URL, image URL, price and availability. Merchants remain responsible for their Merchant Center account, feed diagnostics, shipping/tax settings and item policy compliance. The current endpoint emits NG/NGN only; it does not claim account eligibility or product approval.

## Release evidence

Before enabling expansion or multi-merchant checkout, require separate decisions backed by:

- Application CI and Database CI green on the exact release commit.
- SQL regression tests for tenancy, allocation, idempotency, refunds, returns and ledger reconciliation.
- Browser acceptance for customer and merchant paths.
- Isolated integration tests using the intended payment and logistics sandboxes.
- Observability for delivery, refund, payout, dead-letter and support outcomes.
- A tested backup and restore for the production dataset.
- A written commercial and operational approval from the product owner.

