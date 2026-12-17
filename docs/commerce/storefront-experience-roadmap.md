# Commerce storefront experience

**Product direction:** give African merchants a polished, self-service storefront builder backed by commerce operations designed for local markets.

## Merchant journey

Create account → Create store → Choose design → Edit visually → Connect products → Preview → Publish.

The storefront is not a separate website product with a disconnected catalogue. It must use the same products, variants, stock, customer records, orders, payment and delivery services as the merchant workspace.

## Four product pillars

### 1. Shopify-quality website building

Merchants should be able to create a credible, attractive website without writing code. The experience should progress from design presets to a section-and-block editor with drag-and-drop ordering, global brand controls, reusable page templates, preview at desktop/tablet/mobile sizes, draft saving, version history and publish/rollback controls.

### 2. African commerce infrastructure

Nigeria-first requirements include NGN pricing, Paystack and Flutterwave, Nigerian delivery zones and courier rates, dispatch addresses, supplier and dropshipping workflows, with room for additional African currencies, payment providers and logistics partners. Provider operations must be verified before being described as live or successful.

### 3. AI-powered operations

AI should assist with first-draft storefront generation, product descriptions, catalogue enrichment, product categorisation, repetitive merchant tasks and business workflows. Generated content must be reviewable and editable by the merchant. AI actions must not publish, charge, send or change customer data without explicit user-controlled approval.

### 4. Unified selling

The website, WhatsApp-assisted order capture, inventory, customers, orders and point of sale belong in one workspace. The same catalogue and stock records must be used across channels. Manual WhatsApp assistance must be described honestly until an official WhatsApp Business API integration is connected.

## Store Builder first slice

Implemented in the feature branch:

- A merchant-facing `/store-builder` workspace.
- Three starting design presets: Atelier, Studio and Market.
- Five predefined brand accents.
- Editable homepage headline and supporting copy.
- A category-filter visibility setting.
- Desktop/mobile preview controls.
- A preview populated from the merchant's active catalogue products.
- Per-store design settings saved inside the existing `online_store` sales-channel settings JSON, keyed by store ID.
- Public storefront rendering of saved design settings, with safe defaults if settings cannot be loaded.
- Server-side validation of the preset, colour token and copy length.
- Owner/admin permission check before saving.
- Unit tests for validation, per-store isolation and preservation of unrelated channel settings, plus a storefront rendering test.

This first slice reuses the existing sales-channel settings column and does not require a new database migration. The builder does not publish a draft store by itself; the existing publication gate remains in force.

## Not yet implemented

The first slice is a visual theme customiser, not the complete Shopify Theme Editor equivalent. Remaining storefront-builder capabilities include:

- Drag-and-drop sections and blocks, with configurable order and visibility.
- Rich section library: hero, image gallery, featured products, categories, promotional banners, testimonials, FAQs, newsletter and footer.
- Product, collection/category and content-page templates.
- Logo, image, font, button, spacing and layout controls.
- Real storefront preview using the complete customer-facing page at desktop, tablet and mobile breakpoints.
- Draft autosave, undo/redo, version history, publish confirmation and rollback.
- Custom domains and domain verification.
- AI-generated complete storefronts and merchant-approved AI edits.

AI-powered catalogue and business automation, official WhatsApp Business API integration and additional African payment/logistics networks also remain separate delivery tracks.

## Release and validation boundary

The code in this branch has not been deployed or verified by CI for this Store Builder slice. The new tests have been added but must be run on the current branch head. The existing Chrome Safe Browsing warning on the Preview hostname remains a release blocker. No Supabase migration was added or applied for this feature, no live store was edited, and no Production deployment or payment-worker change was performed.
