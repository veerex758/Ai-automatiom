# Commerce Platform — Stage 1–31 evidence status

**Evidence snapshot:** 11 December 2026  
**Rule:** No stage is marked COMPLETE unless all of its PDF exit-gate criteria have evidence. A green unit/CI suite is not equivalent to provider, database-isolation or production verification.

| Stage | Name | Status | Main evidence / blocker |
|---:|---|---|---|
| 1 | Canonical project and product scope | PARTIAL | Product scope recorded in `project-scope.md`; canonical name is Commerce Platform. ProofPort is a separate workstream sharing the active Victor DB/Auth. Launch-policy unknowns remain. |
| 2 | Accounts, Supabase, Vercel, environments and isolation | BLOCKED | Candidate Vercel project identified; previews disabled and Git builds disabled in config. Victor Supabase project is shared with ProofPort. No dedicated Commerce project confirmed. |
| 3 | Repository/application/architecture baseline | PARTIAL | Route, stack and data architecture recorded in `architecture.md`; some exhaustive endpoint/test inventory and ownership questions remain. |
| 4 | Requirements traceability | PARTIAL | `requirements-traceability.md` maps key journeys to code/tests/status; business-policy decisions and full acceptance matrix remain open. |
| 5 | Database ownership/sharing/migration safety | BLOCKED | Shared project/Auth/schema confirmed; no Commerce DDL applied to it. Dedicated project selection and its migration ledger/schema comparison remain unresolved. |
| 6 | Authentication/authorization/tenancy/roles | PARTIAL | Supabase Auth and workspace roles exist. Cashier/fulfilment/support/platform-admin roles and full account lifecycle controls are missing. |
| 7 | Merchant registration and onboarding | PARTIAL | Sign-up and idempotent workspace bootstrap exist. Verification/approval/KYC policy, staff invites and suspension workflow are not complete. |
| 8 | Merchant workspace/settings | PARTIAL | Dashboard, stores/channels, customers, orders and operational pages exist. Full settings, staff/integration management and verified metrics remain open. |
| 9 | Product catalogue/media/pricing/publishing | PARTIAL | Basic product edit/status/SKU/price and variants exist. Secure image upload, categories/tags/option groups, search/filter/pagination remain incomplete. |
| 10 | Inventory ledger/reservations/concurrency | PARTIAL | Atomic order/POS reservation, locations and adjustments exist. Expiry, full ledger/recovery matrix and concurrent PostgreSQL fault testing remain open. |
| 11 | Storefront/discovery/cart/checkout | PARTIAL | Public storefront and guest checkout exist; pricing/stock are revalidated server-side. Persistent cart, search/filter, delivery/pickup, shipping/tax and full customer E2E are incomplete. |
| 12 | Orders/fulfilment/address privacy | BLOCKED | Address snapshot and public tracking minimization exist. Original staff read policy was too broad; restricted policy/test are in draft PR #6. Application CI passed on the prior head; the corrected staff SQL test is being rerun in local Database CI. Assigned fulfilment, support and full privacy matrix still missing. |
| 13 | Payment model/orchestration | PARTIAL | Payment attempts, internal references, idempotency and amount/currency validation foundations exist. Refunds, disputes/chargebacks, settlement and complete provider interface remain open. |
| 14 | Paystack | PARTIAL | Timestamped signature code, raw-byte verification, key-ID mapping and rotation support prepared in PR #5. Provider sandbox transactions and webhook delivery remain untested. |
| 15 | Flutterwave | PARTIAL | Initialization, `verif-hash`, provider API verification and amount/currency checks exist. Sandbox and live-mode verification not performed. |
| 16 | Durable webhooks/queue/retries/DLQ | PARTIAL | Ledger, PGMQ queue, bounded retries, DLQ/replay and worker code exist. Isolated DB regression test and worker deployment/monitoring remain open. |
| 17 | Recovery/refunds/reconciliation/audit | PARTIAL | Reconciliation jobs and manual-review foundations exist. Provider refunds, partial refund rules, provider outage and missed-webhook sandbox tests remain. |
| 18 | POS | PARTIAL | Browser multi-line basket, atomic stock validation and idempotency exist. Cash tender/change, cashier role, register/session, receipts, void/refund and hardware are not complete. |
| 19 | WhatsApp | MISSING for official automation | Existing flow is staff-assisted and manually opens a prefilled chat. Official Cloud API/BSP webhook, opt-in, dedupe, mapping and outbound automation are missing. |
| 20 | Notifications/receipts | MISSING | No fully configured, durable event-driven delivery provider and preference system verified. |
| 21 | Platform admin/support | MISSING | No complete least-privilege admin console, audited PII reveal, merchant review or financial support workflow verified. |
| 22 | Security/privacy/abuse review | PARTIAL | RLS, rate limits, webhook signatures and SQL tests exist. Full adversarial tests, dependency/secret scan, privacy/retention/legal review remain. |
| 23 | Reliability/observability/backup/recovery | BLOCKED | Worker and runbook foundations exist. Worker deployment, metrics/alerts and isolated backup restore evidence are absent. |
| 24 | Performance/accessibility/responsive/SEO | PARTIAL | Playwright E2E exists. Device, keyboard/screen-reader, performance and SEO measurements not evidenced. |
| 25 | Full testing and acceptance matrix | PARTIAL | Vitest, Playwright and SQL suites exist. Provider sandbox, worker crash/two-worker, support/fulfilment role and full privacy tests remain. |
| 26 | Defect correction/hardening | PARTIAL | Paystack and address-policy defects are being corrected in isolated PRs. Corrected PR CI and database SQL must pass before integration. |
| 27 | Migration/data integrity/release safety | BLOCKED | Migrations replay on a disposable local database; first address SQL run found malformed test syntax. Corrected database CI is pending. No shared DB writes occurred. |
| 28 | CI/CD/Git/release controls | PARTIAL | GitHub CI and manual release workflow exist; Git deploy disabled, previews disabled. Hobby plan blocks stronger project deployment source policy. |
| 29 | Production readiness/go-no-go | BLOCKED | Critical isolation, address privacy, provider, worker, backup and feature gaps remain. Current decision is NO-GO. |
| 30 | Authorized release/post-release verification | BLOCKED | No exact production authorization, dedicated DB, provider live configuration or approved release SHA. No deployment made. |
| 31 | Handover/evidence/operating plan | PARTIAL | Scope, architecture, requirements, operations and stage-status docs are being added; final handover waits on the remaining engineering and verification work. |

## Active engineering work

| Work | Branch / PR | Latest evidence |
|---|---|---|
| Paystack key-ID / secret rotation | `fix/paystack-webhook-key-rotation`, PR #7 | Awaiting CI on final head |
| Address read-role restriction | `fix/restrict-order-address-read-roles`, PR #6 | Corrected SQL test on final head; full Database CI pending |
| Foundation | `feat/commerce-foundation`, PR #1 | Original feature remains a draft against `main` |

PRs #2, #3, #4 and #5 were closed unmerged when superseded by corrected branches/verification runs.

## Current release decision

**NO-GO.** Do not enable customer payment acceptance, apply migrations to the shared Victor project, or deploy. Reconsider only after dedicated database ownership, the full role-based address matrix, sandbox transactions, worker/recovery/backup tests, security review and exact release authorization are satisfied.
