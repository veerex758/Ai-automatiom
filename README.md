# Commerce Platform

A multi-tenant commerce workspace for merchants, social sellers, SMEs and retailers. Nigeria is the first market, with a path to broader African and global operations.

## Current foundation

- Next.js App Router with server-side Supabase Auth.
- Dedicated commerce-only environment variables and RLS-protected data.
- A Commerce-only data model and RLS boundaries. **The dedicated Commerce Supabase project is not yet provisioned.** Victor's only currently listed project contains Proofport data, so it must not be used as Commerce's production database.
- Owner-only workspace bootstrap, role-based catalog/store permissions, stock adjustments and atomic/idempotent order placement.
- Paystack/Flutterwave checkout foundations, provider-specific signature verification, durable PGMQ webhook queueing, provider API re-verification, bounded reconciliation retries, exact reference/amount/currency matching, and idempotent database processing.
- Merchant UI for signup/onboarding, product catalogue with private product images, independently editable variants, opening-stock ledger entries, title search, status filtering and 20-item pagination, plus stock adjustments, customers, orders, stores/channels, multi-line POS baskets and staff-assisted WhatsApp order capture.
- Vitest unit tests and Playwright browser checks.

## Local setup

    npm install
    cp .env.example .env.local
    npm run dev

Provision a dedicated Commerce Supabase project first, then configure NEXT_PUBLIC_COMMERCE_SUPABASE_URL and NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY from that project. Do not use Aivanta or Proofport credentials, and do not point this app at the existing mixed Victor project. The secret key and payment provider credentials are server-only and must never be prefixed with NEXT_PUBLIC_.

## Database layout

Commerce tables use the commerce_ prefix and privileged helpers live in commerce_private. These namespaces reduce accidental collisions but are not a substitute for database isolation. Commerce must use a dedicated Supabase project with its own Auth users, secrets, storage and data.

Migrations:
- 202612110001_initial_commerce_schema.sql
- 202612110002_commerce_security_indexes.sql
- 202612110003_commerce_catalog_payments.sql
- 202612110004_commerce_payment_webhooks.sql
- 202612110005_commerce_payment_recovery.sql
- 202612110006_commerce_fulfilment_recovery_guards.sql
- 202612110007_commerce_payment_initialization_recovery.sql
- 20261211120000_commerce_storefront_guest_checkout.sql
- 20261211120100_commerce_store_publication.sql
- 20261211121500_commerce_rate_limit_guardrails.sql
- 20261211121700_commerce_guest_payment_retry.sql
- 20261211123000_commerce_order_delivery_addresses.sql
- 20261211124000_commerce_verified_gateway_transactions.sql
- 20261211125000_commerce_multi_line_pos_orders.sql
- 20261211126000_commerce_onboarding_catalog_management.sql
- 20261211150000_commerce_durable_payment_webhook_queue.sql
- 20261211151000_commerce_payment_reconciliation.sql
- 20261211152000_commerce_whatsapp_customer_capture.sql
- 20261212000300_commerce_private_product_media.sql
- 20261212000400_commerce_product_variants.sql

Transactional SQL tests cover tenant isolation, delivery-address privacy, payment failure/retry, verified webhook amount matching, durable queue/DLQ behavior, reconciliation retries, multi-line POS atomicity, WhatsApp capture and idempotent onboarding/product updates. The Database CI workflow recreates a local Supabase stack, applies all migrations, and runs the rollback-based SQL suites; never point it at the shared ProofPort project.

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

Authenticated merchant and guest checkout initiation require COMMERCE_SUPABASE_SECRET_KEY plus PAYSTACK_SECRET_KEY and PAYSTACK_WEBHOOK_SECRETS, or FLUTTERWAVE_SECRET_KEY and FLUTTERWAVE_WEBHOOK_SECRET_HASH. Paystack webhook signing secrets are separate server-only `whsec_` values; they are not the Paystack API secret key. Configure `PAYSTACK_WEBHOOK_SECRETS` as a server-only JSON object mapping each `whk_` key ID to its corresponding `whsec_` secret. Keep both mappings during Paystack's signing-secret rotation overlap, then remove the previous mapping after the overlap ends. Paystack webhooks use the timestamped `Paystack-Signature` header with a five-minute replay window; the deprecated `x-paystack-signature` is accepted only as a fallback when the modern header is absent. Flutterwave uses `verif-hash`. The browser uses only the publishable Supabase key. The database verifies provider transaction, reference, amount and currency before changing payment state. Do not accept a browser redirect as proof of payment.

Provider transaction verification code and unit tests are implemented, but no real or sandbox payment has been executed because Commerce has no isolated database and the Paystack/Flutterwave credentials are not configured. Payment integrations must remain disabled until the dedicated project's secrets and public webhook endpoints are configured and provider sandbox tests pass.

## Production release control

Vercel Git-triggered builds are disabled through repository configuration. Preview deployments are intended to remain disabled, but the project-level Preview toggle has not been independently verified; no Commerce Preview or Production deployment was triggered. The only repository release workflow is .github/workflows/production-release.yml, triggered manually from main. It requires the authorized GitHub actor and the exact approval phrase, reruns lint, unit tests, build and Playwright, then deploys the prebuilt artifact to Production with the configured Vercel token. Never trigger it without explicit production approval.

The Vercel Hobby plan does not offer the advanced deployment-source policy needed for a hard platform-level approval gate. The manual GitHub workflow checks the repository owner, main branch and exact approval phrase; this is the supported release path, but it cannot technically prevent the account owner from deploying manually through Vercel. Do not use the Vercel dashboard or CLI to bypass the workflow.

## Separation

This repository and its feature/commerce-foundation branch are dedicated to this commerce app. The currently connected Victor Supabase project is shared with Proofport and is not approved for Commerce production; provision a dedicated Victor project before connecting database credentials or accepting customer data.

## Dependency security checks

Pull-request CI and the manual Production release workflow run `npm audit --audit-level=high` against the committed lockfile. Dependabot checks npm and GitHub Actions weekly. The current patched test toolchain uses Vitest 4.1.12, Vite 7.3.8 and PostCSS 8.5.35. This npm audit gate does not replace source-code analysis, repository-history secret scanning or a full security review.
