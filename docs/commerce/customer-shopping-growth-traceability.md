# Customer shopping, marketplace discovery and merchant growth — traceability register

**Snapshot:** 2026-12-27  
**Repository:** `veerex758/Ai-automatiom`  
**Feature PR:** [#62](https://github.com/veerex758/Ai-automatiom/pull/62)  
**Audited feature commit:** `c4080a9b0cf5cfec8377e9e52d6c96be464b22cb`  
**Status convention:** `Implemented` means the code and its acceptance evidence are both verified. `Partial` means code exists but one or more required acceptance conditions or environment dependencies remain. `Not evidenced` means no sufficient implementation evidence was found in the reviewed branch; it does not rule out an older implementation elsewhere in the repository.

## Release-blocking audit facts

1. The connected Supabase project `commerce-platform` is healthy. Its current live schema contains the established Commerce entities (workspaces, memberships, stores, sales channels, products, variants, inventory, customers, orders, order items, payment attempts, addresses, shipments, shipment events, fulfilment and AI conversation history).
2. Read-only database inspection found **29 public Commerce tables; all 29 have RLS enabled**. None has FORCE ROW LEVEL SECURITY enabled. The database reports **106 foreign keys, all 106 validated**. The audited public Commerce tables have no direct `anon` table grants; authenticated and service-role grants exist and are constrained by the deployed RLS policies.
3. The connected database does **not** contain the new discovery/growth objects: no discovery opt-in/product slug changes, public review, share-link, marketing-event, order-attribution, coupon, coupon-redemption, campaign-draft, transactional-notification-outbox, recovery, referral, affiliate-ledger or feed objects were found. The six feature migrations listed below are in PR #62 but are not recorded in the connected database migration history.
4. **Do not apply these migrations to the connected database yet.** The repository and database migration histories must first be reconciled, including the existing later-dated migration already applied to the connected project. Confirm the environment boundary (Preview/Production sharing) and migration ordering, then rehearse against a disposable database.
5. PR #62's last successful Database CI for the audited commit passed. Application CI for that commit was still running at the time this register was written. No provider sandbox purchase, live logistics test, notification delivery test, production migration, merge or production deployment is evidenced.

## Migration-history reconciliation detail

A file-name/version comparison was performed against the repository's 86 migration files:

| Environment | Recorded DB migrations | Exact repository version matches | Same migration name, different timestamp | Distinct repository migration names absent from DB history (excluding timestamp mismatches) | DB-only history entries |
|---|---:|---:|---:|---:|---:|
| Connected `commerce-platform` project | 42 | 37 | 5 | 39 | 0 |
| `commerce-migration-rehearsal` project | 53 | 37 | 16 | 33 | 1 |

The connected project’s five timestamp mismatches are:
- `commerce_delivery_rate_rpc_invoker_security`: DB `20261217231535`, repository `20261217061000`.
- `commerce_product_taxonomy`: DB `20261217231538`, repository `20261217110000`.
- `commerce_ai_assist_rate_limit`: DB `20261217231541`, repository `20261217143000`.
- `commerce_storefront_media`: DB `20261217231545`, repository `20261217150000`.
- `commerce_ai_conversation_history`: DB `20261227092117`, repository `20261224180000`.

The rehearsal project contains equivalent-name version drift for those features and additional later migrations, including business operations, accounting, inventory operations and AI catalogue approvals, under different timestamps. It also contains the database-only `rehearsal_validate_restored_constraints` migration.

**Interpretation:** local clean-reset CI proves that the repository's own 86-file migration chain can be applied to a fresh disposable local database. It does not prove that this chain can safely be pushed onto either already-migrated remote project. A direct `db push` could duplicate schema effects, skip expected dependencies or produce an inaccurate migration ledger. Reconcile actual SQL definitions, migration contents and intended environment history before any remote migration operation. Do not resolve mismatches by blindly inserting history rows, renaming existing migrations, or applying only the six customer-growth migrations.

## Live Supabase advisor findings

Read-only Supabase advisors on the connected `commerce-platform` project reported:

- **Security warning:** leaked-password protection is disabled in Supabase Auth. This is a release-security setting to review and enable deliberately. [Supabase guidance](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).
- **Performance information:** 29 foreign keys lack a covering index. Review query patterns and index only where justified; do not create 29 indexes blindly. [Supabase database linter guidance](https://supabase.com/docs/guides/database/database-linter?lint=0001_unindexed_foreign_keys).
- **Performance warning:** `commerce_order_addresses` has two permissive SELECT policies for authenticated users (workspace operators and assigned supplier operators). Review policy consolidation and prove both access cases remain correct before changing policy structure. [Supabase policy guidance](https://supabase.com/docs/guides/database/database-linter?lint=0006_multiple_permissive_policies).
- **Informational:** 21 indexes were reported unused at the time of inspection. Do not drop them on a young/low-traffic database without measuring representative production workload. [Supabase index guidance](https://supabase.com/docs/guides/database/database-linter?lint=0005_unused_index).
- **Health advisor:** no health lints were returned.

No advisor-driven setting, policy, index or schema changes were applied.

## Migration map

| Migration | Intended capability | Connected database state |
|---|---|---|
| `20261226130000_commerce_customer_discovery_growth.sql` | Discovery eligibility/projections, product public slug, reviews, share links, events, attributions and coupons | Not applied |
| `20261226150000_commerce_transactional_notification_outbox.sql` | Consent-aware transactional SMS outbox and worker RPCs | Not applied |
| `20261226160000_commerce_marketing_campaign_drafts.sql` | Merchant campaign drafts and approval state | Not applied |
| `20261226170000_commerce_growth_automation.sql` | Saved carts, recovery jobs, consent and recovery workers | Not applied |
| `20261226171000_commerce_referrals_affiliates.sql` | Referral/affiliate attribution and append-only reward/commission ledgers | Not applied |
| `20261226172000_commerce_discovery_optimisation.sql` | Weighted search, deterministic recommendations and optional feed records | Not applied |

## Requirement register

| Requirement ID | Priority | Capability | Existing state | Implementation references | Automated tests / evidence | Status and blocker |
|---|---|---|---|---|---|---|
| DISC-001 | P0 | Public marketplace home | Extend | `src/app/discover/page.tsx`; discovery RPCs in migration 20261226130000 | `tests/e2e/public.spec.ts` no-results state; `supabase/tests/customer_discovery_growth.sql` | **Partial.** Public page and real-data projections exist in PR; connected database lacks the migration. No full seeded-catalogue browser assertion yet. |
| DISC-002 | P0 | Store discovery and merchant opt-in | Extend | `src/app/(merchant)/marketing/page.tsx`; store discovery actions; `get_commerce_discovery_stores`; `set_commerce_store_discovery_opt_in` | `supabase/tests/customer_discovery_growth.sql` visibility and cross-workspace checks | **Partial.** SQL and dashboard code exist; live schema and end-to-end opt-in journey are not verified. |
| DISC-003 | P0 | Controlled categories, aliases and category pages | Extend | `src/app/categories/[categorySlug]/page.tsx`; discovery category RPC; existing product taxonomy | `supabase/tests/customer_discovery_growth.sql`; `supabase/tests/discovery_optimisation_phase4.sql` | **Partial.** Category read/navigation exists; full parent/child, alias and merchant mapping acceptance is not demonstrated, and feature migration is not live. |
| DISC-004 | P0 | City/state/delivery-area relevance | Reuse existing shipping origins and delivery rates | `src/app/discover/page.tsx`, `src/app/categories/[categorySlug]/page.tsx`; `get_commerce_discovery_by_location`, `get_commerce_discovery_stores_by_location`; migration `20261228100000_commerce_discovery_location_filters.sql` | `supabase/tests/customer_discovery_growth.sql` checks dispatch-city match, state-rate match, independent mismatches, inactive-zone exclusion and street-address non-disclosure; `tests/e2e/public.spec.ts` checks filter controls and query persistence | **Partial — implementation added, CI pending.** City means the merchant's active configured dispatch city (store-specific origin, otherwise active workspace default); state means an active merchant-configured delivery-rate zone. No IP/device location inference and no unsupported distance/radius claim. Remote schema is not applied. |
| SRCH-001 | P0 | Product search | Extend | `src/app/discover/page.tsx`; `commerce_private.search_commerce_discovery`; `get_commerce_discovery` | `supabase/tests/discovery_optimisation_phase4.sql` | **Partial.** Weighted search function and query UI exist in PR; typo-tolerance and end-to-end search behaviour require further verification and live migration. |
| SRCH-002 | P1 | Filters and sorting | Extend | `src/app/discover/page.tsx`; location-aware discovery RPCs; existing category and sort RPCs | Discovery SQL regression and public Discover browser tests; price/availability/merchant filter tests still absent | **Partial.** Category, sort, merchant search, dispatch city and delivery-state filters are present. Price-range and explicit availability filters remain unimplemented; location acceptance is pending CI. |
| STR-001 | P0 | Public store profile | Reuse/extend | `src/app/s/[workspaceSlug]/[storeSlug]/page.tsx`; `getPublicStorefrontCatalog`; storefront renderer | Existing `tests/e2e/merchant-lifecycle.spec.ts` storefront coverage | **Partial.** Existing public storefront reused; discovery-to-store-to-purchase browser path remains unverified. |
| STR-002 | P0 | Store delivery, returns and cancellation policies | Reuse/extend required | Existing storefront theme/page content and public store route | No complete policy-presence/missing-policy acceptance evidence found | **Partial.** Storefront foundation exists; explicit distinction between missing and merchant-defined policies needs verification. |
| PRD-001 | P0 | Public product detail page | Extend | `src/app/p/[workspaceSlug]/[storeSlug]/[productSlug]/page.tsx`; `get_commerce_public_product`; storefront product actions | `supabase/tests/customer_discovery_growth.sql` public projection checks | **Partial.** Product route, metadata, variants, recommendations and review display exist in PR; full accessible gallery, delivery/policy/review purchase journey not verified; migration absent live. |
| PRD-002 | P0 | Price integrity | Reuse/extend | `src/app/api/storefront/checkout/route.ts`; server-side coupon preview/reservation; existing order-creation RPC | SQL coupon price calculation and order path tests; Application CI build/type/unit checks | **Partial.** Server recomputation is implemented in the reviewed checkout path. Need tampered-price/quantity/discount browser and transaction acceptance against disposable DB. |
| PRD-003 | P1 | Deterministic product recommendations | Extend | `get_commerce_product_recommendations`; `src/app/p/[workspaceSlug]/[storeSlug]/[productSlug]/page.tsx` | `supabase/tests/discovery_optimisation_phase4.sql` | **Partial.** Same-store/category/tag recommendations implemented; no claim of personalised AI ranking. Feature migration not live. |
| CART-001 | P0 | Exactly one merchant per cart | Reuse/extend | `src/app/(storefront)/storefront-client.tsx`; existing store-scoped cart | Existing merchant lifecycle storefront/cart test; no explicit cross-store cart rejection test found | **Partial.** Storefront cart is store-scoped; explicit customer-facing finish-or-clear flow and cross-store adversarial test remain to be proven. |
| CART-002 | P0 | Cart revalidation | Extend | `src/app/(storefront)/storefront-client.tsx`; `src/app/api/storefront/checkout/route.ts`; existing order RPC | Existing checkout SQL coverage; no complete stale-cart browser journey found | **Partial.** Checkout server validation exists; revalidation on cart view/update and explanatory stale-item states need acceptance evidence. |
| CHK-001 | P0 | Guest checkout | Reuse/extend | `src/app/(storefront)/storefront-client.tsx`; `src/app/api/storefront/checkout/route.ts`; existing guest order status | `tests/e2e/public.spec.ts` verifies fail-closed configuration; merchant lifecycle verifies checkout failure state | **Partial.** Guest checkout code exists; successful isolated sandbox purchase with optional account creation and secure guest handoff is not evidenced. |
| CHK-002 | P0 | Delivery quote and selection | Reuse | Existing Shipbubble quote/booking and shipping quote RPCs; checkout shipping-quote handoff | Existing merchant lifecycle delivery-gated checkout; no current-provider sandbox quote/booking proof | **Partial.** Existing delivery subsystem is reused. Quote-expiry, unavailability, persisted fee and exception handling need customer-path acceptance. |
| CHK-003 | P0 | Paystack and Flutterwave payment initiation | Reuse | `src/app/api/storefront/checkout/route.ts`; `src/lib/payments/service`; existing provider config and verification modules | Public suite checks unsigned webhook rejection and fail-closed checkout; no successful provider sandbox transaction evidence | **Partial.** Existing payment stack is reused and checkout fails closed when worker/config is not verified. No real sandbox purchase verified. |
| CHK-004 | P0 | Atomic order creation and stock reservation | Reuse/extend | `create_guest_commerce_order_with_shipping_quote_v2`; existing inventory/order/payment-attempt records; coupon reservation functions | Existing SQL regression and backup/restore smoke; `supabase/tests/coupon_reservation_concurrency.sh` covers coupon concurrency, not full purchase concurrency | **Partial.** Existing atomic order foundation reused. Need explicit last-unit race, order idempotency, reservation expiry/release and duplicate checkout tests for this exact journey. |
| ORD-001 | P0 | Persisted order confirmation | Reuse | Existing order status/payment verification and `src/app/order-status/[publicToken]/page.tsx` | Public suite checks malformed status token only | **Partial.** UI uses persisted status; successful verified-payment confirmation browser test not evidenced. |
| ORD-002 | P0 | Secure authenticated/guest order access | Reuse/extend | Existing guest public-token flow; existing Commerce auth/customer structures | `tests/e2e/public.spec.ts` malformed token test; no Customer A/B valid-token privacy test found | **Partial.** Guest capability route exists. Full authenticated customer ownership and guest-token entropy/expiry/privacy tests still required. |
| ORD-003 | P0 | Customer order and delivery tracking | Reuse/extend | `src/app/order-status/[publicToken]/page.tsx`; existing shipments/events and tracking integration | Existing fulfilment SQL/merchant tests; no complete customer tracking exception journey found | **Partial.** Existing shipment/tracking foundation reused; customer timeline, provider updates, exceptions and support links need browser proof. |
| ORD-004 | P1 | Customer profile, order history, addresses and privacy controls | Missing/extend required | Existing `commerce_customers` is merchant CRM; no distinct full customer-account surface verified in audited files | No account history/address lifecycle browser suite found | **Not evidenced.** Do not treat merchant CRM customer records as platform customer accounts. |
| REV-001 | P1 | Verified-purchase reviews and moderation | Extend | `commerce_product_reviews`; `submit_guest_commerce_product_review`; `src/app/api/storefront/reviews/route.ts`; review UI/actions | `supabase/tests/customer_discovery_growth.sql` review eligibility/privacy assertions | **Partial.** Database and API logic exist in PR; eligible delivered-order browser submission, duplicate/self-dealing and moderation journey are not verified; migration absent live. |
| TRU-001 | P0 | Merchant trust state and evidence-backed verification | Missing/extend required | Existing merchant/business identity; trust workflow not established by reviewed customer-growth branch | No verification criteria, expiry/revocation or badge-evidence acceptance suite found | **Not evidenced.** Do not display a verified badge until documented review evidence, expiry, revocation and audit trail exist. |
| SUP-001 | P1 | Customer help and disputes | Missing/extend required | Existing merchant contact and order references; dedicated dispute/case workflow not verified | No case ownership/status/escalation integration test found | **Not evidenced.** Implement case intake, order reference, owner, state and audit trail before claiming support/disputes operational. |
| GRO-001 | P0 | Durable store/product/collection share links | Extend | `commerce_store_share_links`; `src/app/actions/marketing.ts`; `src/app/go/[token]/route.ts` | `supabase/tests/customer_discovery_growth.sql` share-link resolution | **Partial.** Store/product tracked links exist; collection links and URL stability after title/image change need explicit verification. |
| GRO-002 | P0 | Native share, copy, WhatsApp and QR | Extend | `src/components/marketing/share-actions.tsx`; share redirect route | Share-link resolution SQL; no device share/QR browser acceptance found | **Partial.** Web sharing/copy/WhatsApp actions exist; Android/iOS native share and QR scan-to-purchase need device/browser proof. |
| GRO-003 | P1 | Campaign parameters and attribution capture | Extend | Share-link fields; storefront campaign/referral parameter preservation; `commerce_order_attributions` | `supabase/tests/customer_discovery_growth.sql`; checkout attribution path | **Partial.** source/medium/campaign/content path exists; full navigation-to-paid-order acceptance is missing. |
| GRO-004 | P1 | Merchant growth analytics | Extend | `src/app/(merchant)/marketing/page.tsx`; `get_commerce_marketing_summary` | SQL aggregate implementation; no dashboard-to-canonical-ledger reconciliation test found | **Partial.** 30-day aggregate dashboard is implemented; required date filtering, all metric definitions and reconciled conversion/revenue evidence need verification. |
| GRO-005 | P1 | Coupon creation and management | Extend | `commerce_coupons`; `src/app/actions/marketing.ts`; marketing dashboard | `supabase/tests/customer_discovery_growth.sql`; campaign/marketing SQL tests | **Partial.** Fixed/percentage and scope/usage concepts exist; complete combinations of customer eligibility, minimum basket, schedule, stacking and staff permissions need tests. |
| GRO-006 | P1 | Atomic coupon validation/reservation/redemption | Extend | `preview_commerce_coupon`; `reserve_commerce_coupon`; release/attach/payment transition functions; coupon preview API | `supabase/tests/coupon_reservation_concurrency.sh`; `supabase/tests/customer_discovery_growth.sql` | **Partial.** SQL tests passed in Database CI on audited commit; live migration and full concurrent checkout/redemption test still required. |
| GRO-007 | P2 | Consent-aware abandoned-cart recovery | Extend | `commerce_growth_cart_sessions` and recovery jobs; `src/app/api/growth/cart-sessions/*`; `src/app/api/cron/commerce-growth-recovery/route.ts` | `supabase/tests/growth_automation_phase3.sql`; malformed-token/consent public E2E tests | **Partial.** Opt-in and suppression logic exists; actual approved email/SMS provider delivery and duplicate/retry/dead-letter observation remain unverified. |
| GRO-008 | P2 | Referral codes and rewards | Extend | `commerce_referral_codes`, attribution and reward tables; `src/app/api/growth/referral-codes/route.ts`; `src/app/r/[code]/route.ts` | `supabase/tests/referrals_affiliates_phase3.sql` | **Partial.** Code/ledger foundations exist; real customer referral flow, self/circular/duplicate abuse cases and settlement reconciliation need broader evidence. |
| GRO-009 | P2 | Affiliate tracking and commission ledger | Extend | `commerce_affiliates`, commission and append-only ledger tables; paid-order trigger and reconciliation RPC | `supabase/tests/referrals_affiliates_phase3.sql` | **Partial.** Commission/ledger logic and manual external-reference settlement exist in PR; refund/return/fraud reversal and payout approval end-to-end reconciliation is not verified. |
| GRO-010 | P1 | Campaign drafts and approval | Extend | `commerce_marketing_campaign_drafts`; `src/app/actions/marketing-campaigns.ts`; marketing dashboard | `supabase/tests/marketing_campaigns.sql` | **Partial.** Persisted drafts and approval state exist; authorized publisher/financial permission and actual publish boundary need adversarial acceptance. |
| GRO-011 | P1 | AI campaign assistant | Extend | `src/app/api/growth/campaign-assist/route.ts`; `src/components/marketing/campaign-copy-assistant.tsx` | Public E2E invalid-input test; no configured Groq live test evidenced | **Partial.** Draft-only assistant boundary exists; provider key/model configuration, factual output checks and approved-action workflow require verification. |
| GRO-012 | P2 | Product feed export | Extend/optional | `src/app/feeds/google-merchant/[workspaceSlug]/[storeSlug]/route.ts`; feed records RPC | `supabase/tests/discovery_optimisation_phase4.sql`; public malformed-path E2E | **Partial.** Optional NG/NGN feed exists and is disabled unless enabled; Merchant Center/channel eligibility and feed validation with live eligible catalogue remain external gates. |
| GRO-013 | P1 | Direct/tagged/inferred attribution transparency | Extend | `commerce_order_attributions`; `get_commerce_marketing_summary`; implementation documentation | Attribution SQL tests and dashboard code | **Partial.** Direct and tagged attribution are documented; inferred attribution classification is not evidenced. Model/window/version and dashboard explanations need complete acceptance. |
| GRO-014 | P1 | Growth permission boundaries | Extend | `src/app/(merchant)/marketing/page.tsx` role gates; growth actions and campaign approval RPCs | Campaign draft RLS/approval SQL test; no complete role matrix browser suite found | **Partial.** Owner/admin/manager checks exist for parts of dashboard. Draft, analysis, campaign publish, messaging configuration and financial permissions need an explicit tested role matrix. |

## Acceptance scenario register

| Scenario | Required proof | Current test/evidence | Status |
|---|---|---|---|
| 1. Public eligibility | Hidden, suspended, unpublished and restricted products rejected by search, direct URL, APIs, sitemap and cache | Discovery SQL tests cover eligibility/projection; PR public RPCs; feature migration absent from connected DB; no cache invalidation end-to-end test | **Partial** |
| 2. Tenant isolation | Merchant A cannot access Merchant B's products, customers, coupons, orders or analytics | Existing merchant-lifecycle cross-merchant test; discovery SQL includes workspace boundary assertions; new growth schema not live | **Partial** |
| 3. Cart isolation | Cross-merchant cart rejected and customer gets finish/clear choice | Existing store-scoped cart; no explicit different-store cart E2E test | **Partial** |
| 4. Price integrity | Altered browser prices/totals/discounts/quantities have no effect | Server-side checkout recomputation and coupon RPC; no full tampered-request successful checkout acceptance | **Partial** |
| 5. Inventory conservation | Last-unit concurrent checkouts cannot both reserve; expiry/failure releases inventory | Existing inventory/order reservation foundation and SQL suite; no purchase last-unit race test evidenced for this flow | **Partial** |
| 6. Payment verification | Redirect/forged callback cannot mark paid; verified matching provider transaction required | Existing payment verifier and unsigned-webhook rejection tests; no real Paystack/Flutterwave sandbox transaction | **Partial** |
| 7. Idempotency | Repeated checkout/webhook cannot duplicate orders, payments, coupon redemption or notifications | Coupon replay/concurrency SQL; existing provider webhook queue; end-to-end repeated checkout/webhook matrix absent | **Partial** |
| 8. Guest privacy | Order reference alone exposes no PII; valid token is bound, high entropy, expiring/one-time | Malformed token test and existing public-token route; valid-token Customer A/B access tests absent | **Partial** |
| 9. Delivery accuracy | No invented fee/ETA; quote expiry, booking errors and exceptions recover correctly | Existing shipping quote/booking system and fail-safe checkout test; provider sandbox scenario suite absent | **Partial** |
| 10. Coupon correctness | Expired/exhausted/out-of-scope coupons rejected and concurrency limit held | SQL validation, idempotent reservation and concurrency script; Database CI passed on audited commit; live migration absent | **Partial** |
| 11. Attribution | Campaign survives navigation and paid order attribution uses documented model | Share-link and attribution SQL functions; no full browser paid-order funnel | **Partial** |
| 12. Review integrity | Eligible delivered purchase only; one review per item; moderation | Review SQL eligibility tests; no full browser review workflow | **Partial** |
| 13. Accessibility | Keyboard and screen-reader purchase flow | Existing basic accessibility/label checks in merchant E2E; customer checkout screen-reader acceptance absent | **Not verified** |
| 14. Performance | Mobile LCP <= 2.5 seconds at p75 under representative measurement | Existing page-load smoke checks do not establish p75 LCP | **Not verified** |
| 15. Analytics reconciliation | Paid orders/refunds dashboard reconcile to canonical orders/payment records | Aggregate RPC/dashboard exists; reconciliation test not evidenced | **Not verified** |
| 16. Operational readiness | Alerts verified for payment, webhook, inventory, booking, notification and checkout failures | Existing scheduled workers/workflows; alert firing, provider delivery, backlog and dead-letter drills not evidenced | **Not verified** |

## Pull-request dependency graph

- PR #61 (merchant workspace/navigation) is draft and based on `main`.
- PR #62 (customer discovery and merchant growth) is also based directly on `main`; it does not include PR #61's branch changes.
- PR #65 (merchant-owned storefront imagery) is draft and based on PR #61's feature branch, not `main`.
- Consequently, PR #65 is stacked work and must not be merged independently. The final integration sequence must reconcile PR #61, PR #62 and PR #65 against the actual current base, resolve overlapping routes/migrations, then rerun CI on the resulting exact candidate commit.

## CI and deployment evidence

| Evidence type | Result at audited commit |
|---|---|
| Application lint, typecheck, unit tests and build | Passed in prior run before browser-only failure; rerun on `c4080a9` was still in progress at register creation |
| Database CI | **Passed** on `c4080a9` (run #1215) |
| Browser acceptance | Prior run had 65 passed, 8 skipped and 1 failed because the test assumed the seeded catalogue was empty; test was corrected to use a unique no-match query. Rerun pending. |
| PR #65 Application CI / Database CI | Both passed on its recorded head; PR remains draft and is stacked on a merchant-experience branch |
| Preview deployment | No verified Preview deployment of the exact audited commit recorded here |
| Production migration | Not performed |
| Production release | Not performed |

## External dependencies and next release blockers

- Reconcile the connected database's actual migration history against repository migrations and the stacked PR chain. Rehearse all missing migrations on a disposable database before any shared-database action.
- Do not test payments against a Preview environment that shares the production Commerce database. Use an isolated database and test provider credentials.
- Termii SMS sender ID approval is outstanding; provider-accepted/handset delivery has not been demonstrated.
- Resend sender/domain verification and official WhatsApp Business Platform setup are not evidenced. Do not claim transactional email or official WhatsApp delivery.
- Paystack/Flutterwave sandbox success, failure, duplicate, delayed, amount-mismatch and environment-mismatch cases remain to be verified.
- Logistics quote, booking, tracking, retries and exception cases need isolated partner sandbox evidence.
- Customer-account order history/addresses, verified merchant trust and customer dispute/case management are not yet evidenced as complete.
- Merge/release must remain blocked until Application CI on the final candidate commit passes, all required browser and security scenarios pass, migration reconciliation is approved, external integration gates are satisfied or explicitly excluded from the pilot, and production release receives separate approval.

## Update protocol

For every requirement row, update the implementation references, migration, automated tests, acceptance evidence, status and blocker only after examining the actual changed code and test result. Keep the current environment snapshot dated. Never promote `Partial` or `Not evidenced` to `Implemented` based on a page render, mocked response, CI build alone or migration file existing in Git.


## 2026-12-28 implementation update — discovery location relevance

- Added additive migration `20261228100000_commerce_discovery_location_filters.sql`; it adds location-aware public projections without changing the existing discovery RPC contract.
- Product and store discovery now filter server-side against the merchant's active dispatch origin and active per-store Nigerian delivery-rate zones. A store-specific active origin takes precedence; an active workspace-default origin is used only when no active store-specific origin exists.
- The public projection returns no address fields. The filter does not use a customer's IP address, device coordinates or inferred home address.
- Added partial indexes for active merchant-origin city matching and active delivery-rate state matching.
- Added SQL regression coverage for matching and non-matching city/state, inactive delivery zones and pickup street-address privacy. Added a Playwright check for form values and query persistence.
- The latest recorded head at this update is being validated by Application CI and Database CI. This update does not mean the migration has been applied to the connected Supabase project or that a Preview/Production browser journey has run.
