# Conversational AI Store Builder

## Purpose

The AI Store Builder is a first-class workflow inside the existing Store Builder. A merchant describes the business and desired shopping experience in plain language, receives a structured storefront proposal, and can continue refining it conversationally.

It reuses the production storefront theme schema, renderer, private draft autosave, concurrency token, named revisions, preview and explicit publication action. It does not maintain a second storefront format or render a different version of the store.

## What the assistant prepares

- Business positioning summary: industry, proposed target customers, brand voice and value proposition.
- Storefront design: one of the six supported themes, supported accent, typography, button style, content width and background.
- Homepage: hero, product/category sections and supporting content sections using the existing renderer.
- Information pages: About, Contact, FAQ, Shipping and Returns page copy.
- SEO draft: title, description and indexing preference. Canonical and social-image URLs are not invented.
- Catalogue copy suggestions: product title, description, category and tags. No prices, SKU, images, variant options or stock are invented.
- Launch checklist: manual checks such as product data, payment provider, delivery, policies and domains.

The AI output is parsed and validated against the existing storefront schema before it is shown. Unknown section types, invalid theme values, duplicate pages, unsafe catalogue tags and overlong content are rejected.

## Merchant control and security boundaries

1. The assistant route requires an authenticated workspace owner or admin and verifies the store belongs to that workspace.
2. Requests are same-origin, bounded in size, rate-limited using the existing Commerce AI rate-limit RPC, and use the server-only Commerce AI credentials.
3. The model receives bounded store context and active product names/categories only. It receives no customer contact data, addresses, payment references, provider secrets or inventory quantities.
4. A conversation turn only returns a proposed draft. It does not save, publish, activate a store, alter catalogue records, set prices, adjust inventory, configure payment or delivery providers, change domains, send customer messages or book shipping.
5. The merchant must choose Apply design to editor. That changes only the in-memory editor state; the existing editor then persists it as a private draft using the normal compare-and-swap autosave flow.
6. The live storefront remains unchanged until an owner/admin independently reviews the draft and uses the existing publication workflow. Existing revision, rollback and publication checks remain authoritative.

## Catalogue, payments and delivery

Catalogue suggestions are deliberately not auto-created. A merchant must verify each product, image, variant, price, cost, SKU and opening stock through the existing Products workflow. The assistant must never guess commercial values or create customer-facing products from incomplete information.

Payment methods, shipping providers, delivery rates, custom domains, DNS/SSL and other external integrations are presented as setup checks. The assistant does not configure credentials or external provider state. Those actions remain in their existing dedicated workflows and approval boundaries.

## Operations and limitations

- The AI service requires COMMERCE_AI_API_KEY, COMMERCE_AI_ENDPOINT, COMMERCE_AI_MODEL and COMMERCE_SUPABASE_SECRET_KEY in the target Commerce environment.
- The endpoint is HTTPS-only in production, with local HTTP allowed only for loopback development.
- The model is not allowed to call tools. Every generated field is treated as untrusted and validated on the server.
- The assistant prepares editable content and configuration suggestions; it does not generate or upload product photography.
- The AI response can fail validation or provider calls. In that case the existing editor draft is unchanged.
- Browser acceptance and live AI-provider acceptance are separate. A mocked UI test proves the review/apply flow, not model quality or provider availability.
- No remote database migration, Preview/Production deployment, payment credential change or publication is part of this feature branch.