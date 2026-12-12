# Commerce requirements and acceptance traceability

**Evidence snapshot:** 12 December 2026  
Status terms: **VERIFIED COMPLETE**, **PARTIAL**, **BROKEN**, **MISSING**, **BLOCKED**, **NOT APPLICABLE**. A page existing is not proof of feature completion.

## Requirement register

| ID | Requirement / role | Current evidence | Verification | Status |
|---|---|---|---|---|
| ID-01 | Merchant email sign-up/login/logout | `src/app/actions/auth.ts` | Auth E2E; email redirect and lifecycle tests | PARTIAL |
| ID-02 | Owner/admin/manager/staff permission model | Workspace membership table and role helper; PR #14 adds owner/admin/manager-only POS, order-state and payment-mutation roles with direct SQL-RPC denials for ordinary staff | `supabase/tests/staff_order_pos_authorization.sql`; Application CI `48942457131`; Database CI `48942457141` | PARTIAL; dedicated cashier, fulfilment, support and platform-admin roles remain open |
| ID-03 | Customer / guest identity | Customer table and guest checkout form | Storefront E2E and cross-customer IDOR tests | PARTIAL |
| TEN-01 | Merchant A/B data isolation | Tenant-isolation SQL suite passed in disposable local Supabase Database CI; no shared database was changed | `supabase/tests/tenant_isolation.sql` in Database CI run `48877531605` | PARTIAL; dedicated Commerce project and isolated project-level verification remain blocked |
| ONB-01 | Idempotent workspace onboarding | Workspace creation routine creates owner/store/location/channels | `supabase/tests/onboarding_product_editing.sql` | PARTIAL |
| ONB-02 | Verification, approval and suspension | Not found as a complete state machine | Duplicate, unverified, rejected/suspended tests | MISSING |
| ONB-03 | Staff invitation lifecycle | No complete invitation workflow found | Invite expiry/revocation/acceptance tests | MISSING |
| WS-01 | Merchant dashboard/store/channel settings | Workspace pages and scoped records | Dashboard-to-database reconciliation E2E | PARTIAL |
| CAT-01 | Product create/edit/status/SKU/price | Product page and `update_commerce_product` | `supabase/tests/onboarding_product_editing.sql` | PARTIAL |
| CAT-02 | Product variants/options/categories/tags | Basic variants exist; complete option/category/media model not evidenced | Product/variant E2E | PARTIAL |
| CAT-03 | Secure product media | PR #15 implements a private commerce-product-media bucket, workspace/product-scoped generated object paths, database path constraint, owner/admin/manager writes and member-only storage reads; audited RPC attaches/replaces/removes media. Merchant UI uploads/replaces/removes images and creates short-lived private previews; storefront image endpoint checks the public catalogue RPC before server-side delivery. PNG/JPEG/WebP are signature/MIME/dimension checked (maximum 4096x4096, 16 MP), capped at 4 MiB, and sanitized to strip common EXIF/XMP/IPTC/text/unknown metadata. | src/lib/product-media.test.ts; supabase/tests/product_media_storage.sql; Application CI 48992499873; Database CI 48992499821 | PARTIAL; malware scanning/re-encoding, categories/tags/options and broader catalogue coverage remain open |
| INV-01 | Stock locations and stock adjustment ledger | Inventory level and adjustment tables/actions | Inventory adjustment SQL/E2E | PARTIAL |
| INV-02 | Atomic reservations and POS baskets | Order SQL routines lock/validate stock; POS basket routine is idempotent | `supabase/tests/pos_multi_line_orders.sql` | PARTIAL |
| INV-03 | Reservation expiry and recovery | Payment recovery functions exist; complete expiry/compensation policy not proven | PostgreSQL concurrent checkout/expiry tests | PARTIAL |
| STO-01 | Public storefront/public catalogue | Public store pages and curated catalogue RPC | Store publication/storefront SQL tests | PARTIAL |
| STO-02 | Search, filters, pagination and persistent cart | Not fully evidenced | Customer browse/cart E2E | PARTIAL |
| CHK-01 | Server-calculated guest checkout | Service-role RPC recalculates prices, validates store and reserves stock | `supabase/tests/storefront_guest_checkout.sql` | PARTIAL |
| CHK-02 | Delivery/pickup fees, tax, discounts | README explicitly excludes tax/shipping/discounts/multi-address from MVP | Policy decision and checkout E2E | NOT APPLICABLE to current MVP, revisit before broader launch |
| ORD-01 | Order states and authorized transitions | Order state routines and merchant actions exist | Order lifecycle/role E2E | PARTIAL |
| ADR-01 | Immutable address snapshot and public tracking minimization | Address table and guest status RPC | `supabase/tests/guest_delivery_address.sql` | PARTIAL |
| ADR-02 | Staff/driver/support address least privilege | Merged RLS policy allows owner/admin/manager; ordinary staff and unrelated merchant owners denied. Public status response excludes all tested delivery/contact fields; guessed public tokens resolve no order. | Expanded `supabase/tests/guest_delivery_address.sql`; Application CI `48994577646`; Database CI `48994577702` | PARTIAL; assigned driver/fulfilment access, audited support access, exports/logs/notifications and broader privacy matrix remain open |
| PAY-01 | Internal attempts and provider reference | Payment attempts, internal references and constraints | Payment SQL tests | PARTIAL |
| PAY-02 | Paystack initialization and provider verification | Server-side initialization/verification code | Paystack test credentials + sandbox checkout | PARTIAL |
| PAY-03 | Timestamped Paystack webhook signature | Current fix maps key IDs to one or more `whsec_` secrets | Signature unit tests + GitHub CI; sandbox delivery pending | PARTIAL |
| PAY-04 | Flutterwave initialization/verification/signature | Server code and `verif-hash` verification | Flutterwave sandbox contract/E2E | PARTIAL |
| PAY-05 | Provider configuration, reference format and currency preflight | PR #11 shares provider readiness checks and NGN-only preflight; PR #13 uses `commerce-<32 hex>` for all new provider references, preserves legacy underscore acceptance and aligns guest retry with the provider configuration helper | `src/lib/payments/references.test.ts`; Application CI `48941759275`; Database CI `48941758108`; no external provider transactions | PARTIAL; credentials, webhook endpoints and sandbox remain open |
| WEB-01 | Durable event ledger, PGMQ queue, DLQ and replay | Migrations, worker, operations runbook | `supabase/tests/durable_payment_webhook_queue.sql` | PARTIAL |
| WEB-02 | Two-worker, lease and worker-restart recovery | PR #12 merged to `feat/commerce-foundation` (merge `3322b63241c28d01dabb818a4f7d9a73b4d7e195`); two sessions prove lease exclusion and redelivery after visibility expiry. Actual process-kill and full worker restart injection remain open | `supabase/tests/durable_payment_worker_competition.sh`; Database CI run `48877531605` passed | PARTIAL |
| REC-01 | Payment reconciliation for pending outcomes | Reconciliation SQL and worker paths | `supabase/tests/payment_reconciliation_jobs.sql` | PARTIAL |
| REF-01 | Authorized provider refunds and audit | Full refund API/state/approval lifecycle not evidenced | Provider refund sandbox tests and over-refund tests | MISSING |
| POS-01 | Multi-line POS order and stock consistency | Browser cart and atomic SQL routine | `supabase/tests/pos_multi_line_orders.sql` | PARTIAL |
| POS-02 | Cashier permission, cash tender/change, receipt, register and void/refund | PR #14 restricts current POS operation to owner/admin/manager until a dedicated cashier role exists; direct database access as staff is denied. Tender/change, receipt, register, void/refund remain absent. | `supabase/tests/staff_order_pos_authorization.sql`; Database CI `48942457141` | PARTIAL for role safety; POS tender/register/receipt requirements remain MISSING |
| WA-01 | Staff-assisted WhatsApp order capture | Customer matching, order placement, prefilled manual chat | `supabase/tests/whatsapp_order_capture.sql` | PARTIAL |
| WA-02 | Official WhatsApp Business API, signed inbound, opt-in and handoff | No Meta/approved BSP webhook/configuration | Test Business account contract/E2E | MISSING |
| NOT-01 | Reliable event-driven notifications/receipts | No fully configured delivery channel evidenced | Email/SMS/WhatsApp delivery/retry/opt-out | MISSING |
| ADM-01 | Platform admin/support/refund/DLQ console | No completed admin console | Role separation, audit, masked PII and pagination tests | MISSING |
| SEC-01 | RLS, validation, rate limits, webhook authenticity | Multiple controls and regression SQL tests exist | Supabase advisors, database lint, adversarial tests | PARTIAL |
| OPS-01 | Worker health, backlog/age metrics, alerting | Operations doc describes desired worker and schedule | Live queue/heartbeat/alert validation | BLOCKED |
| OPS-02 | Backup configuration and isolated restore | No verified restore evidence | Restore into a disposable environment | BLOCKED |
| UX-01 | Responsive/keyboard/screen-reader accessibility | Playwright browser checks exist; full accessibility audit not evidenced | Device/browser/accessibility matrix | PARTIAL |
| PERF-01 | Measured performance/SEO | No measured target evidence | Realistic data, slow network, core web vitals | MISSING |
| REL-01 | Full fault-injection/E2E acceptance | Existing SQL and Playwright coverage is partial | Full test matrix in master prompt | PARTIAL |
| REL-02 | Migration replay and schema lint | PR #15 Database CI replayed the full migration chain including the private product-media migration, then passed security advisors, DB lint, every rollback SQL suite and worker lease recovery | Database CI 48992499821 | PARTIAL; only disposable local PostgreSQL was changed; no dedicated Commerce project or production-like schema snapshot |
| REL-03 | Safe release and no automatic deployments | Manual production workflow, Vercel Git builds disabled, previews disabled | Inspect configuration and deployment history | PARTIAL; Hobby platform policy limitation |
| REL-04 | Production deployment and post-release checks | No approved Commerce deployment | Exact-SHA authorized release | BLOCKED |

## State-machine / business-policy decisions still needed

These decisions affect money, privacy, legal compliance or business operations and must not be fabricated:

- Merchant approval/KYC policy and who can suspend/reactivate merchants.
- Fulfilment assignment and the exact delivery-address fields a driver may read.
- Support access model and whether emergency address reveal is permitted.
- Tax, delivery pricing, shipping regions, pickup and refund/cancellation policy.
- Reservation expiry duration and what to do when payment succeeds after stock reservation expiry.
- POS cashier permission, tendered cash/change, register/session, void/refund authorization and receipt content.
- WhatsApp account mapping, customer opt-in, conversation confirmation and human handoff.
- Retention, deletion, export and legal/privacy review requirements for the launch country.

## Latest hardening evidence
- Expanded delivery-address privacy tests on the feature branch: owner/admin/manager positive reads, ordinary staff and cross-merchant denial, public tracking data minimization and guessed-token resistance; Application CI `48994577646` and Database CI `48994577702` passed.

- PR #13 merged feature-only as `ac5d0df854bb22b78eae4628d70b56dd8471a5ce`; new Paystack provider references are hyphen-safe and legacy underscore refs remain accepted. Application CI `48941759275` and Database CI `48941758108` passed.
- PR #14 merged feature-only as `66d495bc174f44bfefa546a2dd4f26bfc0731b7a`; six direct staff RPC operations (single/multi POS, order status, payment retry, reference attachment, initialization failure) are blocked. Application CI `48942457131` and Database CI `48942457141` passed.
- PR #15 merged feature-only as `b60e9c90fa029f7e1e5eeb13304e9ddc244e101b`; private product-media storage, workspace isolation, storefront gating and image metadata sanitization passed Application CI `48992499873` and Database CI `48992499821` on PR head `a50f9c4d450fad80fc1674b64604c45a9fa8bf9a`.

## High-risk acceptance tests

These must run on disposable local PostgreSQL or the dedicated isolated project, never on the shared ProofPort database:

1. Customer A/B; merchant A/B; owner/admin/manager/staff; anonymous; guessed IDs; revoked staff; assigned/unassigned fulfilment; support/admin address matrix.
2. Two workers claim one job; worker termination mid-processing; lease expiry; duplicate event dispatch; provider outage; retry exhaustion; safe DLQ replay.
3. Last-unit race between online checkout and POS sale; cancellation/restock; payment success after reservation expiry.
4. Paystack and Flutterwave sandbox success/failure/cancel/timeout/underpayment/wrong currency/wrong reference/duplicate/forged webhook.
5. POS cash tender/change, duplicate submit, void/refund permissions and receipt; WhatsApp inbound duplicate/invalid signature/opt-out/out-of-stock/handoff.
