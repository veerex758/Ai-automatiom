## Evidence update — 17 December 2026

> This is the latest read-only infrastructure and code-verification snapshot. It supersedes earlier statements below that Preview and Production use different/unset Commerce database targets. Preserve the historic notes as audit history only.

### Current approved infrastructure boundary

- Canonical repository: `veerex758/Ai-automatiom`.
- Current engineering baseline: `feat/commerce-foundation`; payment hardening work is being prepared on `feat/commerce-transaction-engine`. `main` remains unchanged.
- Vercel: Victor project `commerce-platform`, ID `prj_jAXOeBbEgFZBlULGbLNiqEZTiIIP`. Git-triggered deployment remains disabled; no deployment was triggered during this verification.
- Supabase: dedicated Victor Commerce project `commerce-platform`, ref `ooflgfianrnbgtrnispu`, `ACTIVE_HEALTHY`, region `ap-south-1`. The owner approved this same dedicated project for both Preview and Production. **Preview and Production therefore share one database; Preview writes are not disposable.**
- The ProofPort-shared `supabase-bistre-mirror` and every Aivanta project remain out of scope and untouched.
- Read-only checks found no order, payment-attempt or webhook-event rows in the dedicated database. No test transaction or customer fixture was written.
- The database migration ledger reports 38 applied migrations. The repository currently contains a later delivery-rate RPC security migration (`20261217061000_commerce_delivery_rate_rpc_invoker_security`) not applied during this verification.

### Transaction engine source review

The existing feature branch already implements the main application path:

1. Storefront checkout validates customer/address/cart input; the database recalculates current prices and inventory and uses an idempotency key; the provider initialization is server-side.
2. Paystack and Flutterwave webhook routes verify their provider signatures against the raw body/header before atomically recording the event and PGMQ job.
3. The worker claims durable jobs, looks up the recorded event and expected attempt, independently verifies the provider transaction and checks reference, transaction ID, amount, currency and payment environment before applying payment state.
4. Payment state is reflected on the private order-status page. A browser redirect alone does not mark an order paid.
5. Reconciliation handles missed/ambiguous webhooks; bounded retries, a dead-letter queue and operator replay are represented in SQL and worker code.

This is an implementation review, not proof of external payment processing. No Paystack or Flutterwave sandbox transaction/webhook has been executed.

### 17 December environment verification

- Vercel Preview now has `COMMERCE_PAYMENT_ENVIRONMENT=sandbox`. This value was added as a Preview-only plain variable; it does not trigger or perform a deployment.
- Vercel environment inventory contains Preview entries for `PAYSTACK_SECRET_KEY`, `FLUTTERWAVE_SECRET_KEY`, `FLUTTERWAVE_WEBHOOK_SECRET_HASH` and `COMMERCE_SUPABASE_SECRET_KEY`. Flutterwave and Commerce Supabase entries also exist for Production. Their values are sensitive/masked and could not be independently validated. Do not treat an entry's presence as proof that its value is correct.
- `PAYSTACK_WEBHOOK_SECRETS` is absent from both Preview and Production.
- `NEXT_PUBLIC_SITE_URL` is absent from both Preview and Production.
- `COMMERCE_PAYMENT_ENVIRONMENT` is Preview-only; no Production payment environment is configured.
- `COMMERCE_PAYMENT_WORKER_ENABLED=false` is explicitly configured for both Preview and Production. New checkout and payment retry remain blocked until the durable worker and schedule have been deployed and verified.
- The current Vercel project still has SSO protection enabled for non-custom-domain deployments. The attached domains returned by the project API were `automation-victor-35bc.vercel.app` and `automation-git-main-victor-35bc.vercel.app`. Confirm an externally reachable provider-webhook URL and SSO bypass/custom-domain behavior before registering webhooks.

### Worker runtime remains inactive

A fresh read-only check of the dedicated Supabase project found:
- no deployed Edge Functions;
- no matching Commerce worker cron job;
- none of the required Commerce worker Vault secrets.

Do not deploy or schedule a worker until the following real Preview sandbox values are present in the dedicated Commerce Vault: `commerce_project_url`, `commerce_worker_api_key`, `commerce_worker_header_secret`, `commerce_paystack_preview_secret` and `commerce_flutterwave_preview_secret`. The worker also reads environment-specific production secrets and the Shipbubble key for its fulfilment paths; do not populate production entries as part of Preview activation. Never copy the service-role credential into Vercel, Vault or source control; Supabase supplies it to the Edge Function runtime.

### Local verification on 17 December

- Node 22 full unit/component suite: **87/87 tests passed**.
- Focused payment signature, provider verification, provider-reference and money tests: **24/24 passed**.
- `npm run typecheck`: passed.
- `npm run lint`: passed.
- `deno check supabase/functions/commerce-payment-webhook-worker/index.ts`: passed.
- Next.js production build: passed.
- One stale storefront test was corrected to assert current behavior: checkout remains disabled until a live courier quote is selected. The application code was not changed by that test correction.
- Disposable local Supabase migration replay, rollback SQL suites and worker process-kill/lease-recovery tests still require Docker; Docker is unavailable in the current temporary engineering runner. These must run in Database CI, not against the shared Preview/Production database.

### Activation gate

**Do not accept real payments yet.** Before Preview sandbox activation:
1. Populate and verify the actual Paystack test API key, Paystack signing-secret map (`whk_...` ID mapped to its `whsec_...` secret), Flutterwave sandbox API key and webhook hash in Vercel Preview; confirm the Commerce server-only Supabase key.
2. Confirm the approved public Preview origin, `NEXT_PUBLIC_SITE_URL`, and external access despite deployment protection.
3. Add the matching sandbox provider keys and random worker header secret to the dedicated Commerce Vault.
4. Deploy the Edge Function, create exactly one minute-level cron schedule, then verify worker heartbeat, queue processing, retry/DLQ and logs.
5. Set `COMMERCE_PAYMENT_WORKER_ENABLED=true` in Preview only after the worker checks pass; until then checkout and guest payment retry remain fail-closed.
6. Register provider webhooks only against the verified public Preview URL; run genuine success/failure/duplicate/forged/mismatch/timeout sandbox transactions and payment-reconciliation tests.
7. Re-check Preview carefully because Preview writes share the approved Commerce database with Production.

Production remains **NO-GO** until a separate production authorization, genuine live-mode keys/webhook secrets, worker production Vault secrets, external production endpoint verification and end-to-end release tests are completed.

---

## Production Supabase target decision — 15 December 2026

The active Victor `commerce-platform` project (`ooflgfianrnbgtrnispu`) was created specifically for Commerce and is the only active dedicated Commerce project found in Victor. Vercel Preview currently points to it. Production's corresponding Commerce connection variables are unset. The master completion brief directs the engineer to use an existing Victor project and not create another project as a shortcut.

Before release, the owner must explicitly approve whether this existing dedicated Commerce project should serve Production as well as the currently configured Preview target, or whether a second isolated Production project should be provisioned through an approved process. Do not copy secrets, change Production variables or deploy before that decision.

The protected GitHub `production` environment must contain the non-secret variable `APPROVED_COMMERCE_PRODUCTION_SUPABASE_PROJECT_REF`. The manual release workflow compares it to `COMMERCE_SUPABASE_PROJECT_REF` pulled from Vercel and checks the URL/ref match. The workflow rejects known ProofPort/Bistre, Aivanta staging and inactive other-account Commerce project refs. The currently dedicated Victor Commerce project is eligible only if the owner explicitly sets its exact ref as approved.

## Evidence update — 15 December 2026

> This current-state section supersedes the older December 13 infrastructure table and environment notes below. Keep the historical notes for audit context only.

### Verified resource ownership

| Resource | Current verified state |
|---|---|
| GitHub | `veerex758/Ai-automatiom`; implementation remains on `feat/commerce-foundation`; PR #1 is open/draft, not merged; `main` remains unchanged. |
| Vercel | Project renamed to `commerce-platform` in Victor; project ID `prj_jAXOeBbEgFZBlULGbLNiqEZTiIIP`; Next.js, Node 22; linked to this Commerce repository. Historical deployment records still show the old name `automation`. |
| Vercel Git deployment | `vercel.json` sets `git.deploymentEnabled: false`. No Preview or Production deployment was triggered by this engineering work. Existing deployment records are from `main`, not the feature branch. |
| Dedicated Commerce Preview Supabase | Victor project `commerce-platform`, ref `ooflgfianrnbgtrnispu`, ACTIVE_HEALTHY, ap-south-1. Preview's Commerce URL, publishable key and project-ref entries are configured. |
| ProofPort shared Supabase | Victor `supabase-bistre-mirror`, ref `cszkhqmdfvhvyxfqpcyv`. Shared with ProofPort; prohibited for Commerce writes or migration application. |
| Other-account candidate | `commerce-platform` in the separate Supabase account is INACTIVE. Do not restore or adopt it without an explicit ownership decision. |
| Production Supabase | No separate dedicated Commerce Production project exists in the verified Victor inventory. Vercel Production's Commerce URL, publishable key and project-ref values are explicitly unset pending provisioning. Do not reuse the Preview project, Bistre/ProofPort, Aivanta or the inactive other-account project as a shortcut. |

### Dedicated Commerce Preview database

- The live migration ledger contains **28 applied migrations**, including `20261214082437_commerce_workspace_invitations` and the latest `20261215073254_commerce_workspace_invitation_fk_indexes`.
- The database contains **17 Commerce tables**, all **17 have RLS enabled**, with **33 Commerce policies**. The table inventory reports zero business rows.
- The two invitation foreign-key indexes (`created_by`, `accepted_by`) were applied and verified; their migration name/version matches the repository file.
- Security Advisor still warns that `pg_net` is installed in `public`. Health Advisor has no lints. The two unindexed invitation foreign keys are resolved. Do not drop unused indexes on an empty database.
- The payment worker is not live: the Edge Function inventory is empty, there is no `cron.job` entry matching a Commerce worker, and the Vault names `commerce_project_url`, `commerce_worker_api_key` and `commerce_worker_header_secret` are absent. Do not set placeholders or schedule an unauthenticated worker.

### Production configuration remains blocked

The Vercel Production entries `NEXT_PUBLIC_COMMERCE_SUPABASE_URL`, `NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY` and `COMMERCE_SUPABASE_PROJECT_REF` are explicitly unset, with comments saying they await a separate dedicated Production project. Required provider variables (`PAYSTACK_SECRET_KEY`, `PAYSTACK_WEBHOOK_SECRETS`, `FLUTTERWAVE_SECRET_KEY`, `FLUTTERWAVE_WEBHOOK_SECRET_HASH`) are not present in the inspected environment-name inventory. Sensitive variable values were not decrypted or printed.

Keep Production at **NO-GO** until the Production database target is explicitly identified/provisioned, its isolated environment is configured, provider sandbox tests pass, worker runtime/scheduler is deployed and verified, remaining privacy/financial/operational gates close, and the exact release receives approval. Never paste credentials into chat.

# Commerce Platform — environment, release and operations runbook

**Evidence snapshot:** 13 December 2026  
**No secrets or credential values belong in this document.**

## Infrastructure / ownership register

| Resource | Verified identity | Disposition |
|---|---|---|
| GitHub repository | `veerex758/Ai-automatiom` | Canonical Commerce candidate |
| Default branch | `main` | Production branch; do not merge without explicit authorization |
| Commerce implementation | `feat/commerce-foundation` | PRs #6–#21 except #10 are integrated, including PR #20 tenant isolation and PR #21 infrastructure evidence. PR #23 staff invitations is merged as `4d0d43789cffd8479e576e6163ed107991b569aa`; stale PR #22 was closed as superseded. PR #1 remains draft to `main`. |
| Active Victor Supabase project | `supabase-bistre-mirror` (identifier redacted) | Shared with ProofPort; prohibited for Commerce writes |
| Other Supabase candidate | `commerce-platform` in the separate email-named organization (inactive) | Not selected; do not restore or use for Commerce |
| Vercel project | `automation` in Victor | Git-linked to this repository; framework metadata is unset and only the initial-main Production deployment exists. Commerce-specific Production URL/ref/publishable-key values are empty; no deployment was triggered. |
| Vercel plan | Hobby | Advanced deployment-source policy unavailable |
| Vercel preview setting | Preview deployments documented as disabled | Current project metadata endpoint does not expose the Preview toggle; re-verify in Vercel settings before any release |
| Repository deployment setting | `vercel.json` has `git.deploymentEnabled: false` | Git-triggered builds disabled by project config; project-level Preview toggle still needs dashboard verification |
| Current production deployment | Existing deployment from initial `main` commit | Not a Commerce deployment; do not treat as current product |
| Commerce custom domain | Not verified | User/operator decision required |
| Dedicated Commerce Supabase project | `commerce-platform` in Victor; ACTIVE_HEALTHY, `ap-south-1` (project ref omitted) | Dedicated Commerce database/Auth/Storage, separate from ProofPort and Aivanta |
| Dedicated schema / migration ledger | 25 baseline migrations applied; 16 live Commerce tables have RLS enabled; 32 policies; PR #23's 26th migration is in the integrated feature branch but is not applied to live Supabase; private `commerce-product-media` bucket; PGMQ main/DLQ queues; cash-tender columns/check and SECURITY INVOKER public RPC | Verified 13 December 2026; zero users, workspace/order rows and storage objects; security/health advisors zero lints |

### Environment variables

Configure values only through the correct local secret manager or Vercel environment settings. Never paste them into chat or commit them.

| Variable | Local/test | Preview | Production |
|---|---|---|---|
| `NEXT_PUBLIC_SITE_URL` | Local URL only | Preview domain once approved | Approved Commerce domain |
| `NEXT_PUBLIC_COMMERCE_SUPABASE_URL` | Dedicated disposable project only | Dedicated isolated Commerce project | Dedicated Commerce production project |
| `NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY` | Same test project | Same preview project | Same production project |
| `COMMERCE_SUPABASE_PROJECT_REF` | Matching isolated test ref | Matching preview ref | Matching production ref |
| `COMMERCE_SUPABASE_SECRET_KEY` | Test project secret only | Preview project secret only | Production-only secret |
| `PAYSTACK_SECRET_KEY` | Paystack test key | Paystack test key | Live key only after explicit approval |
| `PAYSTACK_WEBHOOK_SECRETS` | JSON map of `whk_` IDs to test `whsec_` secrets | Separate preview/test map | Live-mode signing-secret map |
| `FLUTTERWAVE_SECRET_KEY` | Test key | Test key | Live key only after approval |
| `FLUTTERWAVE_WEBHOOK_SECRET_HASH` | Test webhook hash | Preview/test hash | Live webhook hash |
| `VERCEL_TOKEN` | Not required for normal local tests | Protected CI secret if approved | Protected Production GitHub Environment secret |

Read-only Vercel inspection (with `decrypt=false`) confirms the three Commerce Production values `COMMERCE_SUPABASE_PROJECT_REF`, `NEXT_PUBLIC_COMMERCE_SUPABASE_URL` and `NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY` are explicitly empty. The project variable-name inventory did not include `COMMERCE_SUPABASE_SECRET_KEY`, `PAYSTACK_SECRET_KEY`, `PAYSTACK_WEBHOOK_SECRETS`, `FLUTTERWAVE_SECRET_KEY`, `FLUTTERWAVE_WEBHOOK_SECRET_HASH` or `NEXT_PUBLIC_SITE_URL`. Generic integration-generated `SUPABASE_*` names exist, but their values were not decrypted and must not be reused for Commerce. The release workflow deliberately fails closed until required variable names exist and the Commerce URL/ref match a dedicated project.

Do not reuse generic `SUPABASE_*` variables from the existing Vercel project: they may point to another application/project. Runtime server, admin and middleware clients also fail closed for remote Supabase URLs unless the HTTPS hostname exactly matches the 20-character `COMMERCE_SUPABASE_PROJECT_REF`; local loopback Supabase URLs are allowed for disposable development stacks.

## Local verification commands

From the repository root, after configuring an isolated disposable Supabase project/local environment:

```bash
npm ci
npm audit --audit-level=high
cp .env.example .env.local
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install --with-deps chromium
npm run test:e2e
```

Database CI commands:

```bash
supabase start
supabase db reset --local --no-seed
supabase db advisors --type security --level info
supabase db lint --fail-on error
```

The Database CI workflow supports both pull-request checks and an explicit `workflow_dispatch` rerun. It executes each `supabase/tests/*.sql` file using local Docker Postgres and `psql -v ON_ERROR_STOP=1`, then runs `bash supabase/tests/durable_payment_worker_competition.sh`. That shell test proves a second worker cannot claim an active lease, kills the first disposable `psql` worker process, waits for the enforced 30-second visibility timeout and verifies exactly one safe redelivery by a replacement worker. It runs only inside the ephemeral local Supabase container and does not deploy or terminate the Commerce Edge Function. Never point these commands at the shared Victor/ProofPort project.

## Product media operations

- Product images are stored only in the private commerce-product-media bucket; do not make the bucket public or expose raw object keys.
- The accepted upload formats are PNG, JPEG and WebP. Validate signature, declared MIME type and image dimensions (maximum 4096 x 4096 and 16 MP). The storage/upload cap is 4 MiB and the Server Action body cap is 4.4 MB to leave multipart overhead below Vercel's standard request ceiling.
- The application strips common EXIF/XMP/IPTC and text metadata before storage. Malware scanning and full image re-encoding are not implemented; treat those as a scale-up hardening requirement.
- Public images must be served through the storefront media API route, which rechecks public catalogue eligibility. Never create public Storage object URLs for merchant media.
- If image pointer updates fail, inspect the product's audited media-change event before deleting objects manually. Retain the previous object until the replacement pointer is committed.

## Product variant operations

- Only merchant owners, admins and managers may create or edit variants. The database RPC rechecks this role and verifies the product and stock location belong to the active workspace.
- New variants inherit the workspace currency. Choose a distinct SKU; PostgreSQL enforces uniqueness within the workspace.
- Enter an initial stock quantity and the correct stock location when creating a variant. The application records the opening balance, inventory-adjustment ledger event and audit event atomically.
- Variant name, SKU and price are edited per variant. Stock changes remain separate inventory adjustments; do not edit stock by changing the variant form.
- The merchant catalogue search, status filter and pagination are tenant-scoped and do not change the public storefront's publication rules.

## POS cash tender operations

- Cash POS sales collect the amount actually received; the browser previews change, but the database recalculates order total and change from persisted variant prices.
- The RPC writes tendered amount, change, cash payment attempt and an audit event in the same transaction as order creation and stock reservation. Underpayment, changed tender on an idempotent retry, or stock failure rolls back the whole sale.
- The public cash RPC is SECURITY INVOKER and authenticated-only; its private implementation checks owner/admin/manager roles. The dedicated database security advisor returns zero lints.
- Dedicated cashier role, register/session, printed receipt, void/refund and hardware integrations remain unimplemented. Ordinary staff cannot operate POS.
- WhatsApp capture does not claim cash-on-delivery collection. Bank transfers remain pending; online payment requires provider verification.

## Staff invitation operations

- Only workspace owners and admins can issue or revoke invitation links; both server actions and database RPCs enforce this permission.
- Invitations may grant only `manager` or `staff`; they cannot grant `owner` or `admin`.
- Invite links are single-use, expire after seven days and store only a SHA-256 token hash. Acceptance requires an authenticated account whose verified email matches the invited address.
- Owners/admins copy and share the generated link directly. Email delivery is not configured; do not tell users that invitations have been emailed.
- Pending invites can be revoked from the Team page. Used, revoked or expired links cannot be reused.
- PR #23's invitation migration is merged into `feat/commerce-foundation` but is not applied to the live Commerce database. Wait for the separately approved migration/release process; do not apply manually.

## Paystack webhook configuration

- Use the test signing secret in test mode and a separate live signing secret in live mode.
- Configure `PAYSTACK_WEBHOOK_SECRETS` as a server-only JSON object mapping each Paystack `whk_` key ID to its `whsec_` value.
- During secret rotation, keep both the current and previous key-ID mappings until the provider overlap ends. The verifier accepts either matching `v1` signature.
- Keep `PAYSTACK_SECRET_KEY` while the deprecated `x-paystack-signature` transition is still needed. The verifier checks `Paystack-Signature` first and never downgrades to the old header if a modern header is present but invalid.
- Verify the raw request bytes and the five-minute timestamp window.
- Set the public webhook URL only after the dedicated Commerce domain and provider environment are approved.
- Verify a successful event from Paystack's dashboard/test mode before enabling payment acceptance.

Official technical reference: https://paystack.com/docs/payments/webhooks/

## Flutterwave webhook configuration

- Keep `FLUTTERWAVE_SECRET_KEY` and `FLUTTERWAVE_WEBHOOK_SECRET_HASH` server-only.
- Configure the exact webhook endpoint in the corresponding test/live account.
- The route verifies the `verif-hash` value; the worker separately fetches provider transaction truth and validates transaction/reference/amount/currency before it can mark an order paid.
- Do not treat a redirect or unsigned webhook body as proof of payment.

## Worker deployment / scheduler

The file `supabase/operations/payment-webhook-worker.md` is the deployment runbook. The dedicated Commerce project exists and all 25 migrations have been applied there. Do not deploy the worker or schedule until Commerce-only server credentials and provider sandbox secrets are configured in that project and the deployment target/environment is confirmed. The remaining steps are:

1. Configure the worker's Commerce-only service role/API settings and provider keys in the dedicated project.
2. Deploy `commerce-payment-webhook-worker`.
3. Store the project URL, API key and worker authorization secret in that project's Vault.
4. Schedule the worker invocation at the documented interval.
5. Configure Paystack and Flutterwave webhook URLs to the dedicated Commerce domain.
6. Verify queue depth, oldest event age, successful processing and dead-letter count using test transactions.
7. Inject a worker interruption and verify lease/visibility-timeout recovery and safe replay.

The worker has not been deployed and the scheduler has not been configured. The new target has the queue schema and the main/DLQ queues, but no queue messages or test transactions. Database CI proves that killing a disposable database worker process while it holds a message lease does not lose the event and that a replacement worker can reclaim it after visibility expiry. This is not a live Edge Function/worker deployment or scheduler restart test.

## Incident procedures

### Stuck or uncertain payment

1. Do not create a second charge merely because a browser return timed out.
2. Locate the order/payment attempt by internal reference and inspect its status.
3. Verify the transaction with the configured provider API using the stored reference.
4. Compare provider transaction ID, reference, amount, currency and final status with the stored attempt.
5. Allow the webhook/reconciliation process to apply a verified result. Contradictory or missing records go to manual review.
6. Record the operator, reason and provider reference. Do not edit payment state directly.

### Missing webhook / webhook outage

1. Inspect the event ledger and queue age.
2. Verify the provider dashboard delivery result and target URL.
3. Confirm the signature key map / secret hash is present in the correct environment.
4. Re-run provider transaction verification; do not trust the webhook payload by itself.
5. Retry only after the root cause is corrected; preserve event identity/idempotency.

### Dead-letter queue

1. Read the DLQ through the service-role-only operator function.
2. Inspect the failure reason and related event/payment attempt.
3. Correct provider configuration or underlying payment data.
4. Use `requeue_commerce_payment_webhook_event(event_row_id)` only after review; it reuses the original ledger event and requires provider re-verification.
5. Archive the inspected DLQ message and confirm the normal queue processes the replay once.

### Inventory mismatch

1. Stop manual direct database edits.
2. Compare order lines, payment evidence, reservations and adjustment ledger records.
3. Use an authorized stock adjustment with a reason and audit actor.
4. Add a regression test when a code defect caused the mismatch.

### Delivery-address privacy incident

1. Restrict access to the affected account/session and preserve audit evidence.
2. Identify which user role, query path, export or log exposed the field.
3. Revoke excessive membership/permissions through the approved workflow.
4. Do not copy addresses into incident reports or chat.
5. Add a negative RLS/API regression test and verify with synthetic records.

### Backup and restore

Backup provider, retention, RPO and RTO are currently unknown. Do not claim recoverability until an isolated restore test has succeeded. Do not use the ProofPort-shared database as a restore target.

## Deployment / rollback

- Do not trigger Vercel deployments from Git push, CLI or dashboard.
- The supported release path is the manual `.github/workflows/production-release.yml` workflow from `main`, requiring the authorized actor, the approval phrase, production environment secrets and local migration/test verification.
- The release workflow must be reviewed against an exact commit before execution.
- A production deployment requires explicit approval for that exact SHA, target Vercel project/domain, dedicated Supabase project, migration set and provider mode.
- Rollback must restore the prior application deployment and compatible environment values. Database changes require a separately reviewed forward-fix/compensation plan; do not blindly reverse migrations or restore a production database without approval.

## Observability targets

No values are currently agreed or measured for the following. Keep them marked UNKNOWN until baselines exist:

- Maximum oldest pending webhook age.
- Queue depth / DLQ count alert threshold.
- Aged pending payment threshold.
- Reconciliation retry exhaustion threshold.
- Worker heartbeat / failure threshold.
- Order creation / checkout error rate and latency.
- Database capacity and backup RPO/RTO.

Do not declare a provider healthy only because its secret is configured. Health must be based on a successful provider/API/worker check.

## Dependency supply-chain checks

- Run `npm ci` followed by `npm audit --audit-level=high`; CI enforces this on pull requests and the manual Production release workflow.
- Dependabot checks npm and GitHub Actions weekly. Review update PRs individually; do not auto-merge major dependency upgrades without the full Application and Database CI suites.
- Current patched toolchain: Vitest `4.1.12`, Vite `7.3.8`, PostCSS `8.5.35`; Next.js resolves to `15.5.29` in the lockfile. PR #19 final-head Application CI `49083011109` and Database CI `49083011113` passed.
- The npm audit gate is not a secret scan, SAST, malware scan, or legal/privacy review. Keep those separate release requirements.


## Live release-readiness update — 16 December 2026

- Canonical Commerce target approved by the owner: Vercel project `commerce-platform` (`prj_jAXOeBbEgFZBlULGbLNiqEZTiIIP`) and dedicated Victor Supabase project `commerce-platform` (`ooflgfianrnbgtrnispu`). The owner instructed Preview and Production to use this same Supabase project. Keep the database isolated from ProofPort and Aivanta.
- The latest known Preview deployment URL is `https://commerce-platform-jdz1akycc-victor-35bc.vercel.app`. Vercel lists `automation-hazel-sigma.vercel.app` as the only verified attached project domain; no branded Commerce primary Production domain is confirmed. Do not register provider webhooks or configure `NEXT_PUBLIC_SITE_URL` against an unapproved placeholder domain.
- Production Vercel variable metadata includes Commerce entries, but the connected Vercel API returns no decrypted values for sensitive settings. Verify the actual project ref, URL, publishable key and server key without copying any values into chat. Environment entry existence alone is not proof that the values match the approved project.
- `pg_net` relocation completed via migration `20261216045135_commerce_move_pg_net_to_extensions`. The guarded migration preflighted empty pg_net queues and no net-referencing cron jobs, then dropped/recreated the non-relocatable extension in `extensions` without CASCADE. Verified extension version 0.20.4 and runtime queue/response objects. The Security Advisor warning is cleared.
- Leaked-password protection remains disabled. Victor is on the Supabase Free plan; enabling this Supabase Auth control requires Pro or above. Do not upgrade without explicit budget approval.
- No Edge Functions or cron jobs are active. Do not deploy/schedule the worker until the dedicated project has `COMMERCE_WEBHOOK_WORKER_SECRET`, `PAYSTACK_SECRET_KEY`, `FLUTTERWAVE_SECRET_KEY`, and the Vault URL/publishable-key/worker-secret entries in place. Never put a secret/service-role key in the cron header or browser.
- Vercel secret values are masked in the connected interface. Current metadata shows Flutterwave server/webhook entries for Preview and Production, Paystack API secret entry for Preview only, and no `PAYSTACK_WEBHOOK_SECRETS` map. Test/live mode is not independently verified; no genuine sandbox transactions have been executed.
- Paystack's modern `Paystack-Signature` flow requires the `whk_` key ID and matching `whsec_` secret map. Since the user reports the key ID is not visible in the Paystack dashboard, retain the legacy `X-Paystack-Signature` path only while the provider continues to send that header. Never invent a key ID or signing secret.
- PR #1 remains draft. A focused comment review was recorded on head `98ce1bd506d239637a61ea16df5427d541c8ab17`; this was not an approval or merge. Application CI `49721660082` and Database CI `49721660096` are in progress. Do not merge or release until both finish successfully and all payment/domain gates close.


## Production environment cross-check correction — 16 December 2026

A second read of the Vercel plain environment entries resolved the Supabase target mapping more precisely:
- `NEXT_PUBLIC_COMMERCE_SUPABASE_URL` is identical in Preview and Production and resolves to `https://ooflgfianrnbgtrnispu.supabase.co`.
- `COMMERCE_SUPABASE_PROJECT_REF` is identical in Preview and Production and equals `ooflgfianrnbgtrnispu`.
- `NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY` is present in both environments and the values are identical.
- This confirms the public Supabase connection for both environments points at the dedicated Victor Commerce project selected by the owner.
- Production has a `COMMERCE_SUPABASE_SECRET_KEY` entry, but the Vercel connector masks its value. Its project binding/validity is therefore not independently verified.
- Production has Flutterwave server-key and webhook-hash entries, but values/mode remain masked. Production has no `PAYSTACK_SECRET_KEY` entry and no `PAYSTACK_WEBHOOK_SECRETS` entry. Neither `NEXT_PUBLIC_SITE_URL` nor `SITE_URL` is present in the project variable inventory.
- Project identity/DB connection can therefore be approved; Production payments and customer-facing domain cannot. No webhook URL or live release should be registered against an unconfirmed domain.
