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
