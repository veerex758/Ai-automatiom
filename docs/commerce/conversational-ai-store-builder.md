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
- Product draft proposals from uploaded JPEG, PNG or WebP photos (up to three photos / 4 MB per generation): image-grounded title, description, category, tags and a photo reference. The model must not infer ingredients, material, size, certifications, claims, prices, costs, SKU, variants, stock or delivery promises that are not provided and verified.
- Launch checklist: manual checks such as product data, payment provider, delivery, policies and domains.

The AI output is parsed and validated against the existing storefront schema before it is shown. Unknown section types, invalid theme values, duplicate pages, unsafe catalogue tags and overlong content are rejected.

## Merchant control and security boundaries

1. The assistant route requires an authenticated workspace owner or admin and verifies the store belongs to that workspace.
2. Requests are same-origin, bounded in size, rate-limited using the existing Commerce AI rate-limit RPC, and use the server-only Commerce AI credentials.
3. The model receives bounded store context, active product names/categories and, when the merchant chooses, sanitized uploaded product photos. Uploaded photos are processed in memory for analysis; their bytes are not stored as catalogue media during proposal generation. The model receives no customer contact data, addresses, payment references, provider secrets or inventory quantities.
4. A conversation turn only returns a proposed theme and uncreated product proposals. It does not publish, activate a store, create catalogue records, set prices, adjust inventory, configure payment or delivery providers, change domains, send customer messages or book shipping.
5. The merchant must choose Apply design to editor. That changes only the in-memory editor state; the existing editor then persists it as a private draft using the normal compare-and-swap autosave flow.
6. The live storefront remains unchanged until an owner/admin independently reviews the draft and uses the existing publication workflow. Existing revision, rollback and publication checks remain authoritative.

## Product review and confirmation

- Every proposed product is reviewed separately. The merchant can edit the name, description, category, tags, photo mapping and primary variant name.
- The merchant must explicitly enter and confirm a selling price, unit cost, opening stock quantity and stock location. Missing values block creation; the model cannot invent them.
- Confirming a product calls a separate authenticated, owner/admin-only draft RPC. It creates a new product with status `draft`, one primary variant and one inventory-level row. The RPC records an audit entry and an opening-stock adjustment when stock is non-zero.
- Uploaded photo bytes are validated and sanitized again at confirmation, then stored in the existing private product-media bucket. No public image URL is created.
- AI-created drafts are associated with the store that requested them. The Store Builder preview shows them with a `Private draft · not live` label, including after reload; public storefront catalogue queries continue to require active products.
- The initial confirmation flow creates one primary variant. Additional sizes, colours or other variants can be added through the existing Products workflow after the draft is saved.
- Applying the design changes only the theme draft. It does not update existing product records, inventory balances, customers, orders or payment settings. The separate product confirmation is additive: it inserts a new draft, its confirmed primary variant and its opening stock in the merchant-selected location.

Payment methods, shipping providers, delivery rates, custom domains, DNS/SSL and other external integrations are presented as setup checks. The assistant does not configure credentials or external provider state. Those actions remain in their existing dedicated workflows and approval boundaries.

## Operations and limitations

- The AI service requires COMMERCE_AI_API_KEY, COMMERCE_AI_ENDPOINT, COMMERCE_AI_MODEL and COMMERCE_SUPABASE_SECRET_KEY in the target Commerce environment.
- The endpoint is HTTPS-only in production, with local HTTP allowed only for loopback development.
- The model is not allowed to call tools. Every generated field is treated as untrusted and validated on the server.
- The assistant analyses merchant-supplied product photos; it does not generate product photography. Configure `COMMERCE_AI_MODEL` to a model that accepts image inputs as well as structured text output before enabling image-assisted proposals.
- The AI response can fail validation or provider calls. In that case the existing editor draft is unchanged.
- Browser acceptance and live AI-provider acceptance are separate. A mocked UI test proves the review/apply flow, not model quality or provider availability.
- No remote database migration, Preview/Production deployment, payment credential change or publication is part of this feature branch.