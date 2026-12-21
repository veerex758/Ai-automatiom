# Store Builder — full-maturity acceptance register

**Evidence date:** 21 December 2026  
**Purpose:** A manual, evidence-backed acceptance register. It is not a live CI report. A capability is not accepted merely because source code exists or a phase document says it is implemented.

## 1. Twelve final acceptance gates

| # | Gate | Measurable acceptance evidence | Status |
|---:|---|---|---|
| 1 | Merchant creates and publishes a complete branded storefront | Clean merchant journey: create store, select theme, configure logo/brand, add a visible page, connect existing products, save and publish. Public routes, product catalogue and checkout work. No browser console errors on desktop and mobile. | **In progress** — the E2E journey exists; a draft-state race has been found and is being fixed. |
| 2 | Editor and public storefront render the same sections | All themes, sections, blocks and page templates use the canonical renderer. Screenshot comparisons at 390×844, 768×1024 and 1440×900 stay within 1% pixel difference after masking dynamic catalogue values. | **In progress** — shared renderer and preview/public style assertions exist; full screenshot-diff coverage is still required. |
| 3 | Theme changes cannot corrupt products or existing content | Database before/after comparisons show unchanged product, variant, SKU, price, inventory, collection and order identifiers/values after theme switch, draft restore, publish and rollback. Theme operations must not write catalogue or stock records. | **In progress** — theme helper tests exist; comprehensive database-backed before/after coverage remains open. |
| 4 | Drafts remain private and publishing is authorized | Anonymous requests never return draft content or draft media. Only authorized roles can save/publish/rollback. Customers continue seeing the old live version until an authorized publish succeeds. Unauthorized roles create no publication event. | **In progress** — server/database role checks and SQL tests exist; browser proof of the live/draft boundary remains required. |
| 5 | Custom domains pass real DNS, ownership and HTTPS verification | A real test domain passes registrar A/CNAME and TXT challenge verification, provider verification and trusted hostname-valid HTTPS. Certificate expiry is at least 30 days away; health monitoring observes it; remove/reconnect is tested. | **Open** — integration code and tests exist, but no registrar-controlled domain/certificate has been accepted. |
| 6 | SEO metadata and sitemap work on published pages | Verify title, description, canonical, Open Graph, robots, sitemap inclusion/exclusion, product JSON-LD and internal 308/307 redirects on published pages. Draft changes do not affect public SEO output; external redirect targets are rejected. | **In progress** — implementation and unit tests exist; published-page browser assertions have not yet passed on a green run. |
| 7 | Autosave, revision comparison and rollback work | Draft saves within 2 seconds of idle and survives reload. Named revisions preserve exact themes; comparisons report real changes; restore creates a draft only; publication stores a change summary; rollback restores an older live version and preserves a newer private draft. | **In progress** — implementation and SQL tests exist; browser acceptance is being repaired after an autosave/route-refresh race. |
| 8 | Concurrent editors cannot silently overwrite newer changes | Two independent sessions open the same revision. After session A saves, session B receives an explicit conflict and cannot overwrite A. After reload B can continue. Concurrent edits to different stores preserve both stores. | **In progress** — stale-token SQL coverage exists; a two-session browser test is still required. |
| 9 | Uploads are validated, protected and safely delivered | Reject unsupported formats, forged MIME/signatures, oversized files and invalid dimensions. Current limits: JPEG/PNG/WebP, maximum 4 MB and 4096×4096. Strip metadata. Draft-only assets deny anonymous access; only assets referenced by the published theme are public; replacement changes cache keys. | **In progress** — private upload/storage and anonymous draft-media denial coverage exist; full published delivery/cache-invalidation evidence remains. |
| 10 | Storefront passes desktop, mobile, accessibility and performance tests | Test widths 320, 390, 768, 1024 and 1440 with no horizontal overflow. axe WCAG 2.2 AA: zero critical/serious violations; keyboard-only journey passes. Lighthouse mobile: Performance ≥90, Accessibility ≥95, SEO ≥95, Best Practices ≥95. Field p75 targets: LCP ≤2.5s, INP ≤200ms, CLS ≤0.1 when the sample is meaningful. | **Open** — responsive browser coverage and media optimisation exist; full browser, accessibility and performance sign-off is not recorded. |
| 11 | Tenant-isolation and authorization tests pass | Every exposed workspace-scoped table has RLS. Automated tests prove zero cross-workspace reads/writes, forbidden role actions, no staff access to private audit/publication history, no draft leakage and no media escalation. Application CI and Database CI pass on the final commit. | **Database tests passed on the preceding PR #41 head** — clean migration replay, security advisors, schema/function lint and SQL isolation/versioning suites passed. Re-run on the final head is required. |
| 12 | Backups and restoration are demonstrated | Record the actual backup capability/retention of the selected Supabase plan. Restore into an isolated target; verify schema/migrations, workspace/store/product/order counts, foreign keys, RLS and representative storefront behaviour. Target RPO ≤24 hours and RTO ≤4 hours, subject to a verified backup mechanism. Never practise on shared Production. | **Not started** — no completed restore drill is recorded. |

## 2. Eight engineering layers

| Layer | Required evidence |
|---|---|
| Frontend | Accessible desktop/mobile editor; keyboard/touch operation; stable responsive layouts; exact preview/public renderer parity; clear saving, conflict, publish and error states. |
| Backend | Authenticated APIs/actions; server-side validation and role checks; idempotent publish/rollback; explicit conflict/failure responses. |
| Database | Durable private draft, named revision and published theme; immutable publication/audit history; guarded functions and concurrency locks; clean migration replay and SQL rollback tests. |
| Security | Workspace isolation; owner/admin/staff role matrix; RLS on every exposed table; private audit/media; no draft leakage; least-privilege provider credentials. |
| Integrations | Real DNS/ownership/HTTPS evidence; verified storage/CDN delivery; approved AI integrations only when configured and permissioned. Provider code or variable presence is not proof of operation. |
| Automation | Reliable SSL health checks; publishing/media tasks with bounded retries, idempotency and recoverable status where asynchronous. Add queues only for real asynchronous work. |
| Testing | Unit, component, API/integration, SQL/RLS, two-session concurrency, browser, visual, accessibility, performance and failure/recovery tests on the final commit. |
| Operations | Useful telemetry and actionable alerts; runbooks; backup retention evidence; successful isolated restore drill; deployment/rollback and incident procedures. |

## 3. Existing work and preserved PR chain

| Change | GitHub state | Scope |
|---|---|---|
| PR #34 | Merged into `feat/commerce-parity-hardening` | Phase 1 shared renderer/editor foundation. |
| PR #35 | Merged into `feat/commerce-parity-hardening` | Phase 2 themes, sections and composition. |
| PR #36 | Closed unmerged; superseded by #37 | Earlier Phase 3 attempt; retain history, but do not use as release evidence. |
| PR #37 | Merged into `feat/commerce-parity-hardening` | Phase 3 SEO, publishing and revision implementation. |
| PR #38 | Merged into `feat/commerce-parity-hardening` | Phase 4 media optimisation, caching and observability. |
| PR #39 | Merged into `feat/commerce-parity-hardening` | Media/browser stability follow-up. |
| PR #33 | **Open draft** | Parity/analytics integration branch; remains under review. |
| PR #40 | **Open**, based on PR #33's parity branch | Custom-domain DNS, SSL and publishing lifecycle. |
| PR #41 | **Open**, based on PR #40's domain branch | Security, tenant isolation, audit, autosave, named revisions and rollback. |

This is a dependency chain, not permission to merge or release. Do not abandon, overwrite or silently replace an existing draft PR. PR #36's supersession is explicit in Git history; PR #37 contains the follow-on work.

## 4. Current verification snapshot

- The Store Builder phase documents describe substantial Phase 1–4 source implementation. They are engineering records, not proof that every final acceptance gate is complete.
- On PR #41 head `58fddf1`, Database CI passed clean migration replay, security advisors, schema/function lint, SQL isolation/versioning tests and worker recovery. Application CI passed dependency audit, Deno validation, lint, TypeScript, unit tests, production build and clean migration replay, but Playwright reported **32 passed and one Store Builder lifecycle scenario failed**.
- The browser failure showed that draft autosave could revalidate the editor route while the merchant was still changing the page, allowing earlier server props to replace newer local edits. PR #41 now removes route revalidation from draft-only autosave.
- Corrected PR #41 commit: `019ddf688fafacb7e5bd62f92d06b383e7887fac`. Application CI and Database CI are running on this head at evidence capture. The browser gate is not marked passed until that run finishes successfully.
- A Vercel Preview for the parity branch was reported ready by the Vercel GitHub bot on 18 December 2026. Preview readiness is not Production acceptance, real DNS/SSL proof or permission to change the shared database.

## 5. Release rules

1. No merge to `main` solely because a phase document says “implemented”.
2. No shared Preview/Production migration until clean replay, SQL tests, review and explicit release authorization.
3. No Production deployment until the final candidate has green Application CI, Database CI, browser, security, accessibility and performance evidence, plus an approved rollback plan.
4. No custom-domain acceptance without a real registrar-controlled test domain and trusted HTTPS certificate evidence.
5. No production sign-off without the backup restoration drill and operations runbook.

**Current maturity decision:** Store Builder has a substantial foundation, but it is **not yet accepted as a mature production system**. The twelve gates remain manual and evidence-backed; only the specific completed evidence above may be counted.
