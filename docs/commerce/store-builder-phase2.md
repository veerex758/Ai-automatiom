# Store Builder — Phase 2: themes, sections and page composition

**Engineering branch:** `feat/store-builder-phase2-themes-composition`
**Base:** `feat/commerce-parity-hardening`
**Foundation:** Phase 1 shared `StorefrontRenderer`, merged by PR #34.
**Release state:** feature branch only; no deployment, live database change or production certification.

## Objective

Give merchants a reusable theme system and richer page composition while keeping storefront content, product data, checkout and published state independent from visual theme changes.

## Theme engine

- Six professional theme systems: Atelier, Studio, Market, Luxe, Bold and Nature.
- Existing brand controls remain available: accent, logo, heading/body typography, button treatment, content width and background.
- A store can save up to eight named theme styles, duplicate them with collision-safe names, and remove saved variants.
- Applying a saved style changes only preset and brand tokens. It does not replace section order, page content, images, product connections or checkout behaviour.
- Older saved themes remain valid: missing theme-library, page-style and section-layout fields are defaulted during parsing.
- Server-side theme parsing validates preset names, variant IDs/names, brand tokens and bounded library size.

## Page and section composition

- Existing drag/drop section and block ordering remains available with keyboard/touch up/down alternatives.
- Section layout options: standard, full-width, split and contained.
- Section spacing options: compact, normal and spacious, plus independent 0–120 px top/bottom margin and padding controls validated on the server.
- Added reusable section types: image gallery, video, testimonials and split image/text.
- Image galleries support up to eight images per section, uploaded through the existing authenticated server-side media route and private storage flow.
- Video embeds accept only HTTPS YouTube/Vimeo URLs and are normalized to privacy-enhanced embed hosts; arbitrary iframe URLs are rejected.
- Individual content pages can override background and content width or inherit global theme styling.
- The required featured-product collection remains protected from removal/hiding.

## Preview and rendering

- Editor and published storefront continue using the Phase 1 canonical `StorefrontRenderer` and shared section renderer.
- Live preview updates from the same theme/section data used by the public storefront.
- Preview viewport options include desktop, tablet and mobile. Container-based breakpoints make the storefront respond to the simulated frame width instead of the merchant's browser width; the preview controls do not mutate saved content.
- Preview-only cart/checkout slots remain inert. The editor never creates orders or invokes payment providers.

## Validation and release boundaries

- No database migration is required; theme variants and layout data are stored inside the existing bounded storefront theme JSON.
- New media uses the existing private storefront media bucket and server-side upload validation. This does not authorize applying the pending media migration to the shared Commerce database.
- No secrets, payment settings, webhook registrations, shared database records or provider credentials are changed.
- Save remains a private draft operation. Publishing remains a separate explicit action and is not performed by theme switching or duplication.
- Phase 2 is not production-ready until Application CI, Database CI, browser acceptance, security review and visual review pass on the final PR head.
- Preview and Production share the Commerce Supabase project; do not run live migrations or deploy this branch without a separate explicit release approval.

## Follow-up acceptance

- Verify old persisted theme JSON parses without data loss.
- Verify saved theme creation, duplication and switching preserve all page/section content.
- Verify unsafe video URLs are rejected and media remains private for draft-only assets.
- Verify all new section types render in editor and published modes using the same renderer.
- Verify desktop, tablet and mobile layouts without horizontal overflow.
