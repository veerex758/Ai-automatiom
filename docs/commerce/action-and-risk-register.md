# Commerce Platform — action and risk register

**Evidence snapshot:** 13 December 2026  
**Scope:** Only `veerex758/Ai-automatiom` and its Commerce feature branch. Aivanta and ProofPort are separate systems.

## Action log

| ID | Action | Classification | Target | Evidence / result | Safety disposition |
|---|---|---|---|---|---|
| ACT-001 | Identify exact repository and product | Read-only | GitHub repository metadata, feature branch and PR #1 | Canonical repo `veerex758/Ai-automatiom`; Commerce product source on `feat/commerce-foundation` | Done |
| ACT-002 | Identify connected Supabase organizations/projects | Read-only | Connected Supabase account listings | Victor has two active projects: ProofPort-shared `supabase-bistre-mirror` and the separate dedicated Commerce `commerce-platform`; the inactive Commerce-named project in the other organization is outside scope | Done; no database writes |
| ACT-003 | Identify Vercel Commerce project | Read-only | Vercel `automation` in Victor | Git-linked to repository; only initial-main production deployment observed | Done; no deployment |
| ACT-004 | Inspect environment-variable names | Read-only | Vercel Production environment inventory | Commerce Supabase URL, publishable key and project-ref are empty; no values were printed/decrypted | Done |
| ACT-005 | Inspect Commerce implementation, migration and CI baseline | Read-only | `feat/commerce-foundation` | Application, migration, payment, worker, role and test foundations inspected; several domains remain partial/missing | Done; evidence in architecture and traceability |
| ACT-006 | Integrate worker lease recovery test | Reversible code merge | PR #12 → Commerce feature branch | Merge `3322b63241c28d01dabb818a4f7d9a73b4d7e195`; Application CI `48877531476`, Database CI `48877531605` passed | Done; no external DB touched |
| ACT-007 | Correct provider transaction reference format | Reversible code merge | PR #13 → Commerce feature branch | Merge `ac5d0df854bb22b78eae4628d70b56dd8471a5ce`; Application CI `48941759275`, Database CI `48941758108` passed | Done; no provider transaction run |
| ACT-008 | Restrict staff direct POS/order/payment RPC access | Reversible code merge | PR #14 → Commerce feature branch | Merge `66d495bc174f44bfefa546a2dd4f26bfc0731b7a`; Application CI `48942457131`, Database CI `48942457141` passed | Done; only disposable local DB in CI |
| ACT-009 | Update stage, requirements, source-of-truth and runbook evidence | Reversible documentation change | Commerce feature branch | Stage 0–31 status, acceptance mapping and environment/runbook refreshed | Done |
| ACT-010 | Review final integration PR | Read-only | PR #1 | PR #1 remains open/draft against `main`; not merged | Deliberately not merged |
| ACT-011 | Integrate secure private product media | Reversible code merge | PR #15 → `feat/commerce-foundation` | Squash merge `b60e9c90fa029f7e1e5eeb13304e9ddc244e101b`; Application CI `48992499873` and Database CI `48992499821` passed on PR head `a50f9c4d450fad80fc1674b64604c45a9fa8bf9a`; no remote database or deployment touched | Done; feature branch only |
| ACT-012 | Expand delivery-address privacy regression matrix | Reversible test-only change | `supabase/tests/guest_delivery_address.sql` on `feat/commerce-foundation` | Added positive owner/admin/manager reads, negative ordinary-staff and other-merchant reads, and guessed/altered public-token plus full address-field omission assertions. Application CI `48994577646` and Database CI `48994577702` passed after correcting the SQL block delimiters; disposable local DB only. | Done; broader driver/support matrix open |
| ACT-013 | Integrate product variants, searchable catalogue and worker process-kill test | Reversible feature-branch merge | PR #16 → `feat/commerce-foundation` | Squash merge `18019fbc6997623c8654a669c929aad4943dd996`; Application CI `48996936808` and Database CI `48996936816` passed on head `8bb68858176498cc733411b3062aa586109639c6`; tests used only synthetic data and disposable local Supabase. | Done; feature branch only |
| ACT-014 | Provision isolated Commerce Supabase project | Explicitly user-authorized external resource creation | Victor Supabase organization | Created `commerce-platform` in `ap-south-1`; project status verified `ACTIVE_HEALTHY`. Project ref omitted from documentation. The ProofPort-shared project and Aivanta projects were not modified. | Done; dedicated resource only |
| ACT-015 | Apply all existing Commerce migrations | Forward-only database DDL | Dedicated Victor `commerce-platform` project only | The 25 baseline repository migrations are applied successfully in source order. The live ledger contains 25 records; 16 Commerce tables have RLS enabled and 32 policies exist, with private media bucket and two PGMQ queues. PR #22 adds a 26th branch migration for invitations, not applied live. No Auth users, storage objects, workspaces or orders were seeded. | Done; no shared/production database touched |
| ACT-016 | Align repository migration versions with target ledger | Reversible feature-branch Git change | `feat/commerce-foundation` | Aligned all 25 baseline migration files to the exact versions generated in the dedicated database ledger; commit `f4a388bc749ce8885301a164ce24c411ab4ca465`. Old migration paths were removed and new filenames verified against branch tree. | Done; `main` untouched |
| ACT-017 | Verify target database schema, RLS, queues and cross-app isolation | Read-only verification | Dedicated Victor `commerce-platform` | All 16 live Commerce tables report RLS enabled; `pg_policies` lists 32 policies; `pgmq.list_queues()` returns main and DLQ queues; `storage.buckets` confirms private 4 MiB PNG/JPEG/WebP bucket; no `proofport_*`/`aivanta_*` tables; zero users/business rows/storage objects. Security and health advisors return no lints; 32 unused-index performance notices are expected on the empty database. | Done; no fixtures or destructive commands |
| ACT-018 | Add POS cash tender, change and audit capture | Reversible feature/migration/test change | POS app and dedicated Victor Commerce DB | Added tender/change columns and check constraint, transactional RPC, UI amount input/change preview, underpayment rollback and tender idempotency. Migration `20261213150507_commerce_pos_cash_tender` applied to dedicated target. | Done; register/receipt/void/refund remain open |
| ACT-019 | Remove false-paid WhatsApp COD path | Reversible UI/action/test change | WhatsApp capture | Removed COD from form/server allowlist; bank transfer remains pending and online payment requires provider verification; SQL regression asserts pending state. | Done; official WhatsApp automation remains missing |
| ACT-020 | Prevent gateway switching and unpaid order progression | Reversible application change | Checkout action/page and orders list | Server blocks provider switching while another attempt remains pending; checkout locks to existing provider; orders link to actual pending provider and block unpaid fulfilment progression. Application CI #298 passed. | Done; no real provider requests |
| ACT-021 | Remove SECURITY DEFINER exposure from public cash RPC | Forward-only DB migration/security test | Dedicated Victor Commerce project | Moved privileged logic to private schema; public wrapper is SECURITY INVOKER; anon denied; authenticated allowed; live RPC confirmed non-definer; security/health advisors zero-lint. | Done |
| ACT-022 | Bind runtime Commerce Supabase clients to the declared project | Reversible feature-branch code/test change | `src/lib/supabase/{server,admin,middleware,config}.ts` | Added one Commerce-only URL/ref validator used by browser-session middleware, server and admin clients; rejects non-HTTPS, mismatched project refs, partial or malformed remote config; local loopback remains allowed. Added focused config tests. Application CI `49111601785` (run `287`) passed on commit `5a3b04bb6e7c59a64f1657f38db1008d9df4bfa8`. | Done; no environment values or deployments changed |


## Actions not taken

| Action | Reason |
|---|---|
| Applying migrations or test fixtures to Victor's active Supabase project | It is shared with ProofPort; no approval to modify shared data |
| Restoring the inactive Commerce-named project in another organization | Outside requested Victor organization; restoration is an external side effect and requires user authorization |
| Creating any additional or paid Supabase project/resource beyond the explicitly authorized dedicated Free Commerce project | No approval for further projects, paid plans or subscriptions |
| Configuring, rotating or printing credentials | Missing values must be set by the owner in the target environment; secrets must never be sent in chat |
| Paystack/Flutterwave sandbox or live transactions | No confirmed sandbox credentials/account endpoints; no payment action authorization |
| Refunds or financial adjustments | No provider/financial-operation authorization |
| WhatsApp/notification outbound messages | External customer communication and provider configuration not approved |
| Vercel preview/production deployment or deployment-setting modification | Explicit per-release authorization is required |
| Merge to `main` | PR #1 remains draft; user has not authorized production-branch integration |
| Local working-tree inspection | Current connected tools expose GitHub remote contents, not a local workstation `git status`/uncommitted-change snapshot |

## Risk register

| ID | Severity | Risk | Evidence / impact | Mitigation / owner | Status |
|---|---|---|---|---|---|
| RSK-001 | CRITICAL | Accidental use of the ProofPort-shared Victor database remains an application-configuration risk | The old shared project still contains ProofPort data/Auth; the new dedicated Commerce project is isolated and has no ProofPort/Aivanta tables or business data | Keep the Commerce environment bound only to the new project ref; reject generic Supabase env variables and add host/ref preflight tests before customer use | MITIGATED at database-resource level; verify application config before release |
| RSK-002 | HIGH | Commerce production Supabase environment is incomplete | Project ref, URL and publishable key are empty; server key/provider keys not present in inspected name inventory | User configures dedicated Commerce-only variables in correct Vercel environment | OPEN — release blocker |
| RSK-003 | HIGH | No genuine Paystack/Flutterwave sandbox E2E | Provider init/verification/signature code exists but external transactions are untested | User configures provider test keys and webhook endpoints; engineering runs sandbox matrix | OPEN — release blocker |
| RSK-004 | HIGH | Worker and scheduler are not deployed | Durable queue now exists in the dedicated project but can accumulate without active processing | Configure Commerce-only server/service credentials and provider sandbox secrets; deploy worker/scheduler only to the isolated project; verify heartbeat, backlog, DLQ and replay | OPEN — release blocker |
| RSK-005 | HIGH | Staff previously had excess POS/order/payment RPC permissions | Fixed by PR #14; six direct-RPC negative tests passed | Keep owner/admin/manager restriction until cashier/fulfilment permissions are modeled | MITIGATED; recheck after role design |
| RSK-006 | HIGH | Full fulfilment/support address privacy matrix is incomplete | Existing address RLS restricts staff; driver assignment/support access not implemented | Define driver assignment and support exception policy; run full IDOR/role matrix | OPEN — release blocker |
| RSK-007 | HIGH | Refund/partial refund lifecycle absent | No verified provider refund, over-refund, retry and reconciliation E2E | Implement after refund and cancellation policies are approved | OPEN — release blocker |
| RSK-008 | HIGH | POS register/session/receipt/void/refund controls remain absent | Cash tender/change are now persisted and audited atomically; dedicated cashier/register model, receipt issuance and void/refund remain absent | Define cashier/register rules and implement immutable receipt/tender/void/refund records | OPEN |
| RSK-009 | HIGH | Official WhatsApp Business Platform is not configured | Existing flow is staff-assisted/manual prefilled chat | Configure approved Meta Cloud API/BSP, phone mapping, consent and signed webhook | OPEN |
| RSK-010 | MEDIUM | Notification provider and delivery lifecycle absent | No verified email/SMS/WhatsApp delivery channel or delivery-status ledger | Select approved provider and implement durable event-driven sends | OPEN |
| RSK-011 | HIGH | Backup/restore proof missing | No isolated restore test or measured RPO/RTO | Configure backups and prove restore into isolated database | OPEN — release blocker |
| RSK-012 | MEDIUM | Accessibility/performance measurement incomplete | Playwright does not replace device, keyboard, screen-reader or measured performance audits | Execute mobile/tablet/desktop, accessibility and realistic-data performance matrix | OPEN |
| RSK-013 | MEDIUM | Vercel deployment-source policy limited by Hobby plan | Repo Git deploy disabled; manual dashboard/CLI bypass may remain possible | Preserve protected production workflow; evaluate plan upgrade only with approval | OPEN |
| RSK-014 | MEDIUM | Local working-tree state unverified | Remote GitHub access cannot establish local uncommitted files | Local maintainer runs `git status --short --branch` before any workstation operation | OPEN |
| RSK-015 | MEDIUM | Product image malware scanning and re-encoding are not implemented | Signature/MIME/dimension checks and metadata stripping reduce risk, but do not detect malicious/polyglot or decoder-targeted content or re-encode untrusted files | Add an isolated image-decoding/re-encoding pipeline and malware scanning before large-scale uploads; preserve strict byte and pixel limits | OPEN — scale hardening |

## Approval boundary

Production deployment, shared/production database changes, credential rotation, paid resources, DNS/domain changes, live payment/refund operations and real customer/merchant communications remain approval-gated. The current production decision is **NO-GO**.
