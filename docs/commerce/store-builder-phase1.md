# Store Builder — Phase 1 architecture

**Scope:** editor architecture, design system and exact renderer
**Engineering branch:** `feat/store-builder-phase1-foundation`
**Base:** `feat/commerce-parity-hardening`
**Release state:** merged into `feat/commerce-parity-hardening` by PR #34; not deployed or production-certified.

## Objective

The merchant preview and the published customer storefront must use the same presentation system and page composition. The editor may replace live interactions with safe preview-only controls, but it must not maintain a second approximate storefront implementation.

## Canonical component architecture

```text
Store Builder editor ─┐
                      ├─ StorefrontRenderer
Published storefront ─┘      ├─ getStorefrontPresentation(theme)
                             ├─ StorefrontHeader
                             ├─ StorefrontSectionRenderer
                             ├─ StorefrontProductGrid
                             └─ StorefrontContentPageRenderer
```

- `StorefrontRenderer` owns the outer theme shell, brand/navigation header, home-page section container, cart/checkout aside and custom-page composition.
- The editor supplies preview product data, preview-only catalogue actions and disabled checkout fields.
- The published storefront supplies the live product query results, category/collection filters, cart actions and validated checkout form.
- Custom content pages use the same shared header, theme shell and content-page body in both modes.
- Store navigation in preview changes the editor's selected preview page instead of navigating away from the editor. Returning from a preview page returns to the home preview.

The interaction slots are intentionally different: the editor must never initialize a real customer cart, create orders or invoke payment services.

## Shared design system

`getStorefrontPresentation` is the single typed design-token entry point.

Tokens currently cover:
- Preset surfaces and page/hero backgrounds for Atelier, Studio and Market.
- Text, muted text, border, card radius and card shadow.
- Accent colour.
- Heading and body font families.
- Content width.
- Button style and background variants through semantic theme classes.

The same presentation output is applied by `StorefrontRenderer` for editor preview and published pages. Shared storefront CSS consumes the same CSS custom properties.

## Security and persistence boundaries preserved

- Theme edits remain draft-only until the explicit save and publish actions are used.
- Existing server-side theme parsing and bounded section/page/block validation remain authoritative.
- Store-specific media continues to use the existing private storage and server-side asset routes.
- The preview uses the merchant's already-authorized workspace/store context.
- No database schema or migration changes are part of Phase 1.
- No external provider credentials, payment workers, domain records or production settings were changed.

## Phase 1 validation

| Check | Result |
|---|---|
| TypeScript | Passed |
| ESLint | Passed |
| Unit/component suite | 204 tests passed across 36 files |
| Next.js production build | Passed |
| npm audit (high severity threshold) | 0 vulnerabilities |
| git diff --check | Passed |
| Playwright browser suite (local workspace) | 18 passed; 26 skipped; full browser acceptance ran in isolated GitHub CI |

The local workspace does not provide the disposable Supabase/Docker environment, so its database-backed merchant lifecycle tests were skipped; two desktop-only checks are also skipped in the mobile project. The complete Application CI workflow subsequently passed on the Phase 1 implementation commit, including isolated local Supabase startup, Commerce migrations, Chromium installation and Playwright browser acceptance. The Database CI workflow also passed, including clean-database migration application, security advisors, schema/function lint and rollback-based SQL suites (including concurrent webhook/lease recovery). See the PR checks for the exact workflow runs. CI success is engineering validation for this branch; it is not merge approval, production certification or authorization to deploy/apply migrations to the shared Commerce database.

## Explicitly outside Phase 1

- Advanced section library, free-form grid/canvas composition and spacing editor.
- Page-specific SEO, structured data, redirects and sitemap.
- Autosave, revision diff labels, publish change summaries and one-click rollback.
- Full custom-domain/SSL runtime acceptance.
- Image optimization, CDN policy and real-world performance budgets.
- Production deploy, migrations, payment tests and external provider acceptance.

These belong to later Store Builder phases and remain open.
