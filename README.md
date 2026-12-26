# Commerce Platform

A multi-tenant commerce workspace for merchants, social sellers, SMEs and retailers. Nigeria is the first market, with a path to broader African and global operations.

## Current foundation

- Next.js App Router with server-side Supabase Auth.
- Dedicated commerce-only environment variables and RLS-protected data.
- A Commerce-only data model and RLS boundaries. The dedicated Victor `commerce-platform` Supabase project is ACTIVE_HEALTHY and is separate from the ProofPort-shared `supabase-bistre-mirror` project. Use only the dedicated Commerce project; never point this app at the shared ProofPort or any Aivanta project. The live project currently records 27 applied migrations and 17 public Commerce tables, all RLS-enabled and reporting zero rows. This branch contains 28 migration files; the latest invitation foreign-key-index migration is not applied to the live target. The live security advisor currently reports one warning for pg_net installed in the public schema; the health advisor reports no lints.
- Owner-only workspace bootstrap, role-based catalog/store permissions, stock adjustments and atomic/idempotent order placement.
- Paystack/Flutterwave checkout foundations, provider-specific signature verification, durable PGMQ webhook queueing, provider API re-verification, bounded reconciliation retries, exact reference/amount/currency matching, and idempotent database processing.
- Merchant UI for signup/onboarding, product catalogue with private product images, independently editable variants, opening-stock ledger entries, title search, status filtering and 20-item pagination, plus stock adjustments, customers, orders, stores/channels, multi-line POS baskets, cash tender/change recording, workspace-scoped printable POS receipts and staff-assisted WhatsApp order capture.
- Vitest unit tests, PostgreSQL security/concurrency suites, and Playwright desktop/mobile browser checks. The isolated merchant lifecycle coverage and safe local setup are documented in `docs/commerce/playwright-acceptance-matrix.md`.

## Local setup

See [the environment configuration inventory](docs/commerce/environment-configuration.md) for the complete variable reference, current Preview/Production gaps, and GitHub Actions requirements.

    npm install
    cp .env.example .env.local
    npm run dev

Use the dedicated `commerce-platform` project in the Victor Supabase organization for Commerce Preview and its isolated data. The Preview public connection variables are configured for this project; the sensitive server-only Commerce key entry exists but its value has not been independently verified. Do not use the ProofPort-shared `supabase-bistre-mirror`, the inactive Commerce-named project in the other Supabase organization, or any Aivanta credentials/resources. The Production Commerce Supabase URL, publishable key and project reference are intentionally empty; do not deploy or accept production customers until the approved release process is completed. The Supabase secret key and payment-provider credentials are server-only and must never be prefixed with `NEXT_PUBLIC_`. For tests, use disposable local Supabase rather than writing fixtures to the live Commerce target.

## Database layout

Commerce tables use the commerce_ prefix and privileged helpers live in commerce_private. These namespaces reduce accidental collisions but are not a substitute for database isolation. Commerce must use a dedicated Supabase project with its own Auth users, secrets, storage and data.

**Migration files on `feat/commerce-foundation`:**

- `20261213123730_initial_commerce_schema.sql`
- `20261213123756_commerce_security_indexes.sql`
- `20261213123800_commerce_catalog_payments.sql`
- `20261213123811_commerce_payment_webhooks.sql`
- `20261213123814_commerce_payment_recovery.sql`
- `20261213123818_commerce_fulfilment_recovery_guards.sql`
- `20261213123822_commerce_payment_initialization_recovery.sql`
- `20261213123833_commerce_storefront_guest_checkout.sql`
- `20261213123836_commerce_store_publication.sql`
- `20261213123840_commerce_rate_limit_guardrails.sql`
- `20261213123844_commerce_guest_payment_retry.sql`
- `20261213123853_commerce_order_delivery_addresses.sql`
- `20261213123856_commerce_verified_gateway_transactions.sql`
- `20261213123900_commerce_multi_line_pos_orders.sql`
- `20261213123904_commerce_onboarding_catalog_management.sql`
- `20261213123956_commerce_durable_payment_webhook_queue.sql`
- `20261213123959_commerce_payment_reconciliation.sql`
- `20261213124004_commerce_whatsapp_customer_capture.sql`
- `20261213124008_commerce_address_read_roles.sql`
- `20261213124017_commerce_paystack_safe_reference_format.sql`
- `20261213124021_commerce_restrict_staff_pos_fulfilment.sql`
- `20261213124025_commerce_private_product_media.sql`
- `20261213124028_commerce_product_variants.sql`
- `20261213150507_commerce_pos_cash_tender.sql`
- `20261213151027_commerce_cash_tender_invoker_wrapper.sql`
- `20261214082437_commerce_workspace_invitations.sql`
- `20261214082657_commerce_worker_scheduler_extensions.sql`
- `20261214090000_commerce_workspace_invitation_fk_indexes.sql`

**Live database state:** the dedicated Victor Commerce project records 27 applied migrations, with 17 RLS-enabled public tables and zero rows. The branch has 28 migration files, with the latest invitation FK-index migration not applied to the live target. Do not apply branch migrations outside the explicitly approved release/migration process.
Transactional SQL tests cover tenant isolation, delivery-address privacy, payment failure/retry, verified webhook amount matching, durable queue/DLQ behavior, reconciliation retries, multi-line POS atomicity, WhatsApp capture and idempotent onboarding/product updates. The Database CI workflow recreates a local Supabase stack, applies all branch migrations, and runs the rollback-based SQL suites. Application CI now also creates a clean local Supabase stack and runs merchant-lifecycle Playwright; never point these workflows at the shared ProofPort project.

## Checks

    npm audit --audit-level=high
    npm run lint
    npm test
    npm run build
    npx playwright install --with-deps chromium
    npm run test:e2e

## Product variants and catalogue management

Merchants with owner/admin/manager permissions can add named variants with their own SKU, price, stock location and opening stock, then edit each variant's name/SKU/price independently. Variant creation inserts the variant, initial inventory balance, inventory adjustment ledger record and audit event atomically. PostgreSQL enforces unique SKUs; product and stock-location ownership is checked against the authenticated workspace. The merchant catalogue has workspace-scoped product-title search, draft/active/archived status filtering and 20-item pagination. Customer checkout receives the selected variant ID and recalculates price/stock on the server.

Categories/tags, option groups and customer-facing taxonomy filters/sorting/pagination remain open. The public storefront now supports case-insensitive product name/description/variant search and a workspace/store-scoped browser cart that persists only variant IDs and bounded quantities; restored items are limited to currently in-stock catalogue variants. Checkout continues to recalculate price and stock on the server.

## Point of sale

The browser POS supports multi-line baskets, server-validated variant price/stock, idempotent sale submission and cash tendered/change captured in the same transaction as the order and stock reservation. Cash tender is audited, and underpayment or a changed-tender retry is rejected. PR #24 adds a workspace-scoped receipt page that reads saved order/item/payment snapshots, distinguishes paid from pending payment, shows cash received/change where applicable and provides browser printing. The receipt does not expose delivery-address data. Dedicated cashier permissions, register/session management, card-terminal integration, void/refund workflows and offline POS remain incomplete.

## Product images

Product media uses the private commerce-product-media bucket with workspace/product-scoped object paths and Storage RLS. Only owners, admins and managers can upload, replace or remove an image; media pointers are changed through an audited RPC. PNG/JPEG/WebP uploads are validated by file signature, MIME type and dimensions, capped at 4 MiB, and stripped of common EXIF/XMP/IPTC/text metadata before storage. Merchant previews are short-lived signed URLs. Public storefront images are served through a server-side route that rechecks public catalogue eligibility and never exposes private Storage object paths. Malware scanning and full image transcoding remain future hardening.

## Customer-facing storefront

Workspace owners and admins can publish a store from **Stores & channels** after at least one active product has available stock. Public URLs use:

    /s/<workspace-slug>/<store-slug>

The public catalogue is returned through a curated RPC. Anonymous browsers do not get direct SELECT access to merchant order or customer tables. Guest checkout calls a server-only service-role RPC that validates the store, recalculates prices from the database, chooses a stock location, reserves inventory atomically, creates the order, and rate-limits requests using an HMAC of the source IP. Repeated submissions with the same idempotency key return the original order instead of creating another charge.

Customers receive an opaque order-status link. It returns the order number, fulfilment status, payment status and total only; it does not expose customer contact information. Failed guest payments can be retried against the same order, provided the original stock reservation remains valid. Duplicate retry submissions reuse the existing pending attempt.

Online gateway checkout (guest, POS and staff-assisted WhatsApp) currently supports NGN only; workspaces may be configured with other currencies, but non-NGN online provider payments are not supported yet. Tax, shipping rates, discounts and multi-address delivery are not yet part of this MVP. Provider API and webhook-verification configuration must be present before creating an online-payment order. If a gateway definitively rejects initialization, the order remains available for a same-order retry; ambiguous gateway timeouts remain pending for reconciliation.

## Storefront discovery and cart continuity

The public storefront supports product-name, description and variant-name search. The browser cart is scoped by workspace and store and stores only variant IDs with bounded quantities; it does not persist customer contact, delivery-address, payment or price data. Cart restoration ignores unknown or out-of-stock variants and tolerates malformed/unavailable browser storage. The browser cart is a convenience only: checkout remains server-authoritative for stock, prices, order creation and payment state. Category/tag filters, sorting and storefront pagination remain open.

## Payment setup

Authenticated merchant and guest checkout initiation require COMMERCE_SUPABASE_SECRET_KEY plus PAYSTACK_SECRET_KEY and PAYSTACK_WEBHOOK_SECRETS, or FLUTTERWAVE_SECRET_KEY and FLUTTERWAVE_WEBHOOK_SECRET_HASH. Paystack webhook signing secrets are separate server-only `whsec_` values; they are not the Paystack API secret key. Configure `PAYSTACK_WEBHOOK_SECRETS` as one server-only `whsec_...` signing secret. During Paystack's signing-secret rotation overlap, use a JSON array containing the current and previous `whsec_...` values, then remove the previous value after the overlap ends. Paystack supplies the `whk_` key ID in each `Paystack-Signature` header; do not configure or guess it. Paystack webhooks use the timestamped `Paystack-Signature` header with a five-minute replay window; the deprecated `x-paystack-signature` is accepted only as a fallback when the modern header is absent. Flutterwave uses `verif-hash`. The browser uses only the publishable Supabase key. The database verifies provider transaction, reference, amount and currency before changing payment state. Do not accept a browser redirect as proof of payment.

Provider transaction initialization, signature verification, provider API verification and database reconciliation foundations exist. No Paystack or Flutterwave sandbox transaction or signed webhook has been executed yet: provider sandbox credentials and the server-only Commerce service key are not verified as configured. Keep gateway acceptance blocked until credentials are securely configured for the dedicated Commerce project and real sandbox success, failure, timeout, duplicate-event, invalid-signature and reconciliation cases pass. A code path or mocked test is not evidence of a provider transaction.

## Production release control

Vercel Git-triggered builds are disabled through repository configuration. Preview deployments are intended to remain disabled, but the project-level Preview toggle has not been independently verified; no Commerce Preview or Production deployment was triggered. The only repository release workflow is .github/workflows/production-release.yml, triggered manually from main. It requires the authorized GitHub actor and the exact approval phrase, reruns lint, unit tests, build and Playwright, then deploys the prebuilt artifact to Production with the configured Vercel token. Never trigger it without explicit production approval.

The Vercel Hobby plan does not offer the advanced deployment-source policy needed for a hard platform-level approval gate. The manual GitHub workflow checks the repository owner, main branch and exact approval phrase; this is the supported release path, but it cannot technically prevent the account owner from deploying manually through Vercel. Do not use the Vercel dashboard or CLI to bypass the workflow.

## Separation

This repository and its `feat/commerce-foundation` branch hold the Commerce app. The correct database target is the dedicated ACTIVE_HEALTHY `commerce-platform` project in the Victor Supabase organization. The separate Victor `supabase-bistre-mirror` project is shared with ProofPort and is strictly excluded from Commerce. Aivanta's repository, Supabase and Vercel resources are also excluded. The dedicated Commerce project currently has no Auth users, workspaces, orders or media objects; the 28th branch migration remains unapplied. Production variables remain intentionally empty.

## Dependency security checks

Pull-request CI and the manual Production release workflow run `npm audit --audit-level=high` against the committed lockfile. Dependabot checks npm and GitHub Actions weekly. The current patched test toolchain uses Vitest 4.1.12, Vite 7.3.8 and PostCSS 8.5.35. This npm audit gate does not replace source-code analysis, repository-history secret scanning or a full security review.
