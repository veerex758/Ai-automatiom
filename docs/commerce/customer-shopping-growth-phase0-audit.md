# Phase Zero audit — Commerce customer shopping and merchant growth

**Snapshot date:** 2026-12-27  
**Repository:** `veerex758/Ai-automatiom`  
**Feature branch:** `feat/customer-discovery-merchant-growth-phase-1-2`  
**Feature PR:** [#62](https://github.com/veerex758/Ai-automatiom/pull/62)  
**Related work:** [PR #61 — merchant navigation](https://github.com/veerex758/Ai-automatiom/pull/61); [PR #65 — merchant-owned template images](https://github.com/veerex758/Ai-automatiom/pull/65).

This audit uses the repository, the PR branch, the connected Commerce Supabase project and its read-only catalogs/advisors. It does not claim that a feature is operational merely because a route, migration file or SQL function exists.

## A. Database reconciliation matrix

**Existing ownership model:** the canonical business tenant is `commerce_workspaces.id`; memberships in `commerce_workspace_members` define user roles. Existing business-owned data is generally scoped by `workspace_id`, with composite foreign keys for store/order/shipment relationships where present. The connected database contains 29 public Commerce tables, all with RLS enabled, and 106 validated foreign keys.

| Logical entity | Disposition | Existing canonical source | Required extension/new data | Ownership/security notes |
|---|---|---|---|---|
| Business / merchant | Reuse | `commerce_workspaces`, `commerce_accounts` | No duplicate business table | Workspace id is the business tenant. |
| Membership / staff role | Reuse; permissions extend | `commerce_workspace_members` | Fine-grained growth permission definitions may depend on PR #61's permission catalog migration | Never trust browser-supplied workspace ids or client metadata for authority. |
| Store | Extend | `commerce_stores`, `commerce_sales_channels` | Discovery opt-in/public profile fields and durable public slug are in PR #62 migration | Public store reads must use the server eligibility predicate; merchant data remains workspace scoped. |
| Product / variant | Extend | `commerce_products`, `commerce_product_variants` | Public slug, weighted-search support and visibility projection are in PR #62 | Do not add a second catalogue or price source. |
| Categories / collections | Reuse/extend | Product `category` and `tags`; category tree/collection migration exists in repository and rehearsal history | Reconcile the category-tree migration version before using it in the connected DB | Parent/child/alias requirements are not proven by the legacy text category field alone. |
| Inventory / availability | Reuse | `commerce_inventory_levels`, `commerce_inventory_locations`, `commerce_inventory_adjustments` | PR #62 public sellability projection reads existing availability | Reservations, stock conservation and release must remain authoritative in existing order/inventory transactions. |
| Merchant CRM customer | Reuse | `commerce_customers` | No duplicate merchant CRM customer table | This is merchant-scoped CRM, not a global Commerce customer account. |
| Platform customer identity | New capability required / not evidenced | Supabase Auth is available, but a distinct customer-account and saved-address domain was not verified | Customer identity/profile, verified contacts, address ownership, preferences and privacy workflow require reconciliation/design | Do not expose or reinterpret merchant CRM records as a customer's cross-store account. |
| Standard cart | Reuse/extend | Existing browser store-scoped cart in `src/app/(storefront)/storefront-client.tsx` | Persisted recovery session/job is separate P2 functionality | A normal checkout cart must remain one merchant only; browser cart state is never pricing authority. |
| Saved cart / recovery | New | Not present in connected DB | `commerce_growth_cart_sessions`, recovery jobs/settings introduced in PR #62 | Pseudonymous/session-bound storage; contact data and marketing consent must be protected. |
| Checkout session | Reuse/extend | Existing guest checkout and order-creation RPC | Idempotency/attribution/coupon hooks in PR #62 | Revalidate all line items, prices, stock and fees server-side. |
| Order | Reuse/extend | `commerce_orders`, `commerce_order_items`, `commerce_order_addresses` | Coupon/attribution fields and notification triggers in PR #62 | Keep one canonical merchant-owned order; legal status transitions remain authoritative. |
| Payment / provider attempt | Reuse | `commerce_payment_attempts`, `commerce_payment_webhook_events`, existing payment modules | Growth hooks may associate coupon and attribution with the existing order | Provider + environment + amount + currency + order reference must match persisted expectations. |
| Shipping quote / shipment / tracking | Reuse | `commerce_shipping_origins`, `commerce_shipping_quotes`, `commerce_shipments`, `commerce_shipment_events` | No second logistics domain | Persist the accepted quote and fee. Provider booking and webhook actions need idempotency. |
| Public product projection | New database function/projection | Existing products/stores/inventory are sources | `get_commerce_public_product`, discovery/search functions in PR #62 | Projection must exclude private workspace/customer/payment fields and apply the same predicate as all public surfaces. |
| Reviews | New | No review table found in connected DB | `commerce_product_reviews` and guest-review eligibility RPCs in PR #62 | Verified-purchase state must derive from an eligible delivered order item. |
| Share links | New | No share-link table found | `commerce_store_share_links` | Opaque token; points only to canonical public destinations. |
| Marketing events | New | No growth-event table found | `commerce_marketing_events` | Consent-aware pseudonymous events; must not be financial truth. |
| Order attribution | New | No attribution table found | `commerce_order_attributions` | Attribution cannot change price or payment state; retain model and window. |
| Coupons / redemptions | New | No coupon tables found | `commerce_coupons`, `commerce_coupon_redemptions` and reserve/release/attach RPCs | Server validation, atomic limits and idempotent redemption required. |
| Campaign drafts | New | No campaign draft table found | `commerce_marketing_campaign_drafts` | Draft state separate from authorized publication. |
| Notification outbox | New | Existing notification/workers need reconciliation; no Commerce transactional outbox found | `commerce_transactional_notification_outbox` | RLS denies browser access; worker-only claims/completion; consent separated by purpose. |
| Referral programme | New | No referral tables found | Referral codes, attributions, rewards and reward ledger in PR #62 | Self-referral, circular and duplicate-identity protections required. |
| Affiliate programme | New | No affiliate tables found | Affiliate, commission and append-only commission ledger in PR #62 | Commission payable only after eligibility/return conditions; settlements require approval. |
| Audit event | Reuse/extend | `commerce_audit_logs` | Add reason-coded events for new privileged operations if missing | Privileged admin, finance and moderation actions must be auditable. |

### Existing connected database snapshot

- Connected project name: `commerce-platform`; Supabase status: `ACTIVE_HEALTHY`.
- Public Commerce relations: 29; RLS enabled on all 29.
- RLS is enabled but not forced on the 29 public Commerce tables; review bypass/service-role paths and table ownership before changing this.
- Foreign keys: 106 total, 106 validated.
- No direct `anon` table grants were found on public Commerce tables in the audited privilege summary.
- No discovery, review, share-link, coupon, attribution, campaign, recovery, referral, affiliate or notification-outbox tables were found in the connected schema.
- PR #62's six customer-growth migrations are not applied to the connected project.

## B. Application architecture matrix

The public route names below are the actual routes found in the repository branch, not newly prescribed endpoint names.

| Capability | Existing route/component/service | Server/database boundary | Audit result |
|---|---|---|---|
| Discovery homepage | `src/app/discover/page.tsx` | `get_commerce_discovery`, category and store RPCs | Real server-rendered data projection exists in PR #62; migration absent in connected DB. |
| Category browse | `src/app/categories/[categorySlug]/page.tsx` | Category taxonomy/read functions | Route exists in branch; hierarchical taxonomy and full filtering need acceptance proof. |
| Store page | `src/app/s/[workspaceSlug]/[storeSlug]/page.tsx` | Existing `getPublicStorefrontCatalog` | Reuses the existing storefront renderer, media and SEO foundations. |
| Product page | `src/app/p/[workspaceSlug]/[storeSlug]/[productSlug]/page.tsx` | `get_commerce_public_product`, recommendations RPC | Public product route and metadata exist in PR #62. |
| Cart | `src/app/(storefront)/storefront-client.tsx` | Browser cart is a convenience only; checkout is authoritative | Store-scoped cart and coupon/recovery UI are present; explicit cross-store journey needs testing. |
| Guest checkout | `src/app/api/storefront/checkout/route.ts` | Existing payment service and `create_guest_commerce_order_with_shipping_quote_v2` | Reuses existing checkout/order/payment architecture; payment worker can fail closed when not verified/configured. |
| Coupon preview | `src/app/api/storefront/coupons/preview/route.ts` | Server-only rate limit and coupon preview RPC | Server-side pricing path exists in PR #62; feature schema absent in connected DB. |
| Payment webhook / verification | Existing `src/app/api/webhooks/paystack` and `flutterwave` routes plus `src/lib/payments` | Signature checks, provider verify and existing durable webhook queue | Reuse; no new parallel payment stack. Actual provider success/error sandbox matrix not yet evidenced. |
| Guest order view | `src/app/order-status/[publicToken]/page.tsx` | Existing public order capability token and persisted order/shipment records | Existing capability route; valid-token privacy and ownership test matrix incomplete. |
| Merchant growth dashboard | `src/app/(merchant)/marketing/page.tsx` | `src/app/actions/marketing.ts`, growth RPCs | Share links, coupons, reviews, campaigns and aggregate analytics UI exist in PR #62. |
| Share redirect | `src/app/go/[token]/route.ts` | Share-link resolution and event capture | Durable opaque-link foundation exists. |
| Referral redirect | `src/app/r/[code]/route.ts` | Referral attribution RPCs | Referral flow foundation exists in PR #62. |
| Campaign assistant | `src/app/api/growth/campaign-assist/route.ts` and marketing assistant component | AI provider boundary; drafts only | Input validation exists; provider configuration and generated-output acceptance not verified. |
| Recovery | `src/app/api/growth/cart-sessions/*`, `src/app/api/cron/commerce-growth-recovery/route.ts` | Consent-bound saved cart and service-role worker | Code and SQL tests exist; real message provider delivery is not verified. |
| Transactional notifications | `src/app/api/cron/commerce-notifications/route.ts` | New transactional outbox migration and worker | SMS outbox/worker boundary exists in PR; provider approval/delivery remains blocked. |
| Feed export | `src/app/feeds/google-merchant/[workspaceSlug]/[storeSlug]/route.ts` | Server-only feed records RPC | Optional feed code exists; merchant/channel eligibility and live feed acceptance remain external gates. |
| Customer account / address book | No complete public account journey was verified in the audited branch | Must be designed separately from merchant CRM | Gap. |
| Customer disputes / case management | No dedicated case workflow was verified | Requires case ownership/status/audit | Gap. |
| Merchant trust verification | No complete evidence/review/expiry/revocation workflow was verified | Must be server-authoritative and auditable | Gap. |

## C. Permissions matrix

| Actor | Public catalogue | Cart / checkout / orders | Merchant data and growth | Privileged operations |
|---|---|---|---|---|
| Anonymous visitor | Read only eligible public store/product/category projections; no direct private table reads | May create a guest checkout; may only access a guest order through a valid verified capability | No merchant dashboard or private analytics | None |
| Guest customer | Same eligible public catalogue | Own guest cart/checkout; order status only after secure token verification; no order lookup by public order number alone | No CRM or merchant growth access | None |
| Authenticated customer | Read eligible public projections | Own account/order/address records only after a distinct customer identity model is implemented and tested; cannot become a merchant member by customer login | No merchant workspace access unless separately invited as staff | Account/privacy requests scoped to own identity |
| Merchant owner | Public catalogue plus own business preview | Own store's orders, customer service and fulfilment | Full workspace management; marketplace opt-in; growth programme configuration | May approve/publish only where policy and action-specific permission allow |
| Merchant admin | Public catalogue plus own business preview | Own workspace order/fulfilment operations subject to assigned authority | Admin-level growth configuration; campaign publishing only with explicit permission | Cannot execute platform-wide actions |
| Merchant manager | Public catalogue plus own business preview | Operational order/fulfilment within assigned scope | Existing PR dashboard allows manager access for parts of marketing; must not imply spend/message/publish permission | No financial settlement or platform moderation by default |
| Merchant staff | Public catalogue | Only assigned operational functions; no unrestricted customer data or payment secrets | Draft/read access only where explicit permission is granted; no campaign spend/send/publish by default | None unless explicitly granted |
| Commerce platform administrator | Public catalogue and moderation queues | Break-glass access only with reason code, case/order scope and audit | Platform-level policy and merchant eligibility moderation | Privileged operations require reason-coded, tamper-evident audit and restricted service paths |
| Logistics partner / supplier operator | No general catalogue access beyond what its contract needs | Only assigned shipment/fulfilment data and minimum delivery details | No unrelated store, customer, payment or CRM data | Signed webhooks or scoped partner identity; never general workspace membership |
| Background worker | No browser session | Processes only claimed jobs using trusted service credentials and strict state checks | No general human UI access | Service-role-only functions, secrets server-side, idempotent processing and audit |

**Permission implementation notes**

- Connected live RLS policies are workspace-membership based for merchant entities; the payment webhook event policy explicitly denies anon/authenticated client access. The guest rate-limit table also has a deny-client policy.
- The PR #62 dashboard uses separate role booleans for management, marketplace opt-in and programme configuration. That is a useful start, not proof of the complete action-level `GRO-014` matrix.
- PR #61 contains the merchant navigation and permission-catalogue work. PR #62 is based directly on `main`, not PR #61; PR #65 is stacked on PR #61. Reconcile these branches before release.
- `service_role` bypasses RLS by design and must never reach browser code. Worker-only RPC checks and route authentication remain mandatory.
- Supabase Auth leaked-password protection is currently disabled according to the connected project's security advisor. Do not treat this as an acceptable permanent production setting.

## D. Implementation gap analysis

| Capability group | Current implementation state | Verified evidence | Remaining work / blocker |
|---|---|---|---|
| Discover / stores / categories / search | Partial implementation in PR #62; location filters added 2026-12-28 | Real server components, database projections, SQL visibility/search tests; new dispatch-city/state filter regression coverage | Feature migrations absent in connected DB; location-filter CI pending; price/availability filters incomplete; no complete mobile browse-to-purchase test. |
| Storefront / product details | Existing storefront reused; public product route added | Existing storefront route and renderer; public projection tests | Policy distinction, image accessibility, variants, availability and browser-to-cart end-to-end proof. |
| Cart / guest checkout | Existing cart and checkout stack extended | Server checkout code, guest fail-closed tests, existing order RPC | Explicit one-merchant cart UX, stale cart revalidation, last-stock concurrency, purchase idempotency and secure guest order privacy tests. |
| Payment integrity | Existing Paystack/Flutterwave stack reused | Existing webhook routes and verifier; unsigned webhook rejection | No verified successful real sandbox transaction for both providers, mismatch, delayed and duplicate-webhook matrix. Payment worker/config must be enabled only after verification. |
| Delivery / fulfilment | Existing Shipbubble quote/shipment/tracking stack reused | Existing quote and tracking schema, merchant lifecycle tests | Customer journey sandbox for quote/expiry/booking/retry/tracking/exceptions; no invented ETA/fee. |
| Order access / customer accounts | Guest order status exists; customer-account capability incomplete | Existing public token route | Own-order account access, customer profile, saved addresses, contact verification, communication preferences, deletion/access/correction paths. |
| Reviews / trust / support | Review implementation in PR #62; trust and dispute workflows not evidenced | Review eligibility SQL tests | Live schema, completed-order browser review, moderation; verification evidence/expiry/revocation; support case routing and ownership. |
| Links / campaigns / analytics / coupons | Substantial partial implementation in PR #62 | Share/coupon/attribution SQL; merchant marketing dashboard; campaign draft tests | End-to-end attributable paid order, analytics reconciliation, full campaign permissions, inferred attribution and cross-device sharing tests. |
| Recovery / referral / affiliate / feeds | Phase 3 and Phase 4 code exists in PR #62 | SQL tests for consent, referrals/affiliates, deterministic recommendations and optional feed | Provider delivery, abuse cases, refund/return/fraud reversals, finance settlement approval and external feed eligibility. |
| Notifications | Worker/outbox code in PR #62 | Database assertions for outbox RLS, trigger existence and no recipient PII stored | Termii sender ID approval; Resend sender/domain setup; official WhatsApp Business Platform authorization; actual delivery and retry/dedup evidence. |
| Security / privacy | Existing RLS and tenant model; new PR SQL tests cover some growth restrictions | 29 public Commerce tables with RLS, 106 validated FKs; database tests in CI | New growth tables not live; adversarial customer/merchant IDOR suite; guest token abuse; rate-limit/provider-webhook tests; Auth leaked-password protection. |
| Performance / reliability | Existing worker/queue foundations and CI smoke tests | CI includes migration reset, SQL suite, coupon concurrency and backup restore smoke | p75 LCP <=2.5s evidence, load tests, checkout/webhook bursts, alert firing, dead-letter/runbook drills and actual backup restore rehearsal. |

## Test and release status

- PR #62's earlier Application CI failed one browser assertion because it assumed an unfiltered catalogue must be empty even though eligible products were seeded. The test was corrected to cover a populated catalogue when present and the deterministic empty-search state.
- Database CI passed on commit `c4080a9`; subsequent documentation and browser-test commits triggered newer runs. Use only the status for the exact PR head when recording final CI.
- Application CI for the latest branch head was still running/pending when this audit snapshot was written.
- PR #62 remains draft. PR #61 and PR #65 also remain draft; PR #65 is stacked on PR #61.
- No migrations were applied to either remote Supabase project. No merge, Preview deployment or production release was performed.
- The six PR #62 migrations are not present in the connected schema. The connected project migration ledger has 42 rows versus 86 repository migration files, with 37 exact matches, five same-name/different-timestamp versions and 39 distinct repository migration names absent from that ledger. The separate rehearsal project has 53 rows and its own drift. See [the detailed migration reconciliation and requirement register](customer-shopping-growth-traceability.md).

## Phase Zero exit decision

**Phase Zero is documented but not release-cleared.** Before applying schema changes or treating Phase 1 as production-ready:

1. Reconcile all migration files against both remote ledgers and the PR stack. Do not falsify migration history or replay unknown SQL.
2. Establish a disposable database whose schema is built from the exact final candidate branch; run clean reset, advisors and SQL regression there.
3. Rebase/integrate PR #61, PR #62 and PR #65 according to dependencies; resolve migration timestamp collisions with reviewed, additive migrations.
4. Complete P0 customer acceptance and adversarial tenant/privacy tests on the exact candidate commit.
5. Verify Paystack/Flutterwave sandbox, Shipbubble sandbox and approved notification providers in an isolated environment.
6. Keep Preview and production financial data out of test runs; require separate approval for any production migration or release.


## 2026-12-28 addendum — location relevance

The feature branch now includes server-side dispatch-city and delivery-state filters based on the existing `commerce_shipping_origins` and `commerce_store_delivery_rates` records. The filter implementation is additive and its automated SQL/browser tests are in the latest PR head. The implementation is not yet CI-verified in this snapshot, and no remote Supabase migration has been applied. City is the merchant dispatch location; state is a merchant-configured active delivery-rate zone. This is not a geospatial distance search or a guarantee of courier availability at a particular street address.
