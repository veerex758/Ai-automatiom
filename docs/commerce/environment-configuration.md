# Commerce environment configuration

**Inventory checked:** 30 December 2026  
**Canonical project:** Vercel `commerce-platform` (`prj_jAXOeBbEgFZBlULGbLNiqEZTiIIP`)  
**Repository:** `veerex758/Ai-automatiom`

This document is the operational companion to the root `.env.example`. It separates application runtime variables from GitHub Actions variables/secrets. Never commit real values, paste credentials into issues, or expose server-side values through `NEXT_PUBLIC_*`.

## 1. Configuration rules

- Use the dedicated Commerce Supabase project only. Do not substitute ProofPort's shared Supabase project, any Aivanta project, or the inactive other-account Commerce candidate.
- The app reads `NEXT_PUBLIC_COMMERCE_SUPABASE_URL`, `NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY` and `COMMERCE_SUPABASE_PROJECT_REF` for its public Commerce connection. On Vercel Preview, privileged server clients use `SUPABASE_SERVICE_ROLE_KEY` from the isolated rehearsal project and deliberately fail closed if it is absent; they never fall back to `COMMERCE_SUPABASE_SECRET_KEY`. Production and local development continue to use `COMMERCE_SUPABASE_SECRET_KEY`.
- A Vercel environment entry proves only that a variable name is present in a scope. Masked secret values have not been decrypted, validated against the provider, or proven to work.
- The `feat/customer-shopping-p0-hardening` Preview branch is configured with branch-scoped public URL, publishable key and project ref for rehearsal project `jrfypotibqlloknhycsi`. Production remains on its existing dedicated Commerce project. Do not assume other Preview branches are isolated; verify their branch-scoped public settings before testing them. Local tests and CI must use disposable local Supabase.
- Vercel variables take effect on a subsequent deployment. Adding or changing a variable does not change an already-built deployment. No deployment, migration, worker activation or provider test is implied by this inventory.
- Keep `COMMERCE_PAYMENT_WORKER_ENABLED=false` until the worker, schedule, webhook verification, provider API checks, retry/DLQ recovery and monitoring are proven for that environment.

## 2. Application runtime variables

| Variable | Purpose and requirements | Vercel inventory, 26 Dec 2026 |
|---|---|---|
| `NEXT_PUBLIC_SITE_URL` | Canonical application origin; never a secret. Use the approved public Commerce origin. | Preview and Production entries exist. Production currently points to `https://automation-hazel-sigma.vercel.app`; verify the intended canonical host before release. |
| `NEXT_PUBLIC_COMMERCE_SUPABASE_URL` | Dedicated Commerce Supabase project URL, HTTPS remotely. | Preview and Production entries exist; verify each value matches the approved project ref. |
| `NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY` | Matching Commerce publishable key; browser-safe. | Preview and Production entries exist. |
| `COMMERCE_SUPABASE_PROJECT_REF` | Exact 20-character Supabase project ref; must match the URL hostname. | Preview and Production entries exist; value match must be checked as a release gate. |
| `SUPABASE_SERVICE_ROLE_KEY` | Preview-only server key for the isolated rehearsal project. The Preview runtime uses it for privileged Commerce calls and does not fall back to the shared key. | Preview entry exists; masked. Project matching must be verified at runtime. |
| `COMMERCE_SUPABASE_SECRET_KEY` | Server-only Supabase secret for Production and local development. The Preview runtime intentionally ignores this variable. | Preview and Production entries exist, masked; Production remains unchanged. |
| `PAYSTACK_SECRET_KEY` | Paystack API key for the selected mode. | Preview only. Production entry absent. |
| `PAYSTACK_WEBHOOK_SECRETS` | Signing secret configuration. Production release validation expects a JSON object keyed by the real `whk_...` ID with a matching `whsec_...` secret value. Never invent an ID or secret. | Preview only. Production entry absent. |
| `FLUTTERWAVE_SECRET_KEY` | Flutterwave API key for the selected mode. | Preview and Production entries exist, masked; mode and validity are unverified. |
| `FLUTTERWAVE_WEBHOOK_SECRET_HASH` | Exact Flutterwave webhook verification hash. | Preview and Production entries exist, masked; validity is unverified. |
| `COMMERCE_PAYMENT_ENVIRONMENT` | Explicit `sandbox` or `production`; unset fails closed. Never use live mode without separate approval. | Preview is `sandbox`. Production entry absent. |
| `COMMERCE_PAYMENT_WORKER_ENABLED` | Operator activation gate; must remain `false` until the durable worker is deployed and fully verified. | `false` in Preview and Production. |
| `SHIPBUBBLE_API_KEY` | Shipbubble provider key; use a sandbox key in Preview. | Preview only. Production entry absent. |
| `COMMERCE_SHIPBUBBLE_ADDRESS_CHECK_TOKEN` | Server-side authorization token for the address-check flow. | Preview only. Production entry absent. |
| `TERMII_BASE_URL` | Account-specific Termii API root; Commerce appends `/api/sms/send`. | Preview only; configured as `https://v4.api.termii.com`. |
| `TERMII_API_KEY` | Termii API credential; encrypted/server-only. | Preview only; value masked and not provider-validated. |
| `TERMII_SENDER_ID` | Approved Termii sender ID (3–11 characters under current route validation). DND transactional SMS must be enabled. | **Absent.** The Termii dashboard screenshot shows the sender-ID application awaiting required documents/review. |
| `COMMERCE_HANDOFF_OTP_SECRET` | Random server-only HMAC secret; at least 32 UTF-8 bytes. | Preview only; generated and encrypted. |
| `COMMERCE_WHATSAPP_APP_SECRET` | Meta App Secret used to verify signed inbound webhooks. | Absent from Preview and Production. |
| `COMMERCE_WHATSAPP_WEBHOOK_VERIFY_TOKEN` | Meta webhook verification token; at least 24 characters. | Absent from Preview and Production. |
| `COMMERCE_WHATSAPP_ENCRYPTION_KEY` | Base64 encoding of exactly 32 random bytes; encrypts workspace WhatsApp access tokens. | Absent from Preview and Production. |
| `COMMERCE_WHATSAPP_GRAPH_VERSION` | Supported Meta Graph version in `vNN.N` format. | Absent from Preview and Production. |
| `COMMERCE_VERCEL_TOKEN` | Server-only Vercel token with least-privilege permission to manage domains on the Commerce project. | **Absent.** |
| `COMMERCE_VERCEL_PROJECT_ID` | Vercel project ID used by custom-domain operations. | Preview and Production entries exist. |
| `COMMERCE_VERCEL_TEAM_ID` | Vercel team ID, when required by the project API. | Preview and Production entries exist. |
| `COMMERCE_AI_API_KEY` | Server-only key for the configured Commerce AI endpoint. | Preview and Production entries exist, masked; provider acceptance is unverified. |
| `COMMERCE_AI_ENDPOINT` | HTTPS endpoint for the compatible AI API; localhost is permitted only outside Production. | Preview, Production and Development entries exist, masked in inventory. |
| `COMMERCE_AI_MODEL` | Model identifier accepted by the configured endpoint. | Preview and Production entries exist, masked in inventory. |
| `COMMERCE_AI_VISION_MODEL` | Image-capable JSON-mode model used only when a merchant attaches product photos to the Store Builder. | Branch-scoped Preview variable for `feat/customer-shopping-p0-hardening`; Production is unchanged. |
| `CRON_SECRET` | High-entropy Bearer token for protected cron routes, including domain SSL observation and Commerce operations. | Preview and Production entries exist, masked; scheduled caller values must match. |
| `COMMERCE_OUTBOUND_WEBHOOK_WORKER_SECRET` | Server-only shared secret authorizing the outbound webhook worker endpoint. | Preview and Production entries exist, masked. |
| `COMMERCE_WEBHOOK_ENCRYPTION_KEY` | Base64 encoding of exactly 32 random bytes for encrypted outbound webhook secrets. | Preview and Production entries exist, masked. |

The optional Preview payment-test entries `PAYSTACK_SANDBOX_WEBHOOK_URL` and `PAYSTACK_SANDBOX_PING_TOKEN` are present in the Vercel inventory. They are test-harness configuration, not a substitute for registering and validating the real provider webhook.

### Current known gaps

1. Termii sender ID is not approved/configured. SMS acceptance testing cannot be completed until the sender ID is approved and transactional DND SMS is enabled.
2. `COMMERCE_VERCEL_TOKEN` is missing. Custom-domain add/remove/verify operations will fail closed even though project and team IDs are present.
3. All four Meta WhatsApp runtime values are absent. WhatsApp webhook verification, signed message ingestion and token encryption are not ready for a live connection.
4. Production lacks Paystack API/signing credentials, `COMMERCE_PAYMENT_ENVIRONMENT`, Shipbubble credentials and the address-check token. Flutterwave entries are present but their masked values/mode are not validated.
5. `NEXT_PUBLIC_SITE_URL` Production value still uses the `automation-hazel-sigma.vercel.app` host; verify or replace it with the approved canonical Commerce host before provider webhook registration or customer release.
6. Presence of AI, Supabase, cron and worker secrets is not proof that the values are correct or that their corresponding runtime/workers are deployed.

## 3. GitHub Actions configuration (not Vercel variables)

The workflow configuration below uses GitHub repository/environment variables and secrets. These must be audited in **Repository Settings → Secrets and variables → Actions** and the protected **production** environment. The connected GitHub tool did not expose the configured secret-value inventory, so their presence and validity are **not verified here**.

| Workflow / purpose | GitHub variable(s) | GitHub secret(s) |
|---|---|---|
| Protected Production release | Production environment variable: `APPROVED_COMMERCE_PRODUCTION_SUPABASE_PROJECT_REF` (must match the separately approved Production database ref). | Production environment secret: `VERCEL_TOKEN`. |
| Commerce operations cron caller | Repository variable: `COMMERCE_OPERATIONS_CRON_URL` (HTTPS cron route). | `CRON_SECRET`. |
| Operations monitoring and inventory-reservation recovery | Repository variable: `COMMERCE_OPERATIONS_SUPABASE_URL`. | `COMMERCE_OPERATIONS_SUPABASE_SERVICE_ROLE_KEY`. |
| Backup source | Variables: `COMMERCE_BACKUP_SUPABASE_URL`, `COMMERCE_BACKUP_STORAGE_S3_ENDPOINT`, `COMMERCE_BACKUP_STORAGE_REGION`, `COMMERCE_BACKUP_S3_ENDPOINT`, `COMMERCE_BACKUP_S3_REGION`, `COMMERCE_BACKUP_S3_BUCKET`. | Secrets: `COMMERCE_BACKUP_DATABASE_URL`, `COMMERCE_BACKUP_SERVICE_ROLE_KEY`, `COMMERCE_BACKUP_AGE_RECIPIENT`, `COMMERCE_BACKUP_STORAGE_S3_ACCESS_KEY_ID`, `COMMERCE_BACKUP_STORAGE_S3_SECRET_ACCESS_KEY`, `COMMERCE_BACKUP_S3_ACCESS_KEY_ID`, `COMMERCE_BACKUP_S3_SECRET_ACCESS_KEY`. |
| Isolated backup restore verification | Variables: `COMMERCE_BACKUP_RESTORE_TARGET_APPROVED` (must be `true` only after an isolated restore target is provisioned), `COMMERCE_BACKUP_RESTORE_STORAGE_S3_ENDPOINT`, `COMMERCE_BACKUP_RESTORE_STORAGE_S3_REGION`. | Secrets: `COMMERCE_BACKUP_AGE_IDENTITY`, `COMMERCE_BACKUP_RESTORE_DATABASE_URL`, `COMMERCE_BACKUP_RESTORE_STORAGE_S3_ACCESS_KEY_ID`, `COMMERCE_BACKUP_RESTORE_STORAGE_S3_SECRET_ACCESS_KEY`. |

The production-release workflow also re-reads the Vercel Production environment and requires these runtime variable names before it can deploy: `COMMERCE_SUPABASE_PROJECT_REF`, `NEXT_PUBLIC_COMMERCE_SUPABASE_URL`, `NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY`, `COMMERCE_SUPABASE_SECRET_KEY`, `NEXT_PUBLIC_SITE_URL`, `PAYSTACK_SECRET_KEY`, `PAYSTACK_WEBHOOK_SECRETS`, `FLUTTERWAVE_SECRET_KEY` and `FLUTTERWAVE_WEBHOOK_SECRET_HASH`. It validates the Paystack `whk_` → `whsec_` object and compares the Supabase project ref with the protected GitHub Production variable. A present variable is not sufficient if its value is invalid or points to the wrong project.

## 4. Release-readiness checks

Before the next review, verify each item with masked values or provider dashboards; do not paste secrets into chat:

- [ ] Vercel Preview/Production Commerce Supabase URL, publishable key and project ref match the approved dedicated project. Confirm the secret key is valid server-side.
- [ ] Review the Production `NEXT_PUBLIC_SITE_URL` host and confirm it is the intended canonical Commerce origin.
- [ ] Complete Paystack and Flutterwave sandbox signature/transaction tests; do not activate the payment worker while worker runtime and recovery remain unverified.
- [ ] Configure Production payment credentials only after a separate live-mode authorization and real production webhook verification plan.
- [ ] Complete Shipbubble sandbox quote/booking/tracking acceptance; do not copy sandbox keys into Production.
- [ ] Finish Termii sender registration, configure the approved Sender ID and prove provider acceptance with a consented test handset. Provider acceptance is not proof of handset delivery.
- [ ] Configure Meta WhatsApp credentials, verify GET challenge and POST signature, and run consent/template/opt-out acceptance tests.
- [ ] Add the least-privilege Vercel token and verify domain add/remove/verify behavior in Preview.
- [ ] Verify cron and outbound worker secrets against their actual callers; verify worker schedules, heartbeat, retries and dead-letter recovery.
- [ ] Audit every GitHub Actions variable/secret listed above; run backup and isolated restore verification.
- [ ] Re-run Application CI, Database CI and browser acceptance on the exact review commit. Treat CI, merge approval, migration approval and Production release as separate gates.

## 5. Local setup

```bash
cp .env.example .env.local
npm install
npm run dev
```

Use real local development credentials only in an untracked `.env.local`. Start with a disposable local Supabase stack for automated tests. Do not copy production credentials into local files or GitHub logs.


## Customer shopping and merchant growth environment

| Name | Environment | Required for | Notes |
|---|---|---|---|
| GROQ_API_KEY | Preview; Production only after approval | AI campaign copy assistant | Server-only secret. The endpoint returns 503 when absent. Never expose it to browser code. |
| GROQ_MODEL | Preview; Production only after approval | AI campaign copy assistant | Explicit Groq model identifier selected for the project. No model is assumed by the application. |
| TERMII_API_KEY | Preview | Transactional SMS worker | Server-only. Use only in the intended environment. |
| TERMII_BASE_URL | Preview | Transactional SMS worker | Must be HTTPS; application appends /api/sms/send. |
| TERMII_SENDER_ID | Preview | Transactional SMS worker | Requires the approved sender ID. Currently absent/pending registration. |
| CRON_SECRET | Preview | Transactional SMS worker | The worker checks this exact bearer secret before claiming jobs. |
| COMMERCE_OPERATIONS_CRON_URL | GitHub Actions repository variable | Scheduled notification dispatcher | HTTPS URL of the existing commerce-operations cron endpoint; the dispatcher derives the notifications endpoint from it. |

The transactional SMS checkbox is optional and unchecked by default. Do not use marketing consent as a substitute for transactional notification consent. The worker does not claim queued notifications until the Termii key, HTTPS base URL and approved sender ID are all present.

Do not mark the AI campaign assistant operational until GROQ_API_KEY and GROQ_MODEL are set in the intended Vercel environment and a draft-generation smoke test succeeds. Do not mark SMS operational until the sender ID is approved and a consented test SMS is accepted by Termii.

No new credentials were written to Vercel or Production by this implementation branch.


## Phase 3 growth automation

| Name | Environment | Purpose | Notes |
|---|---|---|---|
| COMMERCE_GROWTH_IDENTITY_HMAC_SECRET | Preview; Production only after approval | Keyed identity/session/recovery hashes | Optional only if the existing server-only Supabase secret is used as fallback; prefer a distinct random secret. Do not rotate without an identity migration plan. |
| RESEND_API_KEY | Preview | Abandoned-cart email reminders | Server-only; worker will not claim email jobs when absent. |
| RESEND_FROM_EMAIL | Preview | Verified sender for recovery email | Must be an approved sender/domain in Resend. |
| TERMII_API_KEY | Preview | Abandoned-cart SMS reminders | Server-only. |
| TERMII_BASE_URL | Preview | Termii API root | HTTPS only. |
| TERMII_SENDER_ID | Preview | SMS sender | Must be approved; current sender registration is pending. |
| CRON_SECRET | Preview and GitHub Actions secret | Recovery, notification and ledger workers | Each worker checks exact Bearer secret before claiming or reconciling. |
| COMMERCE_OPERATIONS_CRON_URL | GitHub Actions repository variable | Scheduled worker dispatcher | Existing HTTPS operations cron URL; dispatcher derives the individual worker route. |

Abandoned-cart recovery is disabled for each workspace by default. Customers must explicitly opt into email and/or SMS on the saved-cart form. Transactional order notifications have a different unchecked-by-default control. Do not use transactional SMS consent as marketing permission.

## Phase 4 product feed

No additional feed secret is required. The workspace owner must enable the optional feed in Marketing & customer growth. The current feed is limited to Nigeria (NG) and NGN and exports available, active product variants with an image. Merchants must configure and validate their own Merchant Center account, business profile, shipping and tax settings and product policy status. Feed availability does not imply ad placement or item approval.

The current price exporter uses 2-decimal minor units. Do not enable additional currencies until their minor-unit and tax display rules are implemented and covered by regression tests.
