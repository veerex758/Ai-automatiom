# Commerce Platform — prioritized defect and gap register

**Evidence snapshot:** 13 December 2026  
**Statuses:** FIXED, MITIGATED, OPEN, BLOCKED, DEFERRED. A CI test pass is not evidence of external provider or production readiness.

## Fixed / mitigated defects

| ID | Severity | Defect | Root cause / affected flow | Fix and regression evidence | Status |
|---|---|---|---|---|---|
| DEF-001 | HIGH | New Paystack payment references contained an underscore | Merchant checkout, guest checkout and guest retry generated `commerce_...`; unsupported characters could cause provider initialization failure | PR #13 centralized `commerce-<32 hex>` generation, added validation tests and forward-only SQL compatibility for legacy underscore records. Application CI `48941759275`, Database CI `48941758108` passed | FIXED |
| DEF-002 | HIGH | Guest payment retry used a legacy single webhook-secret variable | Retry configuration could reject valid current multi-key Paystack webhook setup or diverge from checkout configuration | PR #13 switched retry readiness to the shared provider configuration helper. Application and Database CI passed | FIXED |
| DEF-003 | HIGH | Ordinary staff could create POS sales through direct security-definer RPCs | POS routines relied on workspace membership rather than operation permission | PR #14 restricts single-/multi-line POS RPCs to owner/admin/manager; six-operation denial suite includes both POS RPCs. Database CI `48942457141` passed | MITIGATED |
| DEF-004 | HIGH | Ordinary staff could change order state through direct RPC | Order status function included staff in privileged transition roles | PR #14 restricts order transition RPC and server action to owner/admin/manager. Database CI `48942457141` passed | MITIGATED |
| DEF-005 | HIGH | Ordinary staff could mutate payment setup via exposed RPCs | Payment retry, reference attachment and initialization-failure functions used membership-only authorization | PR #14 restricts all three RPCs and payment initialization action to owner/admin/manager. Six direct-RPC SQL denials passed | MITIGATED |
| DEF-006 | HIGH | Ordinary staff could see order address-related UI actions | Orders screen previously rendered address and state-transition controls for staff even though DB address policy denies full address | PR #14 hides address previews and management controls for staff; staff-specific negative RPC checks and existing address tests pass in Database CI | MITIGATED |
| DEF-024 | HIGH | Product image upload could retain sensitive embedded metadata and exceed serverless request limits | Original PNG/JPEG/WebP uploads preserved EXIF/XMP/IPTC/text/unknown chunks; a 5 MiB file allowance plus multipart overhead could exceed Vercel's standard 4.5 MB request ceiling | PR #15 adds server-side format sanitization, metadata-stripping regression tests, a 4 MiB storage/upload cap and 4.4 MB Server Action limit; Application CI `48992499873` and Database CI `48992499821` passed | FIXED; malware scanning/re-encoding remains scale hardening |
| DEF-026 | MEDIUM | Storefront tests had cross-test browser cart state and an ambiguous product text selector | Shared jsdom localStorage caused a cart-removal test to restore prior test state; `getByText` matched product heading and cart line in search coverage | PR #17 clears localStorage before each test and uses an accessible heading query while covering product/description/variant search; Application CI `49081392806` passed the full unit and Playwright suites | FIXED |

## Open / release-blocking defects and gaps

| ID | Severity | Defect / gap | Affected workflows | Required next action / owner | Status |
|---|---|---|---|---|---|
| DEF-007 | CRITICAL | No isolated active Commerce Supabase project in Victor | Auth, RLS, migration ownership, storage, webhooks, workers, production data | User/organization owner must provision or explicitly authorize a dedicated active project; engineering then compares schema/Auth/storage/ledger | BLOCKED |
| DEF-008 | HIGH | Commerce Vercel Production environment incomplete | Application cannot connect to dedicated Commerce Supabase or provider APIs | User configures Commerce-only project ref/URL/publishable/service key and provider sandbox variables in secure settings | BLOCKED |
| DEF-009 | HIGH | Paystack sandbox end-to-end not run | Hosted checkout, provider verification and webhook processing | Configure sandbox credentials, callback/webhook URL and execute success/failure/duplicate/invalid-signature cases | OPEN |
| DEF-010 | HIGH | Flutterwave sandbox end-to-end not run | Initialization, verification and webhook processing | Configure sandbox credentials and webhook secret hash; execute provider contract/E2E matrix | OPEN |
| DEF-011 | HIGH | Webhook worker and scheduler not deployed | Durable queue can accumulate without active processing | Deploy to dedicated project only after approval; monitor queue age, retries, DLQ and heartbeats | BLOCKED |
| DEF-012 | HIGH | Deployed worker and scheduler restart/recovery are unverified | Background payment processing recovery | PR #16 adds a disposable process-kill fault test: kill a `psql` worker during an active 30-second queue lease and verify one safe redelivery after expiry; Database CI `48996936816` passed. The Supabase Edge Function worker and scheduler are still not deployed. After the dedicated Commerce project is provisioned, deploy and test worker/container restart, heartbeat, queue age and DLQ recovery. | PARTIAL; live deployment blocked |
| DEF-013 | HIGH | Refund/partial refund/reversal/chargeback lifecycle incomplete | Financial recovery and reconciliation | Obtain refund policy/approval, implement provider refund adapters, balance checks and immutable audit tests | OPEN |
| DEF-014 | HIGH | Fulfilment assignment and driver address access incomplete | Dispatch, delivery, privacy | Define assignment model/field-level permissions and test assigned vs unassigned drivers | OPEN |
| DEF-015 | HIGH | Support/admin access and elevated PII reveal absent | Customer support and platform operations | Define support role and audited reveal process; keep support distinct from financial admin | OPEN |
| DEF-016 | HIGH | POS cash tender, change, register/session, receipts and void/refund absent | In-person payments and merchant audit | Define cash rules and cashier model; implement tender ledger, receipt and void/refund controls | OPEN |
| DEF-017 | HIGH | Merchant review/KYC/suspension and staff invitations incomplete | Account lifecycle and merchant trust | Approve jurisdictional requirements and merchant policy; implement states and invitation lifecycle | OPEN |
| DEF-018 | HIGH | Official WhatsApp Business API/BSP missing | Conversation-to-order and outbound updates | Configure official account/provider, webhook signature, consent, mapping and handoff | OPEN |
| DEF-019 | MEDIUM | Notifications/receipts lack a verified provider and durable delivery | Merchant/customer communication | Select provider, add event outbox, delivery IDs, retries and opt-out handling | OPEN |
| DEF-020 | HIGH | Full security/privacy matrix incomplete | Cross-tenant access, address data, support/export/logging | Run complete role/IDOR/export/logging tests against dedicated isolated DB | OPEN |
| DEF-021 | HIGH | Backup and restore not proven | Data-loss recovery | Test restore to isolated environment; agree and measure RPO/RTO | OPEN |
| DEF-022 | MEDIUM | Performance/accessibility evidence incomplete | Mobile checkout and merchant operations | Measure realistic page performance and run keyboard/screen-reader/device tests | OPEN |
| DEF-025 | MEDIUM | Product catalogue taxonomy and richer customer discovery incomplete | Merchant product management and public storefront discovery | PR #16 delivers tenant-scoped title search, status filtering, pagination and variant create/edit. PR #17 adds customer-facing product name/description/variant search and store-scoped cart persistence; its unit, E2E and Database CI passed. Categories/tags/option groups plus customer taxonomy filters/sorting/pagination remain open. | OPEN |
| DEF-023 | MEDIUM | Vercel manual dashboard/CLI deployment bypass cannot be fully prevented on current Hobby plan | Release integrity | Keep exact-commit protected workflow, confirm project Preview toggle in UI and evaluate plan only with approval | OPEN |

## Current release status

**NO-GO.** The fixed code defects above have passing CI evidence, but critical infrastructure, provider sandbox, worker operation, privacy, financial recovery, backup and operational acceptance gates remain open.
