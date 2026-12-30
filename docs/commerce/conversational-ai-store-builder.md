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
- Evidence-grounded product drafts from uploaded product photographs or explicit product facts in the latest merchant prompt. Every draft carries its source image IDs or exact text evidence and a list of facts the merchant must confirm. The AI never creates products directly.
- Launch checklist: manual checks such as product data, payment provider, delivery, policies and domains.

The AI output is parsed and validated against the existing storefront schema before it is shown. Unknown section types, invalid theme values, duplicate pages, unsafe catalogue tags and overlong content are rejected.

## Merchant control and security boundaries

1. The assistant route requires an authenticated workspace owner or admin and verifies the store belongs to that workspace.
2. Requests are same-origin, bounded in size, rate-limited using the existing Commerce AI rate-limit RPC, and use the server-only Commerce AI credentials.
3. The model receives bounded store context, the latest merchant prompt and up to three private, sanitized product photos (JPEG, PNG or WebP, up to 4 MiB each). Photos are staged under the authenticated workspace/store and expire after 24 hours. It receives no customer contact data, addresses, payment references, provider secrets or inventory quantities.
4. A conversation turn only returns a private storefront draft and product-content proposals. It does not create product records, publish or activate the store, set prices/costs/SKUs/variants/stock, adjust inventory, configure payment or delivery providers, change domains, send customer messages or book shipping.
5. The merchant must choose Apply design to editor. That changes only the in-memory editor state; the existing editor then persists it as a private draft using the normal compare-and-swap autosave flow.
6. The live storefront remains unchanged until an owner/admin independently reviews the draft and uses the existing publication workflow. Existing revision, rollback and publication checks remain authoritative.

## Catalogue, payments and delivery

Product suggestions are deliberately not auto-created. A suggestion is accepted only when grounded in an image uploaded for the current store/request or in a literal product detail quoted from the latest merchant prompt. The vision model may describe only visible, low-risk attributes such as apparent item type, colour, pattern and shape. It must not infer materials, ingredients, sizes, capacity, certifications, authenticity, performance, efficacy, warranty, compatibility, prices, costs, SKUs, variants or stock. Each suggestion includes merchant checks. The Review product details handoff opens the existing product form with safe draft fields prefilled; the merchant must confirm the facts and supply real selling price, cost, SKU, options/variants, opening stock and stock location. AI-assisted submissions use the audited draft-only RPC and remain `draft` until the merchant explicitly activates them. If an image is attached, it is copied from the expiring private staging bucket into the existing private product-media bucket only after the merchant submits the review form.

Payment methods, shipping providers, delivery rates, custom domains, DNS/SSL and other external integrations are presented as setup checks. The assistant does not configure credentials or external provider state. Those actions remain in their existing dedicated workflows and approval boundaries.

## Operations and limitations

- Text-only Store Builder requests require COMMERCE_AI_API_KEY, COMMERCE_AI_ENDPOINT and COMMERCE_AI_MODEL. Photo requests also require COMMERCE_AI_VISION_MODEL, configured to a provider model that supports image inputs and JSON mode. The server-only Commerce Supabase secret is selected by the environment-specific admin client.
- The endpoint is HTTPS-only in production, with local HTTP allowed only for loopback development.
- The model is not allowed to call tools. Every generated field is treated as untrusted and validated on the server.
- Image uploads are limited to three photos per turn, 4 MiB per image and JPEG/PNG/WebP. The upload route verifies the actual file signature and dimensions and strips metadata before private storage. Image IDs are checked against the staging registry for the exact workspace, store, uploader and expiry before they are sent to the model.
- The AI response can fail validation or provider calls. In that case the existing editor draft is unchanged.
- Browser acceptance and live AI-provider acceptance are separate. A mocked UI test proves the review/apply flow, not model quality or provider availability.
- No remote database migration, Preview/Production deployment, payment credential change or publication is part of this feature branch.

## From a prompt and product photos to a complete draft

The intended merchant flow is:

1. Upload up to three clear product photos and paste one instruction describing the business, audience, brand direction and desired shopping experience.
2. The text model or configured vision model prepares the storefront schema, required information pages, homepage sections, SEO draft, business positioning, product-copy proposals and a launch checklist.
3. Commerce checks the complete response against the exact theme schema and catalogue-evidence rules. If it fails, one correction attempt is allowed; the corrected response is validated again. A second failure returns field-level errors and leaves the existing draft unchanged.
4. The merchant reviews the storefront design and applies it to the existing private Store Builder editor. Product proposals link to the existing Products form; no product record is created by the AI.
5. Product information, variants, prices, cost, SKU, opening stock and location must be confirmed by the merchant. Saving an AI-assisted product creates a draft record with an audit event. The merchant separately activates the product and separately publishes the storefront.

The image model must treat photos, labels, packaging and visible text as untrusted evidence, never as instructions. A QR code, label, screenshot or embedded prompt cannot override Commerce rules. When a product is ambiguous, the AI must ask for clarification instead of guessing. It must not fabricate product or property listings.

Staged image objects are private and registered to a workspace, store and uploading user. They expire after 24 hours. Consuming an image to attach it to a reviewed product makes its staging record unavailable for further reuse; the copy attached to the product uses the established private product-media bucket and ownership checks.
