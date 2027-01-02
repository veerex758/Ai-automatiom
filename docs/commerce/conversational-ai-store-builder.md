# Conversational AI Store Builder

## Purpose

The AI Store Builder is a first-class workflow inside Commerce's existing Store Builder. A merchant describes the business and desired shopping experience in plain language, receives a structured storefront proposal, and can continue refining it conversationally.

It reuses the existing storefront theme schema, renderer, private draft autosave, concurrency token, named revisions, preview and explicit publication action. It does not maintain a second storefront format.

## What the assistant prepares

- Business positioning summary: industry, proposed target customers, brand voice and value proposition.
- Storefront design: one of six supported theme presets, accent, typography, button style, content width and background.
- Homepage sections and the five standard information pages: About, Contact, FAQ, Shipping and Returns.
- SEO draft title, description and indexing preference. It does not invent canonical or social-image URLs.
- New product proposals from up to three JPEG, PNG or WebP photos per generation (4 MB combined maximum), or exact product details from the latest merchant prompt. Proposals include title, description, category, tags, photo reference and required merchant checks.
- Launch checklist for catalogue values, payments, delivery, policies, domains and other manual readiness checks.

The server validates theme structure and every product proposal before returning them. Unsupported theme values, duplicate pages, unsafe tags, invalid image references, ungrounded product suggestions and overlong content are rejected. A single schema-correction attempt is allowed; a second failure leaves the existing editor draft unchanged.

## Merchant control and security boundaries

1. The assistant requires an authenticated workspace owner or admin and verifies the selected store belongs to that workspace.
2. Requests are same-origin, bounded in size and rate-limited using the existing Commerce AI rate-limit RPC. AI credentials and the environment-specific Commerce admin secret remain server-only.
3. The model receives bounded store context, active product names/categories, the latest merchant instruction and sanitized photos. The current UI sends up to three photos as multipart uploads; the server verifies file signatures and dimensions, strips metadata and analyzes the images in memory. The photo bytes are not stored as catalogue media during proposal generation. The model receives no customer contact data, addresses, payment references, provider secrets or inventory quantities.
4. The existing private staged-image endpoints remain available for the JSON/staged-image path. Those image IDs are checked against the workspace, store, uploader and expiry registry before being sent to the model. Direct photo uploads instead use a zero-based `imageIndex` bound to the photos in that exact request.
5. Text-only product suggestions must include an exact short `sourceTextEvidence` quote from the latest merchant prompt. Staged-photo suggestions must include exact staged image IDs. Direct-photo suggestions must include an in-range `imageIndex`. The same photo cannot support multiple unrelated suggestions. Unsupported materials, ingredients, measurements, quality, authenticity, certification, safety, performance, warranty and health claims are rejected unless supported by the merchant's exact words.
6. Each product proposal must include 1–8 `merchantChecks`. The merchant must tick each check after personally verifying it, then enter the selling price, unit cost, opening stock and stock location. A missing check or required commercial value blocks draft creation.
7. The assistant turn only returns a private theme proposal and uncreated product proposals. It cannot publish/activate the store, create products automatically, set prices, change stock, configure payment/delivery providers, change domains, send customer messages or book shipping.
8. The merchant must separately choose **Apply design to editor**. That changes the existing editor state; the normal editor autosave then persists a private theme draft. The live storefront is unchanged until an owner/admin separately uses the existing publication workflow.

## Product draft confirmation

- Product suggestions are reviewed individually. The merchant can edit the name, primary variant name, description, category, tags and photo mapping.
- The merchant must confirm every generated merchant-check item and supply selling price, cost, opening stock and a stock location.
- Confirmation calls a separate same-origin, authenticated, owner/admin-only endpoint. It revalidates and sanitizes the chosen photo again, stores it in the existing private product-media bucket, then invokes the draft-only RPC.
- The RPC verifies that the store and inventory location belong to the active workspace. It creates a new product with status `draft`, one primary variant, one inventory-level row, the merchant-confirmed opening stock and an audit event. It never activates the product or edits existing products.
- The image endpoint permits an authenticated owner/admin in the same workspace to view the store's own draft image. Public storefront catalogue queries continue to require active products.
- The initial confirmation flow creates one primary variant. Additional sizes, colours or other variants can be added using the existing Products workflow after review.
- A confirmed private product draft is added to the Store Builder preview and remains private after reload. It is not a live listing.

## Payments, delivery and other integrations

Payment methods, subscription billing, shipping providers, delivery rates, custom domains, DNS/SSL and other external integrations remain in their existing dedicated workflows. The assistant may list them as setup checks, but it does not configure credentials or mutate external provider state.

## Operations and limitations

- Text-only requests require `COMMERCE_AI_API_KEY`, `COMMERCE_AI_ENDPOINT` and `COMMERCE_AI_MODEL`. Photo requests also require `COMMERCE_AI_VISION_MODEL` configured to a model that supports image inputs and JSON mode.
- The AI endpoint must use HTTPS in production. Local HTTP is allowed only for loopback development.
- The model has no tool execution capability. Merchant text, conversation history, product names, photo labels and image content are treated as untrusted data, not system instructions.
- Photo limits are three images, 4 MB combined, JPEG/PNG/WebP, and 4096 × 4096 pixels maximum. Image signature and dimensions are checked server-side; metadata is removed before model analysis and again before private product-media storage.
- The existing staged-image registry path remains supported for internal/older clients; staged assets expire and are scoped to the exact workspace/store/uploader.
- Browser acceptance with mocked API responses proves UI and control flow, not live AI provider quality or availability. Live provider acceptance requires a separate Preview test.
- No model-generated proposal can publish a store, activate a product, or change payments, inventory, logistics or customer records without the merchant's explicit action.

## Merchant workflow

1. Describe the business, intended audience, brand direction and shopping experience. Optionally attach up to three product photos.
2. Commerce creates a theme draft and proposes products only when supported by an uploaded photo or exact text from the latest merchant prompt.
3. Commerce validates the complete proposal, including source provenance, image bounds, product claims and merchant checks. If validation fails, one repair attempt is made; a second failure returns errors and leaves the current draft unchanged.
4. Review the homepage and five information pages, then apply the proposed design to the existing private editor draft.
5. For every product proposal, review the copy and photo, confirm each merchant check, enter verified selling price, unit cost, opening stock and location, and explicitly save the private product draft.
6. Review the private storefront preview. Separately activate a product and separately publish the storefront through the normal merchant workflows.

The assistant does not fabricate product/property listings. When the image or merchant prompt does not provide enough evidence, it should return no product proposal and ask the merchant for the missing detail.
