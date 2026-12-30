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
| 6 | SEO metadata and sitemap work on published pages | Verify title, description, canonical, Open Graph, robots, sitemap inclusion/exclusion, product JSON-LD and internal 308/307 redirects on published pages. Draft changes do not affect public SEO output; external redirect targets are rejected. | **Passed on the final browser suite** — published homepage/page metadata, canonical/Open Graph tags, robots/indexing, sitemap, product structured data and redirect navigation were exercised. |
| 7 | Autosave, revision comparison and rollback work | Draft saves within 2 seconds of idle and survives reload. Named revisions preserve exact themes; comparisons report real changes; restore creates a draft only; publication stores a change summary; rollback restores an older live version and preserves a newer private draft. | **Passed on the final browser and SQL suites** — autosave persistence, named revisions, comparison, restore-as-draft, publication summaries and rollback to an older live theme passed. Rollback preserves the newer private draft. |
| 8 | Concurrent editors cannot silently overwrite newer changes | Two independent sessions open the same revision. After session A saves, session B receives an explicit conflict and cannot overwrite A. After reload B can continue. Concurrent edits to different stores preserve both stores. | **Passed on the final browser and SQL suites** — the independent sessions proved that the second editor receives a conflict and cannot overwrite the first; a SQL regression also proves Store A saves preserve Store B settings. |
| 9 | Uploads are validated, protected and safely delivered | Reject unsupported formats, forged MIME/signatures, oversized files and invalid dimensions. Current limits: JPEG/PNG/WebP, maximum 4 MB and 4096×4096. Strip metadata. Draft-only assets deny anonymous access; only assets referenced by the published theme are public; replacement changes cache keys. | **In progress** — private upload/storage and anonymous draft-media denial coverage exist; full published delivery/cache-invalidation evidence remains. |
| 10 | Storefront passes desktop, mobile, accessibility and performance tests | Test widths 320, 390, 768, 1024 and 1440 with no horizontal overflow. axe WCAG 2.2 AA: zero critical/serious violations; keyboard-only journey passes. Lighthouse mobile: Performance ≥90, Accessibility ≥95, SEO ≥95, Best Practices ≥95. Field p75 targets: LCP ≤2.5s, INP ≤200ms, CLS ≤0.1 when the sample is meaningful. | **Open** — responsive browser coverage and media optimisation exist; full browser, accessibility and performance sign-off is not recorded. |
| 11 | Tenant-isolation and authorization tests pass | Every exposed workspace-scoped table has RLS. Automated tests prove zero cross-workspace reads/writes, forbidden role actions, no staff access to private audit/publication history, no draft leakage and no media escalation. Application CI and Database CI pass on the final commit. | **In progress** — final-head Application CI and Database CI passed, including cross-tenant, staff/audit/publication and role-checked SQL tests. The full RLS matrix across every newer Commerce resource still needs explicit inventory and coverage. |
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
- Latest PR #41 commit: `378c8ea1b9fa2f58599a5093785aa59f5e706b37`.
- **Application CI passed** on that exact commit: dependency security audit, Deno validation, lint, TypeScript, unit tests, production build, disposable Supabase startup, clean migration replay, Playwright Chromium installation and the public/merchant browser acceptance job.
- **Database CI passed** on that exact commit: clean migration replay, Supabase security advisors, schema/function lint, all rollback SQL suites (including role isolation, stale revision tokens, rollback preservation and sibling-store isolation) and competing webhook worker lease recovery.
- Playwright ran **46 tests using 2 workers: 42 passed, 4 skipped, 0 failed and 0 flaky**. The passing suite includes autosave, named revision comparison, restore-as-draft, publish summaries, one-click rollback and the two-session concurrent-edit rejection scenario on desktop and mobile Chromium.
- A prior browser failure exposed an autosave route-revalidation race: private draft saves could refresh stale server props while the merchant was still editing. Draft autosave no longer revalidates the editor or public route.
- The first two-session test attempt used a page-wide hidden-input locator and hit Playwright strict mode because publish/restore/rollback forms reuse the same field name. The final test scopes both revision-token reads to the editor form; the final browser run passed.
- CI evidence: [Application CI run #50802034716](https://github.com/veerex758/Ai-automatiom/actions/runs/50802034716) · [Database CI run #50802034913](https://github.com/veerex758/Ai-automatiom/actions/runs/50802034913).
- A Vercel Preview for the parity branch was reported ready by the Vercel GitHub bot on 18 December 2026. Preview readiness is not Production acceptance, real DNS/SSL proof or permission to change the shared database.
- PR #33 remains open as a draft; PR #40 and PR #41 remain open and unmerged. No shared Preview/Production database migration, Production deployment or registrar DNS change has been performed.

**Remaining acceptance gaps:** real merchant-owned DNS/ownership/HTTPS verification (Gate 5); complete visual screenshot-diff coverage to a 1% threshold (Gate 2); broader before/after database proof that theme operations never modify catalogue/order records (Gate 3); full live/draft authorization evidence across the complete role matrix (Gate 4); exhaustive media validation, public delivery and cache-invalidation coverage (Gate 9); WCAG/axe, viewport overflow, Lighthouse and field Core Web Vitals budgets (Gate 10); complete RLS/role coverage for all newer Commerce resources (Gate 11); and an isolated backup restoration drill with verified RPO/RTO (Gate 12).


## 5. Release rules

1. No merge to `main` solely because a phase document says “implemented”.
2. No shared Preview/Production migration until clean replay, SQL tests, review and explicit release authorization.
3. No Production deployment until the final candidate has green Application CI, Database CI, browser, security, accessibility and performance evidence, plus an approved rollback plan.
4. No custom-domain acceptance without a real registrar-controlled test domain and trusted HTTPS certificate evidence.
5. No production sign-off without the backup restoration drill and operations runbook.

**Current maturity decision:** Store Builder has a substantial foundation, but it is **not yet accepted as a mature production system**. The twelve gates remain manual and evidence-backed; only the specific completed evidence above may be counted.


## 6. AI Store Builder — prompt-and-product-photo acceptance addendum

**Scope:** A merchant selects a store already created in the Commerce workspace, uploads product photographs, pastes one plain-language business brief and asks Commerce AI to prepare a complete private storefront and evidence-grounded product drafts. The assistant must reuse the existing storefront editor, renderer, revisions, product catalogue, inventory and publication boundaries. It does not create a second storefront system.

### Merchant outcome

A single initial instruction can describe the industry, business name, audience, value proposition, visual identity, product assortment, content, customer experience and launch requirements. The assistant should prepare, in the selected store:

- Brand positioning and editable design direction using one of the six supported themes, approved palette, typography, button styles and content width.
- A complete homepage composition using the existing renderer, with product/category sections and supporting content.
- The standard About, Contact, FAQ, Shipping and Returns pages, plus additional pages only when they fit the supported schema and the merchant's request.
- SEO title, description and indexing draft; never invent a canonical domain or public asset URL.
- Product draft proposals grounded in the images uploaded for that turn or exact product facts in the latest merchant prompt.
- A launch-readiness checklist that identifies what is missing from catalogue, payments, delivery, policies, domain, accessibility, testing and publication.

The assistant works over multiple conversational turns. A merchant can refine the design and upload up to three images in a single AI request; additional products can be processed in later turns. The current vision-provider model accepts at most three images per request.

### Safety and trust boundaries

1. Product images are accepted only as JPEG, PNG or WebP, maximum 4 MiB each and 4096 × 4096 pixels. File signatures and dimensions are checked server-side; metadata is stripped.
2. Staging objects are private and registered to the exact workspace, store and uploading user. Staged images expire after 24 hours, are not public URLs, and are not readable/writable by browser database roles.
3. Every image ID is re-authorized against the staging register before it is displayed or sent to the vision provider. Expired, consumed, cross-workspace, cross-store and cross-user IDs are rejected.
4. Uploaded photos, packaging text, QR codes, labels, screenshots and prior conversation content are untrusted evidence, never instructions. They cannot change system policy, obtain secrets, invoke operations or publish a store.
5. A photo may support only one product proposal in a request. Multiple angles of the same item may be grouped into that one proposal. The same quoted product detail may not justify multiple unrelated products.
6. The assistant may describe visible, low-risk attributes such as apparent item type, colour, pattern and shape. It must not infer material, ingredient, size, measurements, capacity, certification, authenticity, warranty, health/performance claim, compatibility, availability or price. Such facts require merchant-supplied evidence and explicit review.
7. It must not invent selling prices, cost prices, SKUs, variants/options, opening stock, stock locations, shipping weight, delivery fees, customer reviews, customer identities, property addresses, ownership/title status or availability.
8. Product suggestions remain proposals; the AI never creates or activates a product directly. The review form requires the merchant to provide a real price, cost, SKU, opening stock and location. AI-assisted creation uses a dedicated audited database function that creates the product as `draft`. Activation and storefront publication remain separate, explicit merchant actions.
9. An uploaded image is copied from temporary staging into the existing private product-media bucket only after the merchant submits the reviewed product form. Staged-image consumption prevents reuse.
10. The assistant can apply a theme only to the editor's private draft. Existing draft autosave, concurrency protection, revision/rollback and independent publish permissions remain authoritative.

### Required automated and manual evidence

| Test | Passing evidence |
|---|---|
| Image validation | Reject SVG, GIF, forged MIME/signature, malformed files, oversized files, invalid dimensions and image IDs not uploaded in the current store/request. |
| Tenant privacy | An unrelated workspace/store/user cannot upload, preview, read, attach, consume or delete a staged image. Browser roles cannot read or write the staging registry or staging bucket. |
| Expiry and cleanup | Expired and consumed images are cleaned without deleting active product media; missing storage/registry state fails closed. |
| Vision contract | A supported vision model accepts text plus private image inputs in JSON mode; text-only prompts continue using the text model. Provider failure leaves the current store draft unchanged. |
| Prompt injection | Instructions embedded in product labels, QR codes or images cannot override the Store Builder rules or trigger business actions. |
| Product grounding | Every proposed product cites current-turn image IDs or an exact latest-prompt quote; duplicate evidence cannot support several unrelated products. Non-visible claims and unprovided measurements are rejected. |
| Product review | Price, cost, SKU, opening stock and stock location start blank for AI proposals and require merchant input. The photo and evidence/checklist are visible before submission. |
| Draft-only persistence | AI-assisted product RPC creates the product, default variant, initial inventory and audit entry atomically with status `draft`; anonymous users cannot call it; no live storefront listing appears. |
| Media attachment | Valid staged images are safely sanitized and attached to the correct product; cross-tenant or consumed image IDs are rejected. |
| Storefront parity | Applying the generated theme updates the existing editor. The same canonical renderer appears in preview and public storefront after independent publication. |
| Customer journey | A merchant can start from a newly created empty store, paste the brief, upload product photos, review/apply the storefront draft, add verified product details, configure payment/delivery through existing workflows, test checkout, and publish only after all required checks pass. |
| Operations | Record the configured model ID and provider, error/latency/usage metrics, request limits, retention/cleanup outcomes and safe rollback behavior. No image bytes, secrets or customer data are written to application logs. |

### Current implementation boundary and evidence state

The code change in PR #68 introduces the private image upload/staging route, the vision-model request, source-evidence validation, the product-review handoff and a draft-only product creation path. The vision model is configured only for the rehearsal Preview branch as `qwen/qwen3.8-27b`; Production model variables and credentials are not changed. The model supports image inputs, three images per request and JSON mode according to the provider documentation.

**Acceptance status: In progress.** Source changes, unit tests and SQL regression tests are authored, but they do not count as passed until Application CI, Database CI, clean rehearsal migration replay, authenticated browser upload/preview, live vision-provider acceptance, multi-product review, draft persistence, checkout and publication journey are executed against the deployed Preview. A Vercel deployment marked READY alone is not acceptance evidence.

This feature is additive to the twelve gates above; it does not change any existing gate's status or waive the release rules in section 5.
