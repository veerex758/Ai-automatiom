# Commerce live verification — 16 December 2026

This file records a fresh read-only infrastructure and CI verification for the Commerce workstream. Secret values were not decrypted, returned, or written here. No production deployment, merge, provider webhook registration, customer transaction, or destructive database action was performed.

## Project boundary

- Repository: `veerex758/Ai-automatiom`.
- Implementation branch: `feat/commerce-foundation`.
- Pull request: [#1 — feat: establish commerce platform foundation](https://github.com/veerex758/Ai-automatiom/pull/1), open and draft against `main`.
- The branch head at the time of this verification was `fc632e720c8847f5023e084aa426dd4a5975a276`. The documentation commit adding this evidence will advance the branch head.
- Vercel: `commerce-platform` in the Victor team.
- Supabase: Victor organization project `commerce-platform`, ref `ooflgfianrnbgtrnispu`. The owner directed Preview and Production to use this same dedicated Commerce project. It is separate from ProofPort/Bistre and Aivanta.

## CI verification on the pre-report branch head

Both workflows completed successfully on `fc632e720c8847f5023e084aa426dd4a5975a276`:

- Application CI run [49722200780](https://github.com/veerex758/Ai-automatiom/actions/runs/49722200780): passed dependency audit, Deno worker type-check, lint, typecheck, unit tests, production build, disposable Supabase start/migration replay, and Playwright public/merchant-lifecycle acceptance.
- Database CI run [49722200776](https://github.com/veerex758/Ai-automatiom/actions/runs/49722200776): passed disposable database migration replay, Supabase security advisors, database lint, rollback SQL test suites, and the competing-worker/process-termination/lease-recovery test.

These are CI results against disposable local infrastructure. They do not prove live provider transactions, live webhook delivery, a deployed worker, production deployment, backup restoration, or live runtime health.

## Dedicated Supabase database

Fresh live checks returned:

- Migration ledger: 29 applied migrations; latest is `20261216045135_commerce_move_pg_net_to_extensions`.
- Commerce public tables: 17; all 17 have RLS enabled.
- Commerce RLS policies: 33.
- `pg_net` 0.20.4 is installed in the `extensions` schema. `pg_cron` 1.6.4 is installed.
- The previous `pg_net in public` Security Advisor warning is cleared. The only current Security Advisor warning is `auth_leaked_password_protection` (leaked-password protection disabled).
- No Supabase Edge Functions are deployed.
- No Commerce cron job exists.
- No Vault secret with a `commerce%` name exists yet.

The database inventory did not require changing any records during this verification.

## Vercel and domain

- The repository's `vercel.json` sets `git.deploymentEnabled: false`; Git-triggered Vercel deployments remain disabled.
- The latest Vercel deployment returned READY at `commerce-platform-jdz1akycc-victor-35bc.vercel.app`, but it was built from `cb754bef0b1fae0c405d98a8f192f5d5f3a6a2ae`, not the current documentation-updated branch head.
- Vercel's project-domain inventory shows one verified attached domain: `automation-hazel-sigma.vercel.app`. No branded Commerce domain is attached.
- The selected intended brand domain `rexnora.xyz` was checked through a read-only availability lookup and is currently reported available. It is not purchased, attached, DNS-verified, or configured as the application's site URL. No purchase was made.
- Vercel project metadata reports SSO protection enabled for deployments except custom domains.

## Environment-variable inventory (names and scopes only)

- The Commerce Supabase URL, publishable key, and project-ref entries are present in both Preview and Production and the non-secret URL/ref match the dedicated Commerce project.
- `COMMERCE_SUPABASE_SECRET_KEY` entries exist for Preview and Production; values remain masked and have not been validated.
- `PAYSTACK_SECRET_KEY` exists for Preview only. It is absent from Production.
- `PAYSTACK_WEBHOOK_SECRETS` is absent from the inspected project environment inventory.
- `FLUTTERWAVE_SECRET_KEY` and `FLUTTERWAVE_WEBHOOK_SECRET_HASH` entries exist for Preview, Production, and Development. Values are masked, so mode and correctness are unverified.
- `NEXT_PUBLIC_SITE_URL` and `SITE_URL` are absent from the project environment inventory.
- No environment values were decrypted or copied into this report.

## Payment worker and integration state

The repository contains `supabase/functions/commerce-payment-webhook-worker/index.ts`. Application CI successfully ran `deno check` on it, and Database CI passed queue/DLQ/replay and worker competition/lease-recovery tests. The runtime is not active because no Edge Function or schedule exists in the dedicated Supabase project.

The worker runbook requires project-only Edge Function secrets:
- `COMMERCE_WEBHOOK_WORKER_SECRET`
- `PAYSTACK_SECRET_KEY` (sandbox)
- `FLUTTERWAVE_SECRET_KEY` (sandbox)

The scheduler additionally requires three Supabase Vault entries:
- `commerce_project_url`
- `commerce_worker_api_key`
- `commerce_worker_header_secret`

Those Vault entries are not present. The function must not be deployed or scheduled until the project-only secrets and Vault values are configured and checked. The Paystack signing map `PAYSTACK_WEBHOOK_SECRETS` is also absent from Vercel Preview, so modern `Paystack-Signature` verification cannot be treated as ready. The application code retains a legacy signature path only where the modern header is absent. Current Paystack documentation requires timestamped raw-body HMAC-SHA512 verification with the `whk_` key ID and `whsec_` signing secret; Flutterwave's current documented webhook contract uses the `verif-hash` header.

No genuine Paystack or Flutterwave sandbox transaction or signed provider webhook has been performed.

## Address privacy and product acceptance

Verified by existing rollback SQL coverage:
- Workspace owners/admins/managers can read the address snapshot for their workspace.
- Ordinary staff, non-members, and a different merchant owner cannot read the full address.
- Anonymous users have no direct table access; public order-status responses omit delivery and contact fields; a guessed/altered tracking token does not resolve another order.

Still open:
- Dedicated customer-account access to the customer's own order/address (the current tested customer path is guest checkout).
- Driver/fulfilment assignment and support-access roles, including audited support reveal.
- Address leakage tests for exports, logs, and notifications.
- Genuine provider sandbox testing, deployed worker runtime/heartbeat, refunds/chargebacks, official WhatsApp Business API/BSP, durable notification delivery, backup restore, full accessibility/performance and broader role acceptance.
- Leaked-password protection remains a warning; it was not enabled or used to trigger a paid-plan upgrade.

## Release decision

**Production remains NO-GO.** The CI baseline is green, database RLS coverage is enabled, and the extension warning is fixed, but payment processing is not operationally ready: worker secrets/Vault/schedule are absent, Paystack's modern signing-secret map is missing, provider test modes are not verified, and no real sandbox transactions have been completed. The intended domain is available but not registered or attached. Keep PR #1 draft/open and do not merge, register provider webhooks, or deploy to Production until these gates close and the user authorizes the exact release.
