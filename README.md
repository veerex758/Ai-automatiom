# Commerce Platform

A multi-tenant commerce workspace for merchants, social sellers, SMEs and retailers. Nigeria is the first market, with a path to broader African and global operations.

## Current foundation

- Next.js App Router with server-side Supabase Auth.
- Dedicated commerce-only environment variables and RLS-protected data.
- A Commerce-only data model and RLS boundaries. **The dedicated Commerce Supabase project is not yet provisioned.** Victor's only currently listed project contains Proofport data, so it must not be used as Commerce's production database.
- Owner-only workspace bootstrap, role-based catalog/store permissions, stock adjustments and atomic/idempotent order placement.
- Server-only payment webhook processing with amount/currency matching, event idempotency and retry support.
- Merchant UI for workspace setup, products, inventory, customers, order intake and store channels.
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

Tenant-isolation tests are in supabase/tests/tenant_isolation.sql. The test runs in a transaction and rolls back its temporary users and data.

## Checks

    npm run lint
    npm test
    npm run build
    npx playwright install --with-deps chromium
    npm run test:e2e

## Customer-facing storefront

Workspace owners and admins can publish a store from **Stores & channels** after at least one active product has available stock. Public URLs use:

    /s/<workspace-slug>/<store-slug>

The public catalogue is returned through a curated RPC. Anonymous browsers do not get direct SELECT access to merchant order or customer tables. Guest checkout calls a server-only service-role RPC that validates the store, recalculates prices from the database, chooses a stock location, reserves inventory atomically, creates the order, and rate-limits requests using an HMAC of the source IP. Repeated submissions with the same idempotency key return the original order instead of creating another charge.

Customers receive an opaque order-status link. It returns the order number, fulfilment status, payment status and total only; it does not expose customer contact information. Failed guest payments can be retried against the same order, provided the original stock reservation remains valid. Duplicate retry submissions reuse the existing pending attempt.

Online guest checkout currently supports NGN and Paystack or Flutterwave. Tax, shipping rates, discounts and multi-address delivery are not yet part of this MVP. Payment configuration is checked before an order is created. If a gateway definitively rejects initialization, the order remains available for a same-order retry; ambiguous gateway timeouts remain pending for reconciliation.

## Payment setup

Authenticated merchant and guest checkout initiation require COMMERCE_SUPABASE_SECRET_KEY plus PAYSTACK_SECRET_KEY and PAYSTACK_WEBHOOK_SECRET, or FLUTTERWAVE_SECRET_KEY and FLUTTERWAVE_WEBHOOK_SECRET_HASH. These values must be added as server-only Vercel Production variables. The browser uses only the publishable key. Webhook handlers verify the provider signature and the database function checks the stored amount and currency before changing payment state. Do not accept a browser redirect as proof of payment.

Payment integrations remain disabled until the merchant's production credentials and verified webhook endpoints have been configured.

## Production release control

Vercel Git builds are intentionally skipped and Preview deployments are disabled. The only repository release workflow is .github/workflows/production-release.yml, triggered manually from main. It requires the authorized GitHub actor and the exact approval phrase, reruns lint, unit tests, build and Playwright, then deploys the prebuilt artifact to Production with the configured Vercel token. Never trigger it without explicit production approval.

The Vercel Hobby plan does not offer the advanced deployment-source policy needed for a hard platform-level approval gate. The manual GitHub workflow is therefore the enforced release path for this repository; do not use the Vercel dashboard or CLI to bypass it.

## Separation

This repository and its feature/commerce-foundation branch are dedicated to this commerce app. The currently connected Victor Supabase project is shared with Proofport and is not approved for Commerce production; provision a dedicated Victor project before connecting database credentials or accepting customer data.
