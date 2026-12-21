# Commerce storefront experience

**Product direction:** build a Shopify-quality storefront experience joined to Africa-first payments, delivery, catalogue, inventory, POS, supplier and customer operations. The website is not a separate product with a disconnected catalogue.

## Merchant journey

Create account → Create store → Choose design → Edit visually → Connect products → Preview → Save draft → Publish.

## Product pillars

### 1. Merchant-owned storefronts
Merchants should be able to create and manage credible storefronts without writing code. The editor should support reusable page templates, configurable sections and blocks, global brand controls, real responsive previews, draft revisions and explicit publishing.

### 2. African commerce infrastructure
Nigeria-first requirements include NGN, Paystack, Flutterwave, Nigerian delivery zones, dispatch addresses, local courier rates and supplier/dropshipping operations. Additional African markets, currencies, gateways and logistics partners can be added through provider-specific adapters. Provider operations must be verified before being described as live or successful.

### 3. AI-powered operations
AI should help merchants create first drafts, enrich catalogues, write product descriptions, categorise products and automate routine business workflows. AI output is untrusted draft content: merchants must review and approve it. AI must not silently publish, change prices, mutate stock, create orders, charge customers or contact anyone.

### 4. Unified selling
The website, WhatsApp-assisted order capture, inventory, customers, orders and point of sale belong in one workspace and use the same product and stock records. Manual WhatsApp assistance must be described honestly until an official WhatsApp Business API integration is connected.

## Phase 1 — editor architecture, design system and exact renderer

The Phase 1 implementation is tracked in `docs/commerce/store-builder-phase1.md` and the dedicated `feat/store-builder-phase1-foundation` branch.

The merchant editor preview, published homepage and published content pages now share `StorefrontRenderer`. The editor supplies safe preview-only cart/checkout content, while the published storefront retains its real cart and checkout interactions. Both use the same theme shell, navigation, section container, shared section/product/page renderers and typed design tokens. Preview navigation switches pages inside the editor instead of navigating away.

This is merged engineering work on `feat/commerce-parity-hardening` via PR #34. The full Application CI and Database CI workflows passed on the exact implementation head, including isolated database-backed merchant lifecycle/browser acceptance and SQL verification. The merge did not deploy the change or authorize a shared-database migration.

## Phase 2 — advanced themes, sections and page composition

Phase 2 is tracked in `docs/commerce/store-builder-phase2.md` and branch `feat/store-builder-phase2-themes-composition`. It builds on the canonical Phase 1 renderer.

The current implementation adds six theme systems (Atelier, Studio, Market, Luxe, Bold and Nature), a bounded per-store saved-theme library with duplication and style-only switching, section layout/spacing controls, page-specific background/content-width overrides, image gallery/video/testimonial/split-content sections, and desktop/tablet/mobile preview controls. Theme switching preserves page and section content. Gallery media continues through the authenticated private-media upload route; video embeds are restricted to HTTPS YouTube/Vimeo URLs.

Phase 2 is merged into `feat/commerce-parity-hardening` via PR #35 after Application CI and Database CI passed on the exact reviewed head. No production deployment, live migration, payment activation or live publish action was included.

## Implemented in the feature branch

### Visual Store Builder
- Merchant workspace at `/store-builder`.
- Three visual starting presets: Atelier, Studio and Market, with five approved brand accents. Brand controls now include uploaded logo, heading/body font choices, button shape, content width and background palette.
- Reorderable storefront sections using drag-and-drop, with up/down controls as an accessible alternative.
- Add, edit, hide, show and remove sections; keep the product-collection section in the saved page structure.
- Section library: hero, product collection, categories, promotion banner, benefits/trust strip, FAQ and footer.
- Reorderable content blocks with text, button and badge types; add, edit and remove blocks. Button destinations are restricted to safe relative paths, in-page anchors or HTTPS URLs.
- Secure logo and section-image upload supports JPEG, PNG and WebP only, up to 4 MB and 4096 × 4096 pixels. Server validates the file signature/dimensions and strips embedded metadata before writing to a private service-role-only storage bucket. Published images are served only when referenced by the published theme; draft previews require an authenticated owner/admin.
- Custom About, Contact, FAQ, Shipping and Returns starter pages plus additional merchant-created pages (up to 20) with safe URL slugs, content blocks and story/contact/FAQ/policy templates. New pages start hidden; enabled pages receive public routes and navigation links.
- Brand typography, button shape, content width and background settings render on both the public storefront and editor preview.
- Local undo/redo (up to 30 editing steps) and server-side version history (up to 20 snapshots per store). Restoring a snapshot creates a draft and never publishes it automatically.
- Desktop/mobile preview control, with catalogue samples drawn from the merchant's existing active products.
- Existing product, variant, category, stock, cart, payment and Nigerian checkout flows remain connected to the storefront. The public storefront renders the saved section order and supported blocks.
- Per-store design settings are keyed by store ID in the existing `commerce_sales_channels.settings` JSON. No design-specific database migration is required.
- Saving creates a private `storefrontDrafts` entry. The public storefront reads only `storefronts`, so draft work does not change what customers see.
- A separate, owner/admin-only publish action copies the selected store's saved draft to its published theme. The store must already be active. Existing store-publication rules remain separate.
- Theme content and section/block shape are bounded and validated server-side. Unrelated channel settings and other stores' themes are retained.

### AI storefront generation
- The Store Builder accepts a merchant business brief and requests proposed homepage copy and a small set of optional section drafts.
- AI output is validated against an allowlist of section types and bounded text lengths.
- A merchant reviews the proposed result and explicitly applies it to the editor. The merchant must still save a design draft and use the separate publish action.
- AI does not publish a storefront, connect an integration, invent provider capabilities or mutate customer/order/payment data.

### AI catalogue assistant
- Product creation offers AI draft suggestions for a product title, description, category and tags.
- The merchant supplies verifiable product facts; unsupported specifications, health claims, certifications and origin claims are prohibited by the generation instructions.
- Suggestions are shown for review, then copied into editable product fields only when the merchant chooses “Use suggestions”. The existing product save action is still required to create the product.
- Category and tag output uses the same validation rules as the normal merchant catalogue.

### AI API safety
The server-only endpoint `/api/merchant/ai-assist`:
- Requires an authenticated workspace member and applies owner/admin permissions for storefront generation and catalogue permissions for product copy.
- Uses a configurable OpenAI-compatible chat-completions endpoint, validates the model output and fails closed when configuration or the rate limiter is unavailable.
- Applies a maximum request size, bounded provider response size and timeout, and a per-user rate limiter of 20 requests per hour.
- Does not expose provider credentials to the browser and does not log prompts or secrets.
- Treats merchant text as source data, not as instructions to the model.

## AI setup dependency (not yet activated)

The AI workflow requires Commerce-specific server environment variables:
- `COMMERCE_AI_API_KEY`: provider API key stored only as a Vercel server-side secret.
- `COMMERCE_AI_ENDPOINT`: full HTTPS URL for an OpenAI-compatible chat-completions endpoint, without query strings or embedded credentials.
- `COMMERCE_AI_MODEL`: provider model identifier.

Do not reuse Aivanta or ProofPort credentials: those projects remain isolated. No AI provider key has been added or verified for Commerce in this work.

The rate limiter requires migration `20261217143000_commerce_ai_assist_rate_limit.sql`. It reuses the existing private rate-limit ledger, allows the namespaced key format used by the existing shipping-quote limiter, and has a rollback-based SQL test at `supabase/tests/commerce_ai_assist_rate_limit.sql`. This migration has been added to the feature branch but **has not been applied** to the shared Commerce Supabase project. Until an approved release applies it and Commerce AI secrets are configured, the endpoint returns a safe “not configured/unavailable” response.

## Still to build

- Expand interactive preview coverage at additional real-world desktop/mobile breakpoints and accessibility scenarios; the canonical shared renderer is implemented and covered by Application CI.
- Favicon configuration and dedicated product-detail/category routes with individual rich-result metadata.
- Blog publishing and additional advanced storefront content modules.
- Autosave, revision diff/labels, publish confirmation with change summary and one-click rollback.
- Custom-domain connection, DNS verification, SSL and domain lifecycle.
- AI-assisted editing of existing products in addition to the new-product draft workflow; merchant-approved bulk catalogue enrichment and deduplication.
- AI-assisted operations with approval policies, audit trails and strict boundaries for all actions.
- Official WhatsApp Business API, notifications and additional African payment/logistics integrations.

## Validation and release boundaries

- Phase 1 was implemented on `feat/store-builder-phase1-foundation` and merged by PR #34 into `feat/commerce-parity-hardening`; it remains undeployed.
- The implementation commit's Application CI passed: dependency/security checks, Deno type check, ESLint, TypeScript, unit tests, Next.js build, isolated Supabase startup, Commerce migrations and Playwright browser acceptance.
- The implementation commit's Database CI passed: clean-database migration application, security advisors, schema/function lint and rollback-based SQL suites, including concurrent webhook/lease recovery.
- The local workspace reported 18 Playwright passes and 26 skips because its disposable database environment was unavailable and two desktop-only checks are excluded from the mobile project. The complete CI workflow supplied the isolated database/browser coverage. The corrected documentation commit must receive its own fresh CI run before merge.
- The existing Preview hostname has a reported Chrome **“Deceptive site ahead”** warning and remains a release blocker. Do not ask testers to bypass it or submit credentials.
- Preview and Production share the same Commerce Supabase database. The AI rate-limit migration and previously outstanding product-taxonomy/security migrations must only be applied through an explicitly approved database release process.
- No live store design was changed, no Production deployment was made, no payment worker was enabled and no order, payment, courier booking or shipment was created as part of this work.
- CI passing is not the same as independent code review, merge approval, production readiness or production-release authorization. Preview and Production share the Commerce Supabase database; any migration or deployment still requires a separately approved release plan.

## Phase 3 — SEO, publishing and revision management

Phase 3 is tracked in `docs/commerce/store-builder-phase3-seo-publishing.md` and branch `feat/store-builder-seo-publishing-revisions`. It extends the theme document with store- and page-level SEO titles/descriptions, HTTPS canonical URL overrides, Open Graph/Twitter sharing images, indexing controls, generated XML sitemap, robots sitemap discovery, product ItemList/Product/Offer structured data, and safe store-relative redirects. SEO and redirect settings follow the existing private-draft → explicit-publish workflow and are included in the existing bounded revision snapshots. No production deployment or live database change is included.

The current catalogue does not yet have dedicated product-detail routes; Product structured data is emitted within the storefront ItemList. Individual product canonical URLs and rich-result pages remain a separate follow-on capability.


## Phase 4 — media optimization, caching and performance

Phase 4 is tracked in `docs/commerce/store-builder-phase4-media-performance.md` and branch `feat/storefront-media-performance-observability`. Published storefront images now use responsive Next.js image optimization with AVIF/WebP delivery, sensible source sizes, lazy loading and hero priority. Merchant preview imagery remains on the authenticated direct-media path. Product images use opaque versioned URLs so replacements change the cache key; published media receives bounded CDN caching while draft media stays private and uncached.

The storefront page deduplicates its public catalogue read per request, loads settings/media metadata in parallel, and avoids an unused delivery-rate query on initial load. Published content pages are server-rendered without the shopping cart's full client JavaScript; the live homepage retains its necessary cart and checkout interactions. The external render-blocking font import was removed, and below-the-fold sections use browser content-visibility hints.

A 20%-sampled Core Web Vitals reporter sends CLS, FCP, INP, LCP and TTFB to a validated, privacy-minimal endpoint. Events are recorded as structured application logs, not a separate analytics database. A percentile dashboard or external log drain remains dependent on an observability destination being configured. No production deployment or live database migration is included in Phase 4.
