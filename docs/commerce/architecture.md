# Commerce Platform — architecture and implementation inventory

**Evidence snapshot:** 13 December 2026  
**Source:** Repository `veerex758/Ai-automatiom`, feature branch `feat/commerce-foundation`, plus the connected GitHub/Supabase/Vercel inspection.

## Technology

| Layer | Current implementation |
|---|---|
| Web framework | Next.js 15 App Router |
| UI/runtime | React 19, TypeScript |
| Identity | Supabase Auth with `@supabase/ssr` server-side client |
| Data | Supabase PostgreSQL, migrations, constraints and RLS |
| Privileged database helpers | `commerce_private` schema and server-only/service-role RPCs |
| Durable provider queue | Supabase Queues / PGMQ |
| Background processing | Supabase Edge Function `commerce-payment-webhook-worker` |
| Payment providers | Paystack and Flutterwave server APIs |
| Unit/component tests | Vitest, Testing Library |
| Browser E2E | Playwright |
| Delivery | GitHub Actions; Vercel project |
| Runtime configuration | `.env.example`, Vercel environment scopes, protected production GitHub environment |
| Supabase project identity guard | Runtime server/admin/middleware clients require HTTPS and an exact match between the remote Supabase host and `COMMERCE_SUPABASE_PROJECT_REF`; local loopback URLs are supported |

## Route / workflow inventory

### Public application pages

| Area | Route / implementation | Purpose |
|---|---|---|
| Landing | `src/app/page.tsx` | Product entry |
| Sign up / login | `src/app/signup`, `src/app/login` | Merchant authentication |
| Auth callback | `src/app/auth` | Supabase auth callback |
| Onboarding | `src/app/onboarding` | Workspace first-use setup |
| Public storefront | `src/app/s` and `src/app/(storefront)` | Public store and product shopping |
| Public order tracking | `src/app/order-status` | Opaque guest status link |
| Payment return | `src/app/payments` | Provider redirect/return route |

### Merchant workspace pages

- `src/app/(merchant)/dashboard`
- `src/app/(merchant)/customers`
- `src/app/(merchant)/orders`
- `src/app/(merchant)/products`
- `src/app/(merchant)/inventory`
- `src/app/(merchant)/stores`
- `src/app/(merchant)/pos`
- `src/app/(merchant)/whatsapp`

### Server actions and APIs

| Path | Responsibility |
|---|---|
| `src/app/actions/auth.ts` | Sign-up, sign-in and sign-out |
| `src/app/actions/merchant.ts` | Workspace, catalogue, order, inventory, POS and WhatsApp staff actions |
| `src/app/api/storefront/checkout` | Public guest checkout |
| `src/app/api/webhooks/paystack` | Paystack webhook intake |
| `src/app/api/webhooks/flutterwave` | Flutterwave webhook intake |

The server actions use the verified workspace membership helper. Sensitive operations also require database-side checks; page visibility is not a security boundary.

## Database and ownership model

- Commerce-owned relational tables are namespaced with `commerce_`.
- Privileged functions live under `commerce_private`.
- Workspace ownership is represented by `commerce_workspaces` and `commerce_workspace_members`.
- Existing roles are `owner`, `admin`, `manager`, and `staff`.
- Order lines and payment attempts retain amount/currency snapshots.
- Guest order status uses an opaque token; the public status response is designed to omit customer contact and address fields.
- Delivery addresses are stored separately in `commerce_order_addresses`.
- PR #6's merged migration restricts full delivery-address reads to owner/admin/manager; ordinary staff are denied. Assigned fulfilment/driver access and audited support access are not yet implemented.
- The ProofPort-shared Victor project also contains `proofport_*` objects and shares Auth; Commerce must not use it. Commerce now has a distinct, user-authorized Victor project (`commerce-platform`) with its own Auth and Storage services. Its 23 migrations are applied; all 17 Commerce tables have RLS enabled, the private product-media bucket and both webhook queues exist, and the database contains no users or business records.
- Runtime Supabase clients read only Commerce-specific variables. For remote projects they fail closed unless the URL is HTTPS and the hostname exactly equals `<COMMERCE_SUPABASE_PROJECT_REF>.supabase.co`; local loopback Supabase is allowed for local development. Focused unit tests cover missing/partial configuration, host mismatch, invalid schemes and URL structure.

## Product catalogue variants and management

- Product variants are created and edited through authenticated merchant Server Actions and database RPCs. Database authorization limits catalogue mutation to owner/admin/manager and validates that the product, stock location and variant all belong to the active workspace.
- A new variant inherits the workspace currency. SKU uniqueness is enforced by PostgreSQL; negative price/stock and invalid product/location references are rejected.
- Variant creation writes the variant row, initial inventory level, opening-stock adjustment ledger entry and audit event in one database transaction. Variant edits update name/SKU/price independently and append an audit event.
- Merchant catalogue listing supports workspace-scoped title search, draft/active/archived filter, deterministic ordering and 20-item server-side pagination. Customer storefront selection already carries the selected variant ID into checkout, where price and stock are recalculated server-side.
- Product categories/tags, option groups and richer customer-facing catalogue discovery remain incomplete.

## Product media and storefront image delivery

- Product image objects are stored in the private commerce-product-media Storage bucket; no public bucket policy is created.
- Object paths are constrained to workspace_id/product_id/generated-uuid.ext; database constraints and Storage RLS scope member reads to the owning workspace and writes/deletes to owner/admin/manager.
- The set_commerce_product_media RPC updates the product media pointer and records an audit event. Upload/replace/remove operations are server actions and clean up superseded objects where possible.
- Accepted inputs are PNG, JPEG and WebP, validated against their byte signature, declared MIME type and dimensions (maximum 4096 x 4096 and 16 MP). Raw uploads are capped at 4 MiB; Next.js Server Actions allow 4.4 MB for multipart overhead, below Vercel's standard 4.5 MB function request limit.
- Before upload, server-side sanitization strips common EXIF/XMP/IPTC, PNG text and unknown WebP chunks while retaining standard rendering and colour-profile chunks. Malware scanning and full image re-encoding/transcoding are not implemented.
- Merchant previews use short-lived authenticated signed URLs. Public storefronts receive only a same-origin media route; that route rechecks the public catalogue RPC and serves private object bytes only when the product remains eligible for public display. Storage object keys and privileged credentials are not sent to the browser.

## Payments and asynchronous processing

1. Checkout server actions validate workspace/order/payment state and obtain the internal payment-attempt reference.
2. Server calls the provider initialization API; browser redirects are not accepted as proof of payment.
3. Webhook routes verify provider authenticity using raw request bytes / configured webhook signing material.
4. Valid events are written to an idempotent webhook ledger and queued.
5. The worker claims queued event rows, fetches provider truth and checks reference, transaction ID, amount, currency and status.
6. The worker invokes database processing functions and archives successful jobs.
7. Bounded retry state moves exhausted events to a DLQ; operator procedures are documented in `supabase/operations/payment-webhook-worker.md`.
8. A reconciliation function claims due payment attempts and rechecks uncertain provider outcomes.

**Deployment status:** The worker and scheduled invocation are documented; the isolated Commerce schema and queues now exist, but the Edge Function worker/scheduler are not deployed. No Paystack or Flutterwave sandbox transaction has been executed.

## POS and WhatsApp

- POS is a browser-based, multi-line order form. It validates stock and writes the order atomically with an idempotency key. Cash sales also record tendered amount, change and audit event in the same transaction; underpayment and tender-changing retries fail closed. The public cash RPC is SECURITY INVOKER and calls a private role-checking SECURITY DEFINER implementation.
- Cash amount received/change due are captured server-side in the same transaction as multi-line POS order/stock reservation; underpayment rolls back and the tender is audited. Hardware terminals, printers, drawers, barcode peripherals, dedicated cashier roles, register sessions, receipts, void/refund and offline operation are not implemented.
- WhatsApp is staff-assisted capture. Cash-on-delivery is not offered because collection cannot be independently confirmed; bank transfer remains pending and online payment uses the provider verification flow.
- No Meta Business webhook, signed inbound message, opt-in or automated Cloud API message flow is configured.

## CI and release workflows

- `.github/workflows/ci.yml`: install from lockfile; Deno check; lint; type-check; unit tests; build; Playwright E2E.
- `.github/workflows/database-ci.yml`: start a local Supabase stack; reset only the disposable local database; apply migrations; run security advisors and schema lint; run rollback-based SQL tests.
- The Database CI shell test `supabase/tests/durable_payment_worker_competition.sh` starts a disposable `psql` worker, proves a competing worker cannot claim its leased message, kills the first process, waits the enforced 30-second visibility timeout and verifies exactly one safe redelivery. This does not deploy or terminate the Supabase Edge Function in a target environment.
- `.github/workflows/production-release.yml`: manual workflow from `main` requiring the repository owner and exact release approval phrase; pulls Vercel Production variables; verifies names and Commerce project URL/ref; runs checks; builds and deploys a prebuilt artifact.

Vercel project-level preview deployments have been disabled. Repository `vercel.json` also sets `git.deploymentEnabled: false`. The Vercel Hobby plan does not permit the stronger deployment-source policy API; an owner could technically bypass GitHub controls via dashboard/CLI, so the runbook explicitly prohibits doing so.

## Important environment variables

| Variable | Scope | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SITE_URL` | Public URL setting | Auth callback and provider redirect base |
| `NEXT_PUBLIC_COMMERCE_SUPABASE_URL` | Browser-readable | Dedicated Commerce Supabase URL |
| `NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY` | Browser-readable | Supabase publishable key |
| `COMMERCE_SUPABASE_PROJECT_REF` | Server/CI | Expected dedicated project reference |
| `COMMERCE_SUPABASE_SECRET_KEY` | Server-only | Privileged database operations |
| `PAYSTACK_SECRET_KEY` | Server-only | Paystack API requests and legacy webhook header during transition |
| `PAYSTACK_WEBHOOK_SECRETS` | Server-only | JSON map from Paystack `whk_` key IDs to `whsec_` signing secrets |
| `FLUTTERWAVE_SECRET_KEY` | Server-only | Flutterwave API requests |
| `FLUTTERWAVE_WEBHOOK_SECRET_HASH` | Server-only | Flutterwave webhook verification |

Never put server-only values in `NEXT_PUBLIC_*`, code, logs or this documentation.
