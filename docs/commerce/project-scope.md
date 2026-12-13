# Commerce Platform — canonical project scope

**Evidence snapshot:** 13 December 2026  
**Status:** Working baseline; unknowns remain open until an owner approves them.

## Canonical identity

- Product name in the repository: **Commerce Platform**. Evidence: `package.json` declares `commerce-platform`; the README title is `Commerce Platform`.
- Product purpose in the README: a multi-tenant commerce workspace for merchants, social sellers, SMEs and retailers.
- Repository: `veerex758/Ai-automatiom`. The spelling is exact and verified against GitHub metadata, package manifest, application files and commit history.
- The integrated Commerce implementation is on `feat/commerce-foundation`; PR #1 remains the draft integration request to `main`. PR #23 staff invitations is integrated into `feat/commerce-foundation` as `4d0d43789cffd8479e576e6163ed107991b569aa`.
- Aivanta is a separate application and is not part of this repository's scope.

## ProofPort relationship

ProofPort is a separate product/workstream, not the canonical name of this application. The Commerce README explicitly says the active Victor Supabase project contains ProofPort data and must not be used as Commerce's production database. The inspected live schema contains both `commerce_*` and `proofport_*` objects and shared Auth references. This proves shared infrastructure, not that the two products are the same application.

**Disposition:** Do not use the shared Victor project for Commerce. Do not apply Commerce migrations, fixtures or application writes to it. The dedicated Victor `commerce-platform` project is selected and confirmed as the Commerce database target; only its Commerce-specific variables may be configured there.

## Infrastructure selection evidence — 13 December 2026

- **Vercel Commerce project:** Project `automation` in team `Victor` is Git-linked to `veerex758/Ai-automatiom`. Its only recorded deployment is a READY Production deployment built from the initial `main` commit, not the Commerce feature branch. The repository's `vercel.json` disables Git deployments. Framework metadata remains unset; SSO is documented as enabled for deployments except custom domains. No Commerce custom domain has been verified. No preview or production deployment was triggered.
- **ProofPort-shared Victor Supabase project:** `supabase-bistre-mirror` remains ACTIVE_HEALTHY and contains ProofPort data plus the historical shared Commerce-prefixed schema/Auth. It is prohibited for Commerce migrations, customer records, storage or provider operations.
- **Dedicated Victor Commerce Supabase project:** At the user's explicit direction, `commerce-platform` was created in Victor and verified `ACTIVE_HEALTHY` in `ap-south-1`. It is a distinct Supabase project with separate Auth and Storage. The live target has 25 baseline migrations applied, 16 RLS-enabled Commerce public tables and 32 policies, a private product-media bucket, and main/DLQ webhook queues. The feature branch contains a 26th workspace-invitation migration from PR #23; it is not applied to the live target, whose baseline remains 25 migrations. Read-only checks found no ProofPort/Aivanta tables and zero Auth users, storage objects, workspaces or orders. Security and health advisors return zero lints; project reference remains omitted here.
- **Other connected Supabase organization:** A separate `commerce-platform` project still exists in the email-named organization and remains INACTIVE. It was not restored, migrated or connected.
- **Aivanta exclusion:** The active `aivanta-staging` project and the separate Vercel `ai-automation` project are not Commerce resources. They were not modified or used.
- **Environment evidence:** Vercel's three Commerce-specific Production values—project reference, Supabase URL and publishable key—remain explicitly empty. The server-only Commerce key and Paystack/Flutterwave secrets were not found in the returned variable-name inventory. Generic Supabase integration variables were not reused. The Vercel Preview disable setting remains unverified in the dashboard.
- **Migration version alignment:** Supabase recorded generated execution versions for the 25 baseline migrations. The feature-branch migration files use those exact versions; this was committed as `f4a388bc749ce8885301a164ce24c411ab4ca465`. PR #23's 26th workspace-invitation migration is merged into the feature branch but not applied to the live target; apply only through the approved release/migration process.
- **Disposition:** The shared ProofPort project, inactive non-Victor candidate and all Aivanta resources remain out of scope. The new Victor Commerce database is the sole Commerce database target. Stage 2 and Stage 5 are PARTIAL until the Commerce-only environment variables, preview controls and full target-database isolation tests are verified; worker deployment and external provider testing remain separate gates.

## Product personas and roles

| Persona | Evidence / current implementation | Status |
|---|---|---|
| Merchant owner | `commerce_workspace_members.role = owner`; onboarding creates owner membership | Implemented foundation |
| Merchant admin | Database role `admin`; role-checked actions | Implemented foundation |
| Merchant manager | Database role `manager`; some operational permissions | Implemented foundation |
| Merchant staff | Database role `staff`; broad member-level policies require least-privilege review | Implemented, permissions incomplete |
| Customer / guest buyer | Customer records and guest storefront checkout | Partial |
| Cashier / POS operator | POS page permits owner/admin/manager only; cash received/change are recorded atomically, but no dedicated cashier role or register/session model exists | Partial role and tender support |
| Fulfilment / driver | Order and delivery address data exist, but no assigned fulfilment-user model | Missing |
| Support operator | No separate support role or audited elevated-data workflow found | Missing |
| Platform operator/admin | No complete platform administration console or separated platform role found | Missing |

Do not infer that a role is implemented merely because a page exists. Authorization must be enforced by database policies and server actions.

## Core commerce journey

1. Merchant registers with email/password and verifies email when required by Supabase Auth settings.
2. Merchant creates a workspace; the transaction creates owner membership, a draft main store, a stock location and sales channels.
3. Merchant creates products and variants, sets prices and opening stock, and publishes a store when publication prerequisites are met.
4. Customer opens a public store, browses eligible products, selects quantities and submits guest checkout.
5. The server recalculates prices and reserves stock, creates an order/payment attempt and initializes the selected provider.
6. Paystack/Flutterwave sends a signed webhook. The event is durably recorded and a worker re-verifies the transaction against provider truth before changing payment state.
7. Merchant processes the order and fulfils it through the supported workflow.
8. Customer uses an opaque public order-status link that must not expose contact or delivery-address information.
9. Payment reconciliation and inventory records are compared; discrepancies must go to a manual-review path.

Steps 6–9 are architecture goals, not evidence that production integration, worker deployment or live transactions have been completed.

## Geography, currency and business policy

| Item | Evidence-backed position | Unresolved |
|---|---|---|
| First market | README says Nigeria is the first market | Exact launch regions/cities and legal entity not specified |
| Currency | Workspace onboarding offers NGN, GHS, KES, ZAR and USD. Current guest-checkout SQL and merchant online-provider initialization enforce NGN-only gateway payments. | Full multi-currency provider support, settlement/refunds and sandbox coverage remain unimplemented. Confirm manual cash/bank currency behavior before claiming full multi-currency support. |
| Tax | Not implemented in current MVP | Applicable tax rules and tax-inclusive/exclusive pricing |
| Shipping | README says shipping rates are not part of the current MVP | Carriers, rate model, delivery zones and fees |
| Pickup | Not sufficiently documented in the current product baseline | Whether pickup is a launch fulfilment mode |
| Discounts | Not part of the documented MVP | Whether/when promotions are supported |
| Merchant approval / KYC | Not confirmed in repository requirements | Whether approval or KYC is required and by whom |
| Cancellation / refund rules | Payment recovery foundations exist; business policy is not fully documented | Cut-off windows, partial refund policy and approval matrix |
| Stock reservation expiry | Recovery functions exist; full customer-facing reservation policy is not documented | Timeout and release policy |
| POS offline mode | UI copy identifies a browser-based POS and no device integration | Offline support is not currently in scope/evidence |
| Marketplace settlement | No split payments, escrow, wallets or merchant payout model is claimed | Do not add these without a product decision |

## In-scope capabilities present in the repository

- Merchant authentication and initial workspace onboarding.
- Workspace dashboard, customers, stores/channels and order views.
- Product creation/editing, SKU and price, product status and opening stock.
- Inventory locations, available/reserved stock and audited stock adjustments.
- Public storefront and server-side guest checkout.
- Paystack and Flutterwave initialization, webhook verification and provider API verification foundations.
- Durable webhook event ledger, queue/DLQ and reconciliation SQL foundations.
- Multi-line browser POS order creation.
- Staff-assisted WhatsApp order capture with a pre-filled manual chat handoff.
- Staff invitations were added by PR #23: owners/admins can generate a one-time copy/share link for the `manager` or `staff` role; automatic email delivery is not configured.

## Explicitly not complete / not currently supported

- Automated WhatsApp Business Platform/Cloud API inbox integration.
- Dedicated cashier, assigned fulfilment and support role systems.
- Cash tendered/change, POS register/session and receipt printer/card-terminal integrations.
- Tax, shipping rates, discounts and multi-address delivery.
- Full media-upload management and customer-side advanced catalogue search/filtering.
- Provider-sandbox transaction evidence and live-mode verification.
- Deployed webhook worker/scheduler and measured monitoring/backup restoration.
- Full refunds, support console, notification provider and production launch.

## System context

```mermaid
flowchart TD
  Buyer[Customer / Guest Buyer] --> Storefront[Public Storefront]
  Merchant[Merchant Owner / Staff] --> App[Commerce Next.js App]
  Storefront --> App
  App --> Auth[Supabase Auth]
  App --> DB[(Commerce PostgreSQL)]
  App --> Paystack[Paystack API]
  App --> Flutterwave[Flutterwave API]
  Paystack --> Webhooks[Signed Webhook Routes]
  Flutterwave --> Webhooks
  Webhooks --> Queue[Durable Webhook Queue]
  Queue --> Worker[Supabase Edge Worker]
  Worker --> Paystack
  Worker --> Flutterwave
  Worker --> DB
  App --> POS[Browser POS]
  App --> WA[Staff-assisted WhatsApp capture]
```

**External dependencies:** GitHub Actions, Vercel, Supabase Auth/PostgreSQL/Queues/Edge Functions, Paystack, Flutterwave and (only when officially configured) Meta WhatsApp Business Platform.

**Currency constraint:** Merchants can select NGN, GHS, KES, ZAR or USD at onboarding. This does not imply provider support for every currency. Online gateway checkout is NGN-only in the current SQL and server implementation; do not advertise or accept other online-payment currencies until end-to-end provider verification supports them.
