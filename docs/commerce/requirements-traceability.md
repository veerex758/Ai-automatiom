## Production Supabase target — 15 December 2026

- The existing Victor `commerce-platform` project is dedicated to Commerce, ACTIVE_HEALTHY and currently connected to Vercel Preview. No second active dedicated Commerce project appears in the verified Victor inventory.
- Production connection variables remain unset. Before release, the owner must decide whether to use the existing dedicated Commerce project for Production as well or authorize a separate Production project. The master brief directs use of an existing Victor project and prohibits creating one as a shortcut.
- The manual release workflow now requires a protected GitHub Production environment allowlist variable, `APPROVED_COMMERCE_PRODUCTION_SUPABASE_PROJECT_REF`, and exact matching with the Vercel Production ref/URL. Known ProofPort/Bistre, Aivanta staging and inactive other-account refs are blocked.
- This remains a release blocker; no Production config was changed and no deployment was triggered.

## Evidence update — 15 December 2026

> This update supersedes the older 14 December migration counts and "invitation migration unapplied" notes below. Older CI identifiers remain historical evidence for the commits they reference.

### Live Preview database / tenancy / privacy

- Dedicated Victor Commerce Preview database ref: `ooflgfianrnbgtrnispu`.
- Current migration ledger: **28 applied migrations**, including `20261214082437_commerce_workspace_invitations` and `20261215073254_commerce_workspace_invitation_fk_indexes`. The invitation migration is applied; it is no longer pending on this Preview database.
- Current schema inventory: **17 Commerce tables, all 17 RLS-enabled, 33 Commerce policies**, with zero rows in the current business-table inventory.
- Invitation index migration was applied to the isolated Preview target and both `created_by` / `accepted_by` indexes were verified.
- Address privacy SQL tests include owner/admin/manager positive reads; ordinary staff, non-member, different merchant and anonymous denial; and public tracking field minimization plus invalid-token resistance. Driver/fulfilment and support access, revoked-staff behavior, export/log/notification leakage and operational reveal auditing remain open.
- Tenant SQL tests run with synthetic records inside a rollback transaction or disposable local CI database. They are not evidence of a live production multi-merchant customer dataset.

### Payment worker and external integrations

- Database CI on feature commit `a0f08f854e08fb81e8145adf43da8ee03321e2d0` passed clean migration replay, security advisor scan, database lint, rollback SQL tests and the competing-worker/process-kill/lease-recovery script.
- The real Edge Function runtime is still absent: no function is deployed, no `cron.job` matching a Commerce webhook worker exists, and the expected Vault names `commerce_project_url`, `commerce_worker_api_key` and `commerce_worker_header_secret` are absent.
- Paystack and Flutterwave code has not been proven against actual sandbox transactions or signed sandbox webhooks. Do not substitute mocked provider success as release evidence.
- Official WhatsApp Business Cloud API/BSP, provider-backed notifications, refund/chargeback workflow, support/admin console and backup restore are still unverified/open.

### Release and current branch

- PR #1 remains open/draft against `main`; no merge has occurred. Production is **NO-GO**.
- Vercel Git-triggered deployments remain disabled. The manual release workflow now gates deployment on explicit owner/branch/phrase authorization, disposable database and worker-recovery tests, and a separate Playwright run against a disposable local Supabase stack.
- A separate dedicated Commerce Production Supabase project is not present in the verified Victor inventory. Production Commerce URL, publishable key and project ref are intentionally unset in Vercel. Do not reuse Preview, ProofPort/Bistre, Aivanta or the inactive other-account project.

# Commerce requirements and acceptance traceability

**Evidence snapshot:** 14 December 2026  
Status terms: **VERIFIED COMPLETE**, **PARTIAL**, **BROKEN**, **MISSING**, **BLOCKED**, **NOT APPLICABLE**. A page existing is not proof of feature completion.

## Requirement register

| ID | Requirement / role | Current evidence | Verification | Status |
|---|---|---|---|---|
| ID-01 | Merchant email sign-up/login/logout | `src/app/actions/auth.ts` | Public Playwright sign-up/login form checks and synthetic user login in `tests/e2e/merchant-lifecycle.spec.ts`; actual email-delivery confirmation remains provider-dependent | PARTIAL |
| ID-02 | Owner/admin/manager/staff permission model | Workspace membership table and role helper; PR #14 adds owner/admin/manager-only POS, order-state and payment-mutation roles with direct SQL-RPC denials for ordinary staff | `supabase/tests/staff_order_pos_authorization.sql`; Application CI `48942457131`; Database CI `48942457141` | PARTIAL; dedicated cashier, fulfilment, support and platform-admin roles remain open |
| ID-03 | Customer / guest identity | Customer table and guest checkout form | Storefront E2E and cross-customer IDOR tests | PARTIAL |
| TEN-01 | Merchant A/B data isolation | PR #20 expanded the rollback-only SQL suite across all 15 workspace-scoped Commerce tables for two synthetic owner tenants and denied authenticated client access to the global webhook ledger | `supabase/tests/tenant_resource_isolation.sql`; PR #20 Application CI `49131525288`; Database CI `49131525323` | PARTIAL; staff/driver/support/admin role combinations, address IDOR, exports/logs and operational privacy tests remain open. No live fixtures were written |
| ONB-01 | Idempotent workspace onboarding | Workspace creation routine creates owner/store/location/channels | `supabase/tests/onboarding_product_editing.sql`; `tests/e2e/merchant-lifecycle.spec.ts` verifies browser setup and persisted owner membership | PARTIAL |
| ONB-02 | Verification, approval and suspension | Not found as a complete state machine | Duplicate, unverified, rejected/suspended tests | MISSING |
| ONB-03 | Staff invitation lifecycle | Merged PR #23 implements owner/admin-only invitation creation/revocation, manager/staff-only roles, seven-day expiry, SHA-256 token hashing, verified-email match, single-use acceptance and safe auth return routing. Application CI `49135837136` and Database CI `49135837172` passed; post-merge Application CI `49136250498` and Database CI `49136250502` also passed. The owner/admin manually shares the generated URL; email delivery is not configured. | `supabase/migrations/20261213165300_commerce_workspace_invitations.sql`; `supabase/tests/workspace_invitations.sql`; PR #23 Application/Database CI | PARTIAL; additive migration is not applied to live Supabase, email delivery is not configured, and KYC/approval/suspension and notifications remain open |
| WS-01 | Merchant dashboard/store/channel settings | Workspace pages and scoped records | Dashboard-to-database reconciliation E2E | PARTIAL |
| CAT-01 | Product create/edit/status/SKU/price | Product page and `update_commerce_product` | SQL onboarding/product tests and `tests/e2e/merchant-lifecycle.spec.ts` create, activate and verify a persisted variant price/SKU | PARTIAL |
| CAT-02 | Product variants/options/categories/tags | PR #16 adds tenant-scoped variant creation and independent edit for name/SKU/price; creation atomically records opening inventory level, adjustment-ledger event and audit event. Duplicate SKU, cross-workspace product/location, negative price/stock and staff denial are covered in `supabase/tests/product_variants.sql`. Customer storefront already selects variants and passes the selected variant ID into server-recalculated checkout. | Product variants SQL suite; Application CI `48996936808`; Database CI `48996936816` | PARTIAL; option groups, customer-visible option metadata, category and tag management remain open |
| CAT-03 | Secure product media | PR #15 implements a private commerce-product-media bucket, workspace/product-scoped generated object paths, database path constraint, owner/admin/manager writes and member-only storage reads; audited RPC attaches/replaces/removes media. Merchant UI uploads/replaces/removes images and creates short-lived private previews; storefront image endpoint checks the public catalogue RPC before server-side delivery. PNG/JPEG/WebP are signature/MIME/dimension checked (maximum 4096x4096, 16 MP), capped at 4 MiB, and sanitized to strip common EXIF/XMP/IPTC/text/unknown metadata. | src/lib/product-media.test.ts; supabase/tests/product_media_storage.sql; `tests/e2e/merchant-lifecycle.spec.ts` corrupt-image rejection; Application CI; Database CI | PARTIAL; malware scanning/re-encoding and broader catalogue coverage remain open |
| INV-01 | Stock locations and stock adjustment ledger | Inventory levels and adjustments exist. PR #16 creates each new variant's opening balance and corresponding `commerce_inventory_adjustments` ledger record in the same transaction, with an audit record and synthetic regression coverage. | `supabase/tests/product_variants.sql`; `tests/e2e/merchant-lifecycle.spec.ts` verifies opening stock, overdraw rejection and persisted adjustment; latest Database CI clean replay/SQL run passed | PARTIAL; full reservation expiry, refund/restock, reconciliation and broader concurrent stock tests remain open |
| INV-02 | Atomic reservations and POS baskets | Order SQL routines lock/validate stock; POS basket routine is idempotent | `supabase/tests/pos_multi_line_orders.sql` | PARTIAL |
| INV-03 | Reservation expiry and recovery | Payment recovery functions exist; complete expiry/compensation policy not proven | PostgreSQL concurrent checkout/expiry tests | PARTIAL |
| STO-01 | Public storefront/public catalogue | Public store pages and curated catalogue RPC | Store publication/storefront SQL tests; `tests/e2e/merchant-lifecycle.spec.ts` publishes synthetic store and browses its catalogue | PARTIAL |
| STO-02 | Search, filters, pagination and persistent cart | Merchant catalogue supports workspace-scoped title search, status filtering and 20-item pagination. PR #17 adds storefront name/description/variant search and a store-scoped browser cart storing only variant IDs and bounded quantities; restoration filters to known in-stock variants and malformed storage is tolerated. | `src/app/(storefront)/storefront-client.tsx`, `storefront-client.test.tsx`; `tests/e2e/merchant-lifecycle.spec.ts` exercises search/no-results/cart restore; Application CI; Database CI | PARTIAL; customer taxonomy/category filters, sorting and pagination remain open |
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
| WEB-02 | Two-worker, lease and worker-restart recovery | PR #16 upgrades the disposable test to start a worker process, verify the active queue claim, prove worker two cannot claim during the lease, kill worker one, wait for the enforced 30-second visibility timeout and prove one safe redelivery. The deployed Edge Function's OS/container restart and live scheduling remain unverified. | `supabase/tests/durable_payment_worker_competition.sh`; Database CI `48996936816` passed | PARTIAL; deployed runtime restart and worker operations remain blocked by missing dedicated project |
| REC-01 | Payment reconciliation for pending outcomes | Reconciliation SQL and worker paths | `supabase/tests/payment_reconciliation_jobs.sql` | PARTIAL |
| REF-01 | Authorized provider refunds and audit | Full refund API/state/approval lifecycle not evidenced | Provider refund sandbox tests and over-refund tests | MISSING |
| POS-01 | Multi-line POS order and stock consistency | Browser cart and atomic SQL routine | `supabase/tests/pos_multi_line_orders.sql` | PARTIAL |
| POS-02 | Cashier permission, cash tender/change, receipt, register and void/refund | Current POS is owner/admin/manager-only; staff denied. Cash tender/change are captured by atomic database RPC with underpayment rollback, idempotency, audit event and invoker-only public wrapper. E2E now verifies cash tender/change, saved paid order and address/contact-safe receipt. Dedicated cashier role, register/session and void/refund remain absent. | `supabase/tests/staff_order_pos_authorization.sql`, `supabase/tests/pos_multi_line_orders.sql`, `supabase/tests/cash_tender_rpc_security.sql`; `tests/e2e/merchant-lifecycle.spec.ts`; Database CI | PARTIAL; remaining POS operating model is open |
| WA-01 | Staff-assisted WhatsApp order capture | Customer matching, order placement, prefilled manual chat; COD removed because collection cannot be verified; bank transfer remains pending | `supabase/tests/whatsapp_order_capture.sql`; `tests/e2e/merchant-lifecycle.spec.ts` verifies pending bank-transfer order and manual handoff; Database CI | PARTIAL; official Cloud API remains WA-02 |
| WA-02 | Official WhatsApp Business API, signed inbound, opt-in and handoff | No Meta/approved BSP webhook/configuration | Test Business account contract/E2E | MISSING |
| NOT-01 | Reliable event-driven notifications/receipts | No fully configured delivery channel evidenced | Email/SMS/WhatsApp delivery/retry/opt-out | MISSING |
| ADM-01 | Platform admin/support/refund/DLQ console | No completed admin console | Role separation, audit, masked PII and pagination tests | MISSING |
| SEC-01 | RLS, validation, rate limits, webhook authenticity and dependency hygiene | RLS, validation, rate limits and webhook signatures exist. Pull-request CI audits high/critical dependency findings; latest Database CI validates a clean replay and SQL role/tenant/privacy tests. Playwright adds cross-merchant receipt/catalogue denial and anonymous merchant-route denial. | Application CI (audit/lint/typecheck/unit/build/Playwright); Database CI (advisors, DB lint, migration replay, SQL and worker recovery) | PARTIAL; full staff/driver/support/admin authorization matrix, secret-history/source scanning, malware scanning, privacy retention and legal review remain open |
| OPS-01 | Worker health, backlog/age metrics, alerting | Operations doc describes desired worker and schedule | Live queue/heartbeat/alert validation | BLOCKED |
| OPS-02 | Backup configuration and isolated restore | No verified restore evidence | Restore into a disposable environment | BLOCKED |
| UX-01 | Responsive/keyboard/screen-reader accessibility | Playwright browser checks exist; full accessibility audit not evidenced | Device/browser/accessibility matrix | PARTIAL |
| PERF-01 | Measured performance/SEO | No measured target evidence | Realistic data, slow network, core web vitals | MISSING |
| REL-01 | Full fault-injection/E2E acceptance | Existing SQL and Playwright coverage is partial | Full test matrix in master prompt | PARTIAL |
| REL-02 | Migration replay and schema lint | Database CI #145 replayed the 25-migration chain in clean local Supabase, passed advisors/DB lint/rollback SQL and worker lease recovery. Dedicated Victor project has all 25 migrations aligned, 17 RLS tables and zero security/health advisor lints. | Database CI #145; remote ledger and live advisor queries | PARTIAL; isolated restore, tenant-role matrix and production-like acceptance remain open |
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
- PR #18 merged feature-only as `ce2cefae442850f03e0d8743e5abb9cfe1c95290`; premium merchant/storefront/marketing/auth UI, responsive layouts, merchant navigation and navigation tests passed Application CI `49017484730` and Database CI `49017484768` on head `009a0cb9f3329027fe0f4e21d450f99ea6c011ce`.
- PR #17 merged feature-only as `d78df22262b4a1e330c41cbd0eba7beeaa23aed9`; customer-facing name/description/variant search, store-scoped cart persistence, invalid-storage handling and out-of-stock controls passed Application CI `49081392806` and Database CI `49081392837` on head `a9a05c1fc50f378818ac5b3a17b9b6316aaf8487`.
- PR #16 merged feature-only as `18019fbc6997623c8654a669c929aad4943dd996`; variant create/edit, opening stock ledger/audit, workspace-scoped catalogue search/status/pagination and actual disposable worker process-kill/lease recovery passed Application CI `48996936808` and Database CI `48996936816` on head `8bb68858176498cc733411b3062aa586109639c6`.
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

### Latest dependency/security verification

- PR #19 was merged into `feat/commerce-foundation` as `d2eb545d6c69cc12f03003cd8c185efc6b6665c6`.
- The final reviewed PR head was `a8682ba6191efd3ef28ba6da415c7278ea9a18a4`. Application CI `49083011109` passed the npm audit gate, Deno validation, lint, type-check, unit tests, production build and Playwright E2E. Database CI `49083011113` passed isolated Supabase startup, full migration replay, security advisors, database lint, rollback SQL suites and competing-worker/lease recovery.
- The lockfile resolves Vitest `4.1.12`, Vite `7.3.8`, PostCSS `8.5.35`; the vulnerable Tinypool package is absent from the resolved tree. The npm audit check is configured to fail on high/critical findings; lower-severity advisories and non-npm risk are not ruled out.
