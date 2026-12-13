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
- The repository's `vercel.json` disables Git-triggered deployments. The project-level Preview deployment-disable toggle was not exposed by the inspection and remains unverified.
- The Preview environment has the three Commerce-specific connection variables populated: `NEXT_PUBLIC_COMMERCE_SUPABASE_URL`, `NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY` and `COMMERCE_SUPABASE_PROJECT_REF`. Values are intentionally omitted from this report.
- The same three variables are explicitly empty in Production.
- Generic Supabase integration variables exist, but their encrypted values were not decrypted and their project binding was not established. They must not be assumed to target the dedicated Commerce database or substituted for Commerce-specific variables.
- No Commerce-specific Paystack/Flutterwave sandbox credentials or worker secrets were confirmed in the environment-name inventory.

## Tenant-isolation test evidence\n\n- PR #20 added `supabase/tests/tenant_resource_isolation.sql`, using two synthetic owner tenants and rollback-only fixtures across all 15 workspace-scoped Commerce tables. It verifies per-tenant visibility, cross-tenant update/insert denial, ownership-transfer denial and no authenticated access to the global payment webhook ledger.\n- Application CI `49131525288` and Database CI `49131525323` passed on the tested head. The database job replayed all migrations, ran security advisors and DB lint, executed the rollback SQL suite and passed the two-worker lease/termination recovery test.\n- The SQL tests run only against the ephemeral local Supabase stack in CI. The live dedicated Commerce project was not seeded or mutated. These owner-to-owner tests do not close the remaining staff/driver/support/admin privacy matrix.\n\n## Worker and release status

- The dedicated Commerce Supabase project currently lists **no deployed Edge Functions**. The webhook worker and scheduler are therefore not running in the target project.
- The current Vercel project deployment is an existing READY Production deployment from the repository's initial `main` commit, not the current Commerce feature branch.
- The latest verified foundation head after PR #24 is `417ff8362ce0f85ec62779b1364fa7cbff316c3d`. Application CI run `49139775279` and Database CI run `49139775275` both completed successfully on that exact head at 2026-12-13 17:20:21 UTC. These are GitHub CI results, not proof of deployed runtime behavior.
- No Preview or Production deployment was triggered during this verification.
- No Paystack or Flutterwave sandbox transaction was executed; provider code is not the same as provider end-to-end evidence.
- No migration was applied, no shared ProofPort/Aivanta database was touched, and no production customer/payment data was used.

## Remaining release blockers

1. Configure and verify Commerce-only server secrets and provider sandbox credentials in the correct secure environment; do not paste secret values into chat.
2. Deploy the webhook worker and scheduler only to the dedicated Commerce project after credentials and invocation controls are reviewed, then prove queue processing, retry, DLQ and restart recovery.
3. Complete real Paystack and Flutterwave sandbox transaction and signed-webhook tests.
4. Complete the broader role/tenant/privacy matrix, including fulfilment/support roles, exports and log leakage.
5. Prove isolated backup restore and document RPO/RTO.
6. Verify Vercel framework/build/Preview controls and an authorized Preview test release.
7. Close remaining product gaps in refunds, merchant verification/invitations, POS register/receipt workflows, official WhatsApp API, notifications, platform admin/support and accessibility/performance.
8. Keep production NO-GO until the Stage 29 gates pass and the exact Stage 30 release approval is recorded.
