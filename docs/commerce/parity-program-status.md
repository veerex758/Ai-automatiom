# Commerce competitive-parity engineering status

**Evidence date:** 18 December 2026

**Code branch:** `feat/commerce-parity-hardening`, based on `feat/commerce-foundation`
**Scope:** Engineering progress and release evidence for the nine Shopify-competitive workstreams. This document deliberately separates source-code implementation from live-provider and production verification.

## Current branch changes

- The Store Builder editor and public storefront now share the same presentation-class/style builder. Custom content pages use one page-body renderer in editor preview and on the published route. The shared header supports the correct preview/public links, and the editor receives the real workspace name.
- A merchant Analytics page is available at `/analytics` for owner, admin and manager roles. It reports a rolling 30-day paid-revenue trend, comparison with the preceding 30 days, average order value, verified paid-order count, repeat purchasers within the period, channel sales, top products, cancellations and low-stock variants. Queries are workspace-scoped and do not select customer contact or address fields. A warning is shown when source queries hit the configured row limits. Aggregation logic has dedicated tests for period boundaries, paid-only revenue, currency filtering, channel attribution, repeat purchases and top-product ranking.
- A new SQL migration (`20261218141700_commerce_consolidate_order_address_select_policies.sql`) consolidates the two existing authenticated SELECT policies on `commerce_order_addresses` without changing their authorization intent. It permits workspace owner/admin/manager access OR an assigned supplier owner/admin/manager with an active dropship fulfilment. A schema regression test checks the single-policy contract.
- Node 25's placeholder global `localStorage` was causing existing storefront tests to fail. Storefront tests now install a deterministic Storage mock rather than relying on that environment-specific placeholder.

## Workstream assessment

| Workstream | Existing foundation / branch result | Still required before completion |
|---|---|---|
| Storefront editor/live parity | Shared homepage sections, product grid, theme presentation and custom-page rendering are aligned in source. New renderer and presentation regression tests pass. | Real browser visual comparison at desktop/mobile widths, including theme presets, image loading, empty/error states and checkout controls. |
| Commerce engine | Products, variants, inventory, customer/order records, category/tag taxonomy and variant-option validation exist. Structured option values and dedicated cashier-role migration/tests are present in the branch. | Hierarchical taxonomy, collections, bulk import/export validation, richer merchandising rules and full role/permission matrix still need closure. Branch-only migrations must be reviewed and replayed in CI before any release. |
| Payments | Paystack/Flutterwave checkout and signed webhook handling, durable queue/recovery code and payment reconciliation exist in source. Payment worker remains fail-closed. | Genuine Paystack and Flutterwave sandbox transactions, signed callback tests, refund lifecycle against provider sandbox, timeout/duplicate/reversal recovery, and active worker/scheduler proof. The live Supabase Edge Function inventory is empty. No genuine provider transaction was run in this task. |
| African operations | Browser POS, multi-line counter orders and cash tender are implemented. Human-reviewed bank-transfer confirmation exists in a branch-only migration. WhatsApp order capture is currently staff-assisted. | Official WhatsApp Cloud API integration with merchant opt-in, templates, inbox sync and delivery callbacks; full cashier sessions/register lifecycle; verified bank API/open-banking provider integration. Manual bank confirmation is not bank API verification. |
| AI operations | AI-generated storefront/catalogue drafts are validated and rate-limited. | A complete operational agent needs read/action tool registry, workspace-scoped context, permission checks per tool, explicit approval for sensitive writes, idempotency, audit trails, safe execution, rollback/recovery and evaluations. Draft generation is not that agent. |
| Merchant analytics | New 30-day analytics view, previous-period comparison, daily paid-revenue chart, channel mix, top products, repeat purchasers, cancellations and low-stock signals. | Database-side aggregation for large merchants, COGS/margins, refunds/net sales, tax, cohort/retention analysis, customer segments, conversion funnels, forecast confidence and exportable scheduled reports. Current view is operational reporting, not audited accounting. |
| Logistics | Provider-neutral direction and Shipbubble adapter, Nigerian delivery rates, quote/shipment schema and shipping authorization code exist. | Complete quote-to-checkout/order-to-booking integration, shipment event polling/webhooks, idempotent booking/reconciliation, buyer tracking privacy tests and a real Shipbubble sandbox booking. Credentials and provider eligibility have not been verified in this task. |
| Security | Live database inspection found 27 public Commerce tables and all 27 have RLS enabled. Existing tenant isolation and workflow SQL tests are in the repository. | Run all role/resource isolation tests on disposable DB, finish support/driver/export/log privacy matrix, execute independent penetration testing, resolve advisor findings and enable plan-supported leaked-password protection. The address-policy consolidation migration is branch-only. |
| Developer ecosystem | Read-only `/api/v1/products` and `/api/v1/orders` with expiring scoped keys exist. Signed outbound webhook endpoint/queue/worker source exists. | Apply/replay reviewed migrations in CI, deploy and authenticate the worker, verify delivery/retry/DLQ/manual replay end-to-end, add webhook event coverage, write scopes/OAuth consent, public API versioning/limits/SDKs and extension governance. Live Edge Function inventory is empty. |

## Live infrastructure evidence — read-only

- Dedicated Victor Supabase project `commerce-platform` (`ooflgfianrnbgtrnispu`) is `ACTIVE_HEALTHY`, region `ap-south-1`.
- The live migration ledger reports 40 applied migrations, latest `20261217231545_commerce_storefront_media`.
- The live public-table inventory reports 27 Commerce tables; all 27 have RLS enabled. The live project contains a small amount of existing workspace/demo data; it is not an empty database.
- Supabase Edge Function inventory is empty. The payment/webhook worker is not running as a deployed Edge Function.
- Supabase Advisor currently reports a warning for disabled leaked-password protection and a performance warning for multiple permissive authenticated SELECT policies on `commerce_order_addresses`. The new branch migration addresses the latter when it is reviewed and applied; it does not address the plan-level leaked-password setting.
- Vercel environment-variable inventory was inspected without decrypting secrets. The payment worker flag is explicitly `false` in Preview and Production, and Preview payment mode is `sandbox`. Paystack secret-key metadata is Preview-only; Flutterwave key metadata exists in Preview, Production and Development. Presence of a variable name is not proof that its secret value is valid, sandbox-scoped or operational. No `COMMERCE_AI_*`, WhatsApp/Meta or bank-API variable names were found in the current Commerce project inventory. No secret values were read or reproduced.
- No database migration was applied, no provider transaction was initiated, no production environment variable was changed, no Vercel deployment was created by this work, and no branch was merged.

## Verification performed on this branch

- `npm run lint` — passed.
- `npm run typecheck` — passed.
- `npm test -- --reporter=dot` — 31 test files, 176 tests passed.
- `npm run build` — passed; the build includes `/analytics` and the public storefront routes.
- `git diff --check` — run as part of final review; rerun after any additional changes.

The environment has no Docker daemon, so a local Supabase database replay and SQL integration suite could not be run in this workspace. The SQL migrations and database tests must pass the repository's disposable-database CI before merge.

## Release posture

**Production is not certified by these code checks.** Keep payment workers disabled until provider secrets, secure invocation, migration replay, sandbox transactions, recovery tests and scheduler health are proven. Keep WhatsApp, bank APIs and courier booking disabled until their provider accounts, credentials, event verification and end-to-end acceptance tests exist. Do not apply branch migrations to the shared Preview/Production Commerce database until the approved release workflow and migration review pass.
