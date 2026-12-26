## Fresh verification correction — 16 December 2026

This section supersedes the earlier migration/table counts and worker/provider statements below where they differ. The older entries are retained as historical evidence, not the latest live state.

### Latest code and Preview build

- Latest verified branch head at the time of this check: `9497b3cb03788942484b902587cb6430f6c021eb` on `feat/commerce-foundation`; PR #1 remains open/draft; `main` is unchanged.
- Vercel Preview deployment: `https://commerce-platform-8b9ij9ylo-victor-35bc.vercel.app`, state READY, built from the exact branch SHA above.
- Vercel build completed: dependency install, npm audit (0 reported vulnerabilities), Next.js compilation, lint/type validation, static page generation and serverless function tracing completed.
- This is a build verification only. The deployment has not had a full browser-based customer/merchant acceptance run, and no real payment or logistics transaction was performed.

### Current dedicated Commerce database

- Project: Victor `commerce-platform`, ref `ooflgfianrnbgtrnispu`.
- Migration ledger: 32 applied migrations; latest migration is `20261216065129_commerce_nigerian_delivery_rates`.
- Public schema: 23 tables; 23/23 have Row Level Security enabled; 40 policies are present.
- The database contains test/operational footprint rows (including workspace/store/catalogue/inventory records); it is not an empty database. No production customer checkout, live payment or carrier-booking test was performed.
- The latest tables include permanent public account IDs, dropshipping supplier listings/imports/fulfilments, and merchant-configured Nigerian state delivery rates.
- Preview and Production Vercel environments point to this same Commerce Supabase project. Do not use Preview for destructive tests or synthetic write-heavy acceptance against this shared database.

### Payment worker and provider credentials

- No Supabase Edge Functions are currently deployed to the dedicated Commerce project; no scheduled pg_cron worker jobs were found.
- The durable payment webhook queue and worker source/runbook exist in the repository, but runtime deployment, scheduling, heartbeat/alerts and DLQ operational acceptance remain outstanding.
- Vercel environment inventory (queried without decrypting values) contains no `SHIPBUBBLE_API_KEY` and no Sendbox token. Paystack secret is present only in Preview; `PAYSTACK_WEBHOOK_SECRETS` is absent. Flutterwave key/hash entries exist but their values/mode were not verified.
- The Shipbubble server-only API client now exists at `src/lib/logistics/shipbubble.ts`, with 12 focused unit tests written. It supports provider address validation, rate quotation, shipment creation, paginated shipment listing, package-category and package-dimension reference data, NGN rate mapping and status normalization. Those unit tests have not yet been executed, and the client is not yet wired into checkout, persisted quote/shipment records, the merchant order UI, supplier-origin fulfilment or buyer tracking. No Shipbubble sandbox request has been made.
- Merchant-entered state delivery rates are still a flat-fee fallback. They are not live courier quotes or proof of shipment booking.

### Current release decision

**Production remains NO-GO.** Do not merge PR #1, promote the Preview build, switch on customer payments, register provider webhooks or deploy the worker until provider credentials, shipment persistence and booking workflows, genuine sandbox payments and carrier tests, isolated database/browser acceptance, restore proof and owner release approval are complete.

---

# Commerce live verification — 16 December 2026

This report records the current Commerce implementation and live checks. Secret values were not decrypted or copied into this report. Only the dedicated Victor Commerce Supabase project was changed. ProofPort/Bistre and Aivanta were not touched.

## Project boundary

- Repository: `veerex758/Ai-automatiom`.
- Feature branch: `feat/commerce-foundation`; PR #1 remains draft/open against `main`.
- Current implementation includes Nigeria-first storefront checkout, merchant operations, permanent account/business IDs, supplier-to-reseller dropshipping, and supplier fulfilment tracking.
- Vercel project: `commerce-platform` in the Victor team.
- Supabase project: Victor organization `commerce-platform`, ref `ooflgfianrnbgtrnispu`. Preview and Production intentionally share this dedicated project.

## Live database release — applied

The owner explicitly authorized applying the two additive migrations after database tests. Both were applied sequentially to the active Victor Commerce database:

| Applied migration | Supabase ledger version |
| --- | --- |
| `commerce_public_account_ids` | `20261216064004` |
| `commerce_dropshipping` | `20261216064024` |

The repository migration filenames were renamed to these exact applied versions to prevent future CLI pushes from trying to apply the migrations again.

Live checks after application:
- Migration ledger: 31 applied migrations.
- Public tables: 22; all 22 have RLS enabled.
- New tables: `commerce_accounts`, `commerce_dropship_profiles`, `commerce_dropship_listings`, `commerce_dropship_imports`, and `commerce_dropship_fulfilments`.
- Five new-table policies were present; an additional policy scopes delivery-address read access to assigned supplier operators.
- Required signup, permanent-ID, source-stock reservation, fulfilment creation/payment advancement and reseller fulfilment-guard triggers are enabled.
- Existing accounts were backfilled: every current account had a unique `NGA-...` ID; every current business had a unique `BIZ-...` ID. The identifiers do not expose the internal Auth UUID.
- There are currently no active dropship listings. A supplier must enable its profile and publish an active, stocked NGN product before resellers can import it.

## Database test evidence

- A combined rollback-only SQL run using the exact account-ID and dropshipping migrations plus both acceptance test files passed against the actual Victor Commerce database. The transaction ended with `ROLLBACK`; the test fixtures and temporary DDL were not retained.
- The first run exposed an RLS-invalid test lookup: a supplier test attempted to read a reseller's order row. The test was corrected to resolve the task through the supplier-visible fulfilment row, then re-run successfully. Supplier isolation remained intact.
- A hosted Database CI run was started on the updated branch. At the time of this report it had not completed the isolated local Supabase stack startup; its migration replay, advisors, database lint and CI SQL steps were still pending. Do not describe this hosted run as green until its final result arrives.
- Application CI had passed the latest completed lint, type-check, unit-test and production-build steps on the earlier test-fix commit. A fresh run started after the migration filename and dashboard updates; it was still in progress at report time.

## Security and performance advisors

- Security Advisor: the remaining warning is `auth_leaked_password_protection` (disabled). Supabase indicates this feature requires a higher plan; no paid upgrade was made.
- Performance Advisor: it reports 14 foreign keys without covering indexes in the newly added dropshipping tables, plus a multiple-permissive-policy note on order-address reads (merchant and assigned-supplier access are intentionally separate). It also reports unused indexes, which are expected before meaningful production traffic. The missing foreign-key indexes are recorded as follow-up performance work; no additional schema changes were made under this authorization.

## Payment, worker and domain readiness

- The webhook worker source exists and is type-checked, but no Commerce Edge Function is deployed, no Commerce cron schedule exists, and the required Vault scheduler secrets are absent.
- Vercel Preview has the Paystack secret entry; Production does not. The modern Paystack signing map `PAYSTACK_WEBHOOK_SECRETS` is absent from the inspected environment inventory. Flutterwave secrets exist in the inventory, but their masked values and mode have not been verified.
- No genuine Paystack or Flutterwave sandbox transaction and signed webhook have been completed.
- `NEXT_PUBLIC_SITE_URL` and `SITE_URL` are absent.
- The intended brand domain `rexnora.xyz` was reported available but has not been purchased, attached or DNS-verified. The current attached Vercel domain remains `automation-hazel-sigma.vercel.app`.
- Vercel Git-triggered deployments remain disabled by `vercel.json`; no Production deployment or PR merge was performed.

## Acceptance gaps

The rollback tests cover account-ID uniqueness/immutability and owner-only reads; supplier listing; reseller import and retail margin; shared supplier stock reservations across resellers; oversell rejection; cancellation/release; simulated verified payment; supplier fulfilment tracking; address-access scoping; and reseller fulfilment guards.

Still open: genuine gateway sandbox/webhook tests, Edge Function worker deployment and schedule, notification delivery, refunds/chargebacks, customer self-service address access, driver/support access roles, export/log/notification address-leakage tests, backup/restore acceptance, broader browser and mobile acceptance, and performance/accessibility testing.

## Release decision

**Production remains NO-GO.** The two requested database migrations are live and validated, but live payments and asynchronous webhook processing are not operationally verified. Do not merge PR #1, register provider webhooks or promote to Production until the remaining operational gates and hosted CI runs are complete and the owner approves the exact release.


## Shipbubble order fulfilment continuation — branch only (16 December 2026)

The following implementation has been added to `feat/commerce-foundation` after the live verification above. It is source code only and has **not** been applied to the shared Victor Commerce database or deployed to Vercel.

- Added `commerce_shipments` with server-only provider request tokens, private address-validation codes, NGN quote options, package details, booking state and shipment tracking.
- Added permission-checked RPCs to save a quote, atomically claim one selected courier, complete a confirmed booking, mark an uncertain provider response for manual reconciliation, and return a safe merchant summary.
- Merchant orders now have a Shipbubble quote form for paid NGN orders. The flow validates the pickup and saved buyer address, requests live NGN quotes, and keeps customer quote and Shipbubble wallet cost separate.
- Booking is deliberately single-attempt. If the provider call or the confirmation write has an uncertain outcome, the shipment is marked `booking_unknown`; operators must reconcile it in Shipbubble before trying anything else.
- The opaque buyer order-status page exposes only confirmed courier name, shipment status, tracking reference and HTTPS tracking URL. It does not return provider request tokens, address-validation codes or delivery contact details.
- Added rollback-only SQL coverage for saved quote binding, one-time booking, ambiguous booking handling, tenant/role checks and public tracking privacy.

### Activation and verification still required

- New migration: `20261216082000_commerce_shipbubble_shipments.sql`.
- SQL test: `supabase/tests/shipbubble_shipments.sql`.
- Server actions: `src/app/actions/shipping.ts`.
- Merchant UI: `src/app/(merchant)/orders/page.tsx`.
- Buyer tracking UI: `src/app/order-status/[publicToken]/page.tsx`.
- The inspected environment inventory did not contain a verified `SHIPBUBBLE_API_KEY`. The integration therefore remains inactive until an owner configures the correct sandbox credential in the Commerce-only server environment.
- No Shipbubble test quote, wallet debit, booking, webhook/status synchronization, or physical delivery has been completed. The provider integration is not yet production-verified.
- The migration and rollback test have not yet completed hosted Database CI on the latest branch head. The previously observed application CI failure was a duplicate text query in the storefront cart subtotal test; that test was updated to use a stable subtotal selector, but the latest commit has no recorded CI result yet.
- Do not apply this migration to the shared Preview/Production database, trigger a deployment, or register provider webhooks as part of this branch-only change.

**Current release decision remains NO-GO for Production.**


### Final code-review correction

- Reseller-origin Shipbubble pickup is now blocked at three layers: merchant UI, the server action, and the database quote RPC. Imported supplier-held inventory must use the supplier's fulfilment workflow.
- The regression was added to `supabase/tests/dropshipping.sql`. The SQL test now verifies ambiguous shipment status through the restricted merchant RPC rather than attempting direct reads from the private shipment table.
- The dropshipping test's anonymous code block delimiters were corrected during review.
- Latest reviewed feature-branch head at this update: `b5915c53b3c549d7d28b344c955e6c412a16fd56`.
- Hosted GitHub Actions has no workflow run recorded for this latest head. The old application failure was isolated to the duplicate subtotal assertion and corrected, but the fix and new Shipbubble SQL suites remain unverified by hosted CI. Do not treat static source review as a successful build/test run.
