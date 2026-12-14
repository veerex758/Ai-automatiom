# Commerce Playwright acceptance suite

**Purpose:** exercise Commerce through browser-visible workflows against a disposable local Supabase database. This is a development/CI test environment, not the live Commerce Supabase project.

## Safety contract

The merchant lifecycle suite creates synthetic Supabase Auth users and workspace/product/order records. It will run only when both PLAYWRIGHT_BASE_URL and PLAYWRIGHT_SUPABASE_URL use loopback hosts (localhost, 127.0.0.1, or [::1]) and PLAYWRIGHT_SUPABASE_SERVICE_ROLE_KEY is present. The service-role key is read from the local Supabase CLI environment and is never printed or committed.

CI starts a fresh local Supabase stack, applies all repository migrations with supabase db reset --local --no-seed, exports its local API keys only to the test process, executes Playwright, and stops the stack. Do not point these tests at the dedicated Commerce Preview database, the ProofPort-shared database, Aivanta, or Production.

## What the browser suite exercises

tests/e2e/public.spec.ts:
- Public landing page entry points and merchant sign-up/login form contract.
- Paystack and Flutterwave webhooks reject unsigned requests.
- Mobile landing page and authentication card remain within the viewport.
- Public storefront and guest checkout fail closed when their required environment configuration is missing.
- Malformed public order-status tokens are not found.
- Guest payment retry fails closed when payment configuration is missing.

tests/e2e/merchant-lifecycle.spec.ts:
- A synthetic merchant signs in and completes first-time workspace onboarding; the persisted membership must be owner.
- Merchant creates a product with an opening inventory balance, activates it, creates a priced/SKU'd variant, and the database values are checked.
- Corrupt image bytes declared as PNG are rejected before private media upload.
- Inventory opening stock is verified in PostgreSQL; an adjustment that would overdraw stock is rejected; a valid stock adjustment is persisted.
- Owner publishes a store only after the active stocked product exists.
- Customer storefront search finds products/variants, reports no-match state, adds items to cart, and restores the store-scoped cart after reload.
- Guest checkout with missing Paystack sandbox configuration displays an actionable failure and creates no order or stock reservation.
- POS accepts a cash sale, persists the paid order, tender and change amounts, renders a receipt from saved records, and omits delivery-address/contact fields.
- WhatsApp-assisted order capture persists an order with bank-transfer payment pending and exposes only a manually reviewed wa.me handoff. It does not pretend to send the message.
- Merchant order list reflects persisted paid versus pending payment states.
- A second synthetic merchant cannot see the first merchant's catalogue or open its POS receipt.
- Unauthenticated visitors are redirected away from merchant-only dashboard, catalogue, inventory, orders, POS, WhatsApp and store-management routes.

The browser suite uses direct Supabase admin reads only to assert the database outcome of the UI action. Fixture creation uses the local admin API. The browser itself must perform the business actions being tested.

## Run locally

From the repository root, with Docker available:

    npm ci
    supabase start
    supabase db reset --local --no-seed

    eval "$(supabase status -o env)"
    export PLAYWRIGHT_BASE_URL=http://127.0.0.1:3000
    export PLAYWRIGHT_SUPABASE_URL="$API_URL"
    export PLAYWRIGHT_SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
    export NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3000
    export NEXT_PUBLIC_COMMERCE_SUPABASE_URL="$API_URL"
    export NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY="$ANON_KEY"
    export COMMERCE_SUPABASE_SECRET_KEY="$SERVICE_ROLE_KEY"

    npx playwright install --with-deps chromium
    npm run test:e2e
    supabase stop --no-backup

The lifecycle spec is intentionally skipped when the loopback-only Supabase environment is not configured. Existing public smoke tests still run without it. A CI run configures the environment automatically.

## Related lower-level test coverage

Playwright is not a substitute for PostgreSQL tests. The Database CI job replays the migrations into a clean local PostgreSQL/Supabase stack and runs every supabase/tests/*.sql suite, including tenant resource isolation, delivery-address privacy, onboarding idempotency, product variants/media, guest checkout and payment retries, signed webhook amount checks, PGMQ/DLQ/reconciliation, POS atomicity/security, WhatsApp capture, staff invitations, and worker competition/lease recovery.

## Explicitly not proven by this suite

- Genuine Paystack or Flutterwave sandbox transactions, provider-side verification, and signed webhook deliveries. The necessary sandbox credentials are not confirmed; mocked provider success is not accepted as evidence.
- Live payment processing, refunds, chargebacks, settlement, or financial reconciliation with a payment provider.
- Deployment or scheduling of the webhook Edge Function worker, real worker runtime/heartbeat, and alerts.
- Official WhatsApp Business Cloud API/BSP integration, inbound signed webhook, consent lifecycle, deduplication and outbound delivery. Current workflow is staff-assisted/manual.
- Durable email/SMS/push notification delivery and preference/opt-out handling.
- Complete platform-admin/support/driver/fulfilment roles and privileged support workflows.
- Backup restoration proof, measured RPO/RTO, malware scanning and full image re-encoding.
- Full keyboard/screen-reader audit, cross-device matrix beyond configured Chromium profiles, load/performance testing, or qualified legal/compliance review.

These are release blockers, not test passes. Keep Production at NO-GO until the matching provider, operational, security and acceptance evidence exists.
