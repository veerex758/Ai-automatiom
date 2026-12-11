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
| 6 | Authentication/authorization/tenancy/roles | PARTIAL | Supabase Auth and database-backed owner/admin/manager/staff roles exist. Merged PR #9 aligns store/catalogue/inventory UI and server-action writes with DB roles; merged PR #6 restricts full addresses to owner/admin/manager and SQL-tests staff denial. Cashier/fulfilment/support/platform-admin roles and full account lifecycle controls remain missing. |
| 7 | Merchant registration and onboarding | PARTIAL | Sign-up and idempotent workspace bootstrap exist. Verification/approval/KYC policy, staff invites and suspension workflow are not complete. |
| 8 | Merchant workspace/settings | PARTIAL | Dashboard, stores/channels, customers, orders and operational pages exist. Full settings, staff/integration management and verified metrics remain open. |
| 9 | Product catalogue/media/pricing/publishing | PARTIAL | Basic product edit/status/SKU/price and variants exist. Secure image upload, categories/tags/option groups, search/filter/pagination remain incomplete. |
| 10 | Inventory ledger/reservations/concurrency | PARTIAL | Atomic order/POS reservation, locations and adjustments exist. Expiry, full ledger/recovery matrix and concurrent PostgreSQL fault testing remain open. |
| 11 | Storefront/discovery/cart/checkout | PARTIAL | Public storefront and guest checkout exist; pricing/stock are revalidated server-side. Onboarding offers five currencies, but online gateway checkout is NGN-only. PR #10 adds early provider/currency preflight and consistent POS/WhatsApp UI; pending CI. Persistent cart, search/filter, delivery/pickup, shipping/tax and full customer E2E are incomplete. |
| 12 | Orders/fulfilment/address privacy | PARTIAL | Merged PR #6 restricts full-address reads to owner/admin/manager and denies ordinary staff; migration replay, advisors, lint and rollback SQL tests passed on disposable local Supabase. Assigned fulfilment, audited support access and the full privacy matrix remain open. |
| 13 | Payment model/orchestration | PARTIAL | Payment attempts, internal references, idempotency and amount/currency validation foundations exist. Refunds, disputes/chargebacks, settlement and complete provider interface remain open. |
| 14 | Paystack | PARTIAL | Merged PR #7 adds timestamped `Paystack-Signature`, raw-byte HMAC, key-ID mapped `whsec_` secrets, five-minute replay tolerance, rotation overlap and downgrade rejection. Full CI passed on final Paystack head `4cd02fb...`; provider sandbox transactions and webhook delivery remain untested. |
| 15 | Flutterwave | PARTIAL | Initialization, `verif-hash`, provider API verification and amount/currency checks exist. Sandbox and live-mode verification not performed. |
| 16 | Durable webhooks/queue/retries/DLQ | PARTIAL | Ledger, PGMQ queue, bounded retries, DLQ/replay and worker code exist. Isolated DB regression test and worker deployment/monitoring remain open. |
| 17 | Recovery/refunds/reconciliation/audit | PARTIAL | Reconciliation jobs and manual-review foundations exist. Provider refunds, partial refund rules, provider outage and missed-webhook sandbox tests remain. |
| 18 | POS | PARTIAL | Browser multi-line basket, atomic stock validation and idempotency exist. Cash tender/change, cashier role, register/session, receipts, void/refund and hardware are not complete. |
| 19 | WhatsApp | MISSING for official automation | Existing flow is staff-assisted and manually opens a prefilled chat. Official Cloud API/BSP webhook, opt-in, dedupe, mapping and outbound automation are missing. |
| 20 | Notifications/receipts | MISSING | No fully configured, durable event-driven delivery provider and preference system verified. |
| 21 | Platform admin/support | MISSING | No complete least-privilege admin console, audited PII reveal, merchant review or financial support workflow verified. |
| 22 | Security/privacy/abuse review | PARTIAL | RLS, rate limits, webhook signatures and SQL tests exist. Full adversarial tests, dependency/secret scan, privacy/retention/legal review remain. |
| 23 | Reliability/observability/backup/recovery | BLOCKED | Worker and runbook foundations exist. Worker deployment, metrics/alerts and isolated backup restore evidence are absent. |
| 24 | Performance/accessibility/responsive/SEO | PARTIAL | Merged PR #9 adds `noindex` metadata to merchant/auth/order/payment pages, robots rules for API/auth callback endpoints, role-aware read-only UI for staff and matching server-action guards. CI and disposable Database CI passed on final head `f87f5e2...`. Device, keyboard/screen-reader and measured performance remain unverified. |
| 25 | Full testing and acceptance matrix | PARTIAL | Vitest, Playwright and SQL suites exist. Provider sandbox, worker crash/two-worker, support/fulfilment role and full privacy tests remain. |
| 26 | Defect correction/hardening | PARTIAL | Address privacy, Paystack signature/rotation, private-page indexing and role-aligned write controls are integrated through PRs #6, #7 and #9 with green application/database CI. Provider configuration/currency preflight remains under PR #10; further payment, fulfilment and operational defects remain. |
| 27 | Migration/data integrity/release safety | BLOCKED | Integrated feature branch clean local migration replay, security advisors, schema lint and all rollback SQL tests passed in Database CI run `48874519446` on `f218850...`. Dedicated Commerce database and production-like isolated schema snapshot remain unavailable; no shared DB writes occurred. |
| 28 | CI/CD/Git/release controls | PARTIAL | GitHub CI and manual release workflow exist; Git deploy disabled, previews disabled. Hobby plan blocks stronger project deployment source policy. |
| 29 | Production readiness/go-no-go | BLOCKED | Critical isolation, address privacy, provider, worker, backup and feature gaps remain. Current decision is NO-GO. |
| 30 | Authorized release/post-release verification | BLOCKED | No exact production authorization, dedicated DB, provider live configuration or approved release SHA. No deployment made. |
| 31 | Handover/evidence/operating plan | PARTIAL | Scope, architecture, requirements traceability and operations runbook are integrated by PR #8; Stage 1–31 status refreshed after PR #9. Final handover evidence, live operations, backup/restore and production information remain unavailable until remaining gates pass. |

## Active engineering work

| Work | Branch / PR | Latest evidence |
|---|---|---|
| Private indexing / role-aware controls | PR #9 | Merged into `feat/commerce-foundation` as `f1818a3...`; full CI and disposable Database CI passed |
| Address read-role restriction | `fix/restrict-order-address-read-roles`, PR #6 | Merged into `feat/commerce-foundation` as `020834f...`; application CI and Database CI passed |
| Payment configuration / currency preflight | `fix/payment-configuration-currency-guards`, PR #10 | Draft; application and Database CI running on head `34d7b3...` |

PRs #2, #3, #4 and #5 were closed unmerged when superseded by corrected branches/verification runs. PRs #6 (address privacy), #7 (Paystack signing), #8 (stage documentation) and #9 (role/SEO controls) are integrated into `feat/commerce-foundation`. PR #10 is draft and pending verification. PR #1 remains open as a draft against `main`; no merge to `main` has occurred.

## Current release decision

**NO-GO.** Do not enable customer payment acceptance, apply migrations to the shared Victor project, or deploy. Reconsider only after dedicated database ownership, the full role-based address matrix, sandbox transactions, worker/recovery/backup tests, security review and exact release authorization are satisfied.
