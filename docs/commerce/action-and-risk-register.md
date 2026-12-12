# Commerce Platform — action and risk register

**Evidence snapshot:** 12 December 2026  
**Scope:** Only `veerex758/Ai-automatiom` and its Commerce feature branch. Aivanta and ProofPort are separate systems.

## Action log

| ID | Action | Classification | Target | Evidence / result | Safety disposition |
|---|---|---|---|---|---|
| ACT-001 | Identify exact repository and product | Read-only | GitHub repository metadata, feature branch and PR #1 | Canonical repo `veerex758/Ai-automatiom`; Commerce product source on `feat/commerce-foundation` | Done |
| ACT-002 | Identify connected Supabase organizations/projects | Read-only | Connected Supabase account listings | Victor has one active project shared with ProofPort; another Commerce-named project is inactive and outside Victor | Done; no database writes |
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

## Actions not taken

| Action | Reason |
|---|---|
| Applying migrations or test fixtures to Victor's active Supabase project | It is shared with ProofPort; no approval to modify shared data |
| Restoring the inactive Commerce-named project in another organization | Outside requested Victor organization; restoration is an external side effect and requires user authorization |
| Creating a new Supabase project or paid resource | Project limit reached; no approval to create or pay for resources |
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
| RSK-001 | CRITICAL | Commerce and ProofPort share the active Victor Supabase database/Auth | Cross-app migration, RLS, identity and customer-data leakage risk | User/organization owner must provision or explicitly authorize a separate active Commerce project; no shared writes | OPEN — release blocker |
| RSK-002 | HIGH | Commerce production Supabase environment is incomplete | Project ref, URL and publishable key are empty; server key/provider keys not present in inspected name inventory | User configures dedicated Commerce-only variables in correct Vercel environment | OPEN — release blocker |
| RSK-003 | HIGH | No genuine Paystack/Flutterwave sandbox E2E | Provider init/verification/signature code exists but external transactions are untested | User configures provider test keys and webhook endpoints; engineering runs sandbox matrix | OPEN — release blocker |
| RSK-004 | HIGH | Worker and scheduler are not deployed | Webhook queue may accumulate; no live worker heartbeat, backlog metrics or replay operations | Dedicated Supabase project first; then deploy worker/scheduler with approval and alerting | OPEN — release blocker |
| RSK-005 | HIGH | Staff previously had excess POS/order/payment RPC permissions | Fixed by PR #14; six direct-RPC negative tests passed | Keep owner/admin/manager restriction until cashier/fulfilment permissions are modeled | MITIGATED; recheck after role design |
| RSK-006 | HIGH | Full fulfilment/support address privacy matrix is incomplete | Existing address RLS restricts staff; driver assignment/support access not implemented | Define driver assignment and support exception policy; run full IDOR/role matrix | OPEN — release blocker |
| RSK-007 | HIGH | Refund/partial refund lifecycle absent | No verified provider refund, over-refund, retry and reconciliation E2E | Implement after refund and cancellation policies are approved | OPEN — release blocker |
| RSK-008 | HIGH | POS cash tender/register/receipt controls absent | Current POS does not prove cash tender amount/change, cashier session or receipt | Define cash/register rules and implement immutable tender records | OPEN |
| RSK-009 | HIGH | Official WhatsApp Business Platform is not configured | Existing flow is staff-assisted/manual prefilled chat | Configure approved Meta Cloud API/BSP, phone mapping, consent and signed webhook | OPEN |
| RSK-010 | MEDIUM | Notification provider and delivery lifecycle absent | No verified email/SMS/WhatsApp delivery channel or delivery-status ledger | Select approved provider and implement durable event-driven sends | OPEN |
| RSK-011 | HIGH | Backup/restore proof missing | No isolated restore test or measured RPO/RTO | Configure backups and prove restore into isolated database | OPEN — release blocker |
| RSK-012 | MEDIUM | Accessibility/performance measurement incomplete | Playwright does not replace device, keyboard, screen-reader or measured performance audits | Execute mobile/tablet/desktop, accessibility and realistic-data performance matrix | OPEN |
| RSK-013 | MEDIUM | Vercel deployment-source policy limited by Hobby plan | Repo Git deploy disabled; manual dashboard/CLI bypass may remain possible | Preserve protected production workflow; evaluate plan upgrade only with approval | OPEN |
| RSK-014 | MEDIUM | Local working-tree state unverified | Remote GitHub access cannot establish local uncommitted files | Local maintainer runs `git status --short --branch` before any workstation operation | OPEN |
| RSK-015 | MEDIUM | Product image malware scanning and re-encoding are not implemented | Signature/MIME/dimension checks and metadata stripping reduce risk, but do not detect malicious/polyglot or decoder-targeted content or re-encode untrusted files | Add an isolated image-decoding/re-encoding pipeline and malware scanning before large-scale uploads; preserve strict byte and pixel limits | OPEN — scale hardening |

## Approval boundary

Production deployment, shared/production database changes, credential rotation, paid resources, DNS/domain changes, live payment/refund operations and real customer/merchant communications remain approval-gated. The current production decision is **NO-GO**.
