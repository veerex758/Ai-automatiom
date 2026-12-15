## Production target clarification — 15 December 2026

- The active Victor `commerce-platform` Supabase project (`ooflgfianrnbgtrnispu`) is a dedicated Commerce project, not a ProofPort/Aivanta resource. It is the only active dedicated Commerce project found in Victor and is currently used by Vercel Preview.
- Vercel Production's Commerce URL, publishable key and project-ref settings are intentionally unset. This does not establish that a second Supabase project must be created; the master brief says to use an existing Victor project and not create a new project as a shortcut.
- Release is blocked until the owner decides whether the existing dedicated Commerce project is approved for Production or a separately isolated Production resource is explicitly approved. No configuration has been changed.
- The manual workflow requires `APPROVED_COMMERCE_PRODUCTION_SUPABASE_PROJECT_REF` in the protected GitHub Production environment and exact-matches it against the Vercel Production Commerce ref. The shared Bistre/ProofPort project, Aivanta staging project and inactive other-account Commerce candidate are denylisted.

## Evidence update — 15 December 2026

> This is the latest live-state addendum and supersedes older counts or project labels below. It records configuration and metadata only; secret values are never inspected or printed.

### Verified targets and isolation

- GitHub repository: `veerex758/Ai-automatiom`; active engineering branch `feat/commerce-foundation`; PR #1 remains draft/open and `main` is unchanged.
- Vercel project: `commerce-platform` in the Victor team, project ID `prj_jAXOeBbEgFZBlULGbLNiqEZTiIIP`, linked to the Commerce repository. The project uses Next.js and Node 22.
- `vercel.json` has `git.deploymentEnabled: false`; Git-triggered deployments remain disabled.
- Dedicated Supabase project: Victor `commerce-platform`, project ref `ooflgfianrnbgtrnispu`, status `ACTIVE_HEALTHY`.
- ProofPort-shared `supabase-bistre-mirror` and Aivanta projects remain untouched.

### Live database inventory

- **28 applied migrations**, latest: `20261215073254_commerce_workspace_invitation_fk_indexes`.
- **17 Commerce tables**, **17 RLS-enabled**, and **33 Commerce RLS policies**.
- The 17 Commerce tables currently report zero rows.
- The new `commerce_workspace_invitations_created_by_idx` and `commerce_workspace_invitations_accepted_by_idx` indexes are both present and match their intended columns.
- Security Advisor: one WARN for `pg_net` in the `public` schema. Health Advisor: no lints. Performance Advisor: informational unused-index findings remain; the two invitation foreign-key index warnings are resolved.
- Edge Function inventory is empty. The payment webhook worker and scheduled worker invocation are not deployed/active.

### Environment and release status

- Vercel Git-triggered deployment is disabled. No Preview or Production deployment was created during this work.
- Preview has Commerce-specific Supabase connection settings; do not substitute generic Supabase variables. Production has not been proven to contain a valid matching dedicated-Commerce URL/project ref/publishable key and server key.
- Paystack/Flutterwave sandbox keys and webhook-signing secrets, plus the Commerce worker authorization secret, have not been confirmed. Never paste secret values into chat.
- The Production release workflow is manual-only and verifies owner, `main` branch and an explicit approval phrase. Its deploy job now also depends on separate disposable-DB and Playwright verification jobs, including worker process-kill/lease-recovery coverage. This workflow has not been dispatched.
- Latest feature-head Application CI and Database CI were still running at the time of this snapshot. No passing result is claimed here.
- Production remains **NO-GO** until the current CI finishes, provider sandbox tests pass, worker/recovery and backup restore are proven, the remaining security/role/feature matrix closes, and the owner gives exact release authorization.

# Commerce Platform — live infrastructure verification

**Evidence snapshot:** 13 December 2026  
**Method:** Read-only inspection of the dedicated Victor Supabase project, GitHub repository state, Vercel project metadata and environment-variable names. No environment values were decrypted or reproduced.

## Canonical infrastructure boundary

- Commerce repository: `veerex758/Ai-automatiom`, implementation branch `feat/commerce-foundation`.
- Commerce Vercel project: `automation` in the Victor team, Git-linked to the Commerce repository.
- Commerce database: the dedicated `commerce-platform` Supabase project in the Victor organization, status `ACTIVE_HEALTHY`, region `ap-south-1`.
- The Victor project `supabase-bistre-mirror` is shared with ProofPort and is not the Commerce database. The Aivanta projects remain outside this workstream.
- No database test fixtures or business records were written during this inspection.

## Dedicated database inventory

The live migration ledger contains **25** applied Commerce migration records. The feature branch contains **26** SQL migration files: migrations 1–25 are applied to the dedicated Victor Commerce project; migration 26 (`20261213165300_commerce_workspace_invitations.sql`, added through PR #23) is on the feature branch and passed clean replay in disposable Database CI, but is not applied to the live target.

Read-only PostgreSQL catalog queries confirmed:

- **16** Commerce tables in the exposed `public` schema.
- **16 of 16** have row-level security enabled.
- **32** row-level security policies are registered across those Commerce tables.
- No `proofport_*` or `aivanta_*` tables were found in the dedicated project's `public` schema.
- The Auth instance contains zero users; the Storage object table contains zero objects; the Commerce workspace/order tables are empty.
- The private `commerce-product-media` bucket is configured with a 4 MiB limit and PNG/JPEG/WebP allowlist.
- The durable queues `commerce_payment_webhooks` and `commerce_payment_webhooks_dlq` exist.
- Supabase security and health advisor queries returned no lint findings.

**Documentation correction:** older Commerce notes reported 17 RLS-enabled Commerce tables and 33 policies. The live catalog now confirms the correct counts are 16 tables and 32 policies. The 25 applied-migration count is confirmed; one additional migration exists on the feature branch and remains pending live application.

## Vercel configuration and environment inventory

- The Vercel `automation` project is linked to `veerex758/Ai-automatiom`. Project metadata still reports a null framework value, so Next.js framework/root/build settings require dashboard verification before a release.
- The repository's `vercel.json` disables Git-triggered deployments. Vercel project metadata reports SSO protection enabled for all deployments except custom domains. The project-level Preview deployment-disable toggle was not exposed by the inspection and remains unverified.
- The Preview environment has the three Commerce-specific connection variables populated: `NEXT_PUBLIC_COMMERCE_SUPABASE_URL`, `NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY` and `COMMERCE_SUPABASE_PROJECT_REF`. Values are intentionally omitted from this report.
- The same three variables are explicitly empty in Production.
- Generic Supabase integration variables exist, but their encrypted values were not decrypted and their project binding was not established. They must not be assumed to target the dedicated Commerce database or substituted for Commerce-specific variables.
- No Commerce-specific Paystack/Flutterwave sandbox credentials or worker secrets were confirmed in the environment-name inventory.

## Tenant-isolation test evidence\n\n- PR #20 added `supabase/tests/tenant_resource_isolation.sql`, using two synthetic owner tenants and rollback-only fixtures across all 15 workspace-scoped Commerce tables. It verifies per-tenant visibility, cross-tenant update/insert denial, ownership-transfer denial and no authenticated access to the global payment webhook ledger.\n- Application CI `49131525288` and Database CI `49131525323` passed on the tested head. The database job replayed all migrations, ran security advisors and DB lint, executed the rollback SQL suite and passed the two-worker lease/termination recovery test.\n- The SQL tests run only against the ephemeral local Supabase stack in CI. The live dedicated Commerce project was not seeded or mutated. These owner-to-owner tests do not close the remaining staff/driver/support/admin privacy matrix.\n\n## Worker and release status

- The dedicated Commerce Supabase project currently lists **no deployed Edge Functions**. The webhook worker and scheduler are therefore not running in the target project.
- Vercel deployment history contains one READY Production deployment from the repository's initial `main` commit and a later CANCELED Production deployment from `main` commit `17cbe537de6920130b13de2760d0457203bcf2ee` (2026-12-13 17:16:57 UTC). Neither deployment contains the current Commerce feature branch. There is no recorded Preview deployment.
- The Vercel project has SSO protection enabled for deployments except custom domains. The only verified project domain returned by the API is `automation-hazel-sigma.vercel.app`; the project-level Preview disable toggle remains unverified.
- The latest merged feature head is `038877c90e7352d9fc61a2c21cce9b6eb681e38f`. PR #27 Application CI `49145761438` and Database CI `49145761446` passed; PR #28 Application CI `49145898766` and Database CI `49145898571` passed on their respective PR heads. Post-merge Application CI `49146263812` and Database CI `49146263747` both passed on `038877c...`. These GitHub checks are not proof of deployed runtime behavior.
- No deployment was created by this engineering work; no current Commerce Preview or Production release was triggered.
- No Paystack or Flutterwave sandbox transaction was executed; provider code is not the same as provider end-to-end evidence.
- No migration was applied, no shared ProofPort/Aivanta database was touched, and no production customer/payment data was used.

## Remaining release blockers

1. Configure and verify Commerce-only server secrets and provider sandbox credentials in the correct secure environment; do not paste secret values into chat.
2. Deploy the webhook worker and scheduler only to the dedicated Commerce project after credentials and invocation controls are reviewed, then prove queue processing, retry, DLQ and restart recovery.
3. Complete real Paystack and Flutterwave sandbox transaction and signed-webhook tests.
4. Complete the broader role/tenant/privacy matrix, including fulfilment/support roles, exports and log leakage.
5. Prove isolated backup restore and document RPO/RTO.
6. Verify Vercel framework/build/Preview controls and an authorized Preview test release.
7. Close remaining product gaps in refunds, merchant verification/KYC and automated invitation delivery, POS register/session/void/refund workflows, official WhatsApp API, notifications, platform admin/support and accessibility/performance.
8. Keep production NO-GO until the Stage 29 gates pass and the exact Stage 30 release approval is recorded.
