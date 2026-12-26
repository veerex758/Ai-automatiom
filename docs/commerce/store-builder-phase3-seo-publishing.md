# Store Builder Phase 3 — SEO, publishing and revision management

**Branch:** `feat/store-builder-seo-publishing-revisions`  
**Base:** `feat/commerce-parity-hardening`

## Scope

Phase 3 extends the existing Store Builder theme document. SEO and redirect configuration is saved in the private draft, copied into the published storefront only through the existing explicit publish action, and captured by the existing bounded revision history. No SEO configuration becomes customer-facing merely because a merchant edits it.

## Implemented

- Store-level SEO title and description with bounded lengths and safe defaults.
- Per-page SEO title and description overrides; page body/title remain the fallback.
- Canonical URL overrides for the homepage and individual content pages. Only absolute HTTPS URLs without embedded credentials are accepted.
- Open Graph and Twitter card metadata with merchant-supplied public HTTPS social image URLs.
- Store-wide search indexing toggle and per-page indexing overrides, emitted as robots metadata.
- Dynamic XML sitemap built from active stores and published themes. Hidden pages and non-indexable pages are excluded; active verified custom domains are used when available.
- Robots.txt advertises the sitemap and continues to allow public storefront paths so crawlers can read page-level noindex directives. API and auth endpoints remain disallowed.
- Product structured data: an ItemList containing Product entities and variant Offer price, currency and availability data. JSON-LD serialization escapes HTML-sensitive delimiters.
- Store-relative redirect management with duplicate-source rejection, loop/self-target rejection, and same-store path validation. Permanent redirects use HTTP 308; temporary redirects use HTTP 307.
- SEO settings and redirects are part of the versioned theme snapshot. Existing save, publish and restore-as-draft semantics remain intact.

## Safety and compatibility

- Existing theme JSON without SEO or redirect fields parses with backward-compatible defaults.
- Draft SEO, indexing and redirect changes are not read by public storefront routes.
- Canonical and social image URLs reject non-HTTPS schemes and credential-bearing URLs.
- Redirect destinations cannot be protocol-relative or external URLs.
- Search indexing controls are metadata directives, not access control. Private merchant pages remain protected by authentication and authorization.
- No production deployment, live database migration, payment activation or automatic publishing is included in this phase.

## Known scope boundary

The current storefront has a catalogue listing but no dedicated product-detail route. Product schema is therefore emitted as structured Product entries inside the storefront ItemList. Dedicated product canonical URLs and individual product rich-result pages require a separate product-detail route phase.
