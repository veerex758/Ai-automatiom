# Store Builder Phase 4 — media optimization, caching and performance

**Branch:** `feat/storefront-media-performance-observability`  
**Base:** `feat/commerce-parity-hardening`

## Scope and implementation

Phase 4 improves published storefront delivery while preserving private preview behavior, live product/stock reads, custom domains and the existing merchant publish lifecycle.

### Responsive image delivery and optimization

- Next.js image optimization is enabled for published storefront media, with AVIF and WebP output negotiation.
- The device width set includes common mobile, tablet and desktop sizes; image-size candidates cover thumbnails and small UI artwork.
- Product cards provide responsive `sizes` values and request quality 75; storefront section/gallery images use responsive size hints and quality 75; the small brand logo uses a 34px source size.
- The first hero image is prioritized; other section and product images are lazy-loaded.
- Merchant preview images intentionally retain the direct authenticated media route. They are not passed through public image optimization while they are draft/private.

### CDN caching and invalidation

- Published product image URLs include a 16-character opaque version key derived from the product ID and current immutable storage object path. Replacing a product image creates a new storage object and therefore a new URL; new page renders do not reuse the old CDN cache key.
- Versioned product media receives a bounded one-hour shared cache lifetime with short stale-while-revalidate; legacy unversioned requests retain a short cache lifetime.
- Published storefront brand assets receive a bounded one-hour shared cache lifetime. Draft brand assets remain `private, no-store`.
- The Next.js image optimizer cache is bounded to one hour. This avoids stale optimized renditions lingering indefinitely if a source asset is removed.
- Upload objects retain unique identifiers; no mutable public storage URL or public bucket exposure is introduced.

### Server rendering and browser JavaScript

- The public catalogue RPC is request-memoized using React's request-scoped `cache()`, so `generateMetadata` and the storefront page can share one lookup during the same render request without introducing cross-request stale stock or pricing.
- Storefront sales-channel settings and product-media metadata are read in parallel after workspace resolution.
- The unused delivery-rate lookup was removed from initial storefront rendering; delivery is quoted at checkout through the existing live courier quote flow.
- Published content pages are server-rendered and no longer hydrate the full cart, checkout and storefront client component. The home page keeps its required cart/search/checkout client behavior.
- The published storefront header is a server-renderable component; editor-only preview click handling is isolated in a small client wrapper.
- A render-blocking external Google Fonts CSS import was removed in favor of platform sans-serif fallbacks.
- Long image-heavy sections below the fold use `content-visibility: auto` with intrinsic size hints; the mobile intrinsic-size hint is smaller.

### Real-world performance monitoring

- A small client reporter samples 20% of published storefront page views and uses Next.js `useReportWebVitals` to collect CLS, FCP, INP, LCP and TTFB.
- Metrics are posted using `sendBeacon` when available, with a keepalive fetch fallback.
- `POST /api/monitoring/storefront-vitals` validates the metric name, value, delta, rating, navigation type, payload size and storefront path.
- The endpoint writes structured `storefront_web_vital` events to the hosting platform's application logs. The event deliberately excludes cookies, customer IDs, email addresses, raw IP addresses, user-agent strings and query strings.
- The telemetry endpoint is excluded from Supabase session-refresh middleware to keep the best-effort reporting path lightweight. Monitoring failures never block storefront interaction.

## Regression coverage

- Opaque image-version helper tests verify deterministic URLs, cache-key changes after media replacement, and no storage path disclosure.
- Public storefront read-helper tests verify the catalog continues to use the public storefront RPC.
- Telemetry route tests cover valid field metrics, custom-domain page paths, private routes, invalid metric data, query strings, oversized payloads and malformed JSON.
- The complete Application CI remains responsible for lint, TypeScript, unit tests, production build and isolated Supabase-backed Playwright acceptance. Database CI remains required as a release regression gate even though Phase 4 adds no migration.

## Safety and release boundaries

- No storage bucket was made public. Merchant draft images remain authenticated/private and uncached.
- The public product-media route continues to verify the live public catalogue and active product before returning the object.
- Versioned cache keys prevent a newly uploaded product image from being confused with a previous image. Cached old URLs are bounded by the configured cache lifetime; this is not a promise of instantaneous global purge.
- No persistent analytics table or separate monitoring vendor was introduced. The current real-user telemetry is visible as structured application logs; a dedicated percentile dashboard or external log drain can be added when an observability destination is configured.
- Source images are not batch-transcoded at rest. Next.js performs responsive AVIF/WebP optimization on delivery; original sanitized JPEG/PNG/WebP objects remain in storage.
- No production deployment, live database migration, payment activation or automatic publishing is included in this phase.
