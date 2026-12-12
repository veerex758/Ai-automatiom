# Commerce Platform — source-of-truth register

**Evidence snapshot:** 12 December 2026  
**Purpose:** Record verified project identity and connected-resource selection. Unknowns are deliberately left unknown. Secret values and full infrastructure identifiers are excluded.

## Product and repository register

| Item | Current value | Evidence/source | Confidence / disposition |
|---|---|---|---|
| Canonical product name | Commerce Platform | Feature-branch `package.json`, README and project scope | HIGH — confirmed |
| Product purpose | Multi-tenant commerce workspace for merchants, social sellers, SMEs and retailers; Nigeria is the first stated market | Feature-branch README and `docs/commerce/project-scope.md` | HIGH — exact launch regions remain unknown |
| Repository | `veerex758/Ai-automatiom` | GitHub repository metadata, package manifest on feature branch, PR #1 and Vercel Git link | HIGH — exact spelling confirmed |
| Repository default branch | `main` | GitHub repository metadata | HIGH |
| Default-branch baseline | Initial commit `668dea7f9e5d9b6ed41cb77326067fed6dd923bf`; README on this branch is stale and describes AI automation | GitHub commit and main-branch README | HIGH |
| Commerce implementation branch | `feat/commerce-foundation` | Feature branch files and open PR #1 | HIGH |
| Commerce implementation merge head after PR #14 | `66d495bc174f44bfefa546a2dd4f26bfc0731b7a` | PR #14 merge commit; subsequent commits on the feature branch are documentation evidence updates only | HIGH |
| Integration PR | PR #1, draft, from `feat/commerce-foundation` to `main` | GitHub PR #1 | HIGH — not merged to main |
| Related engineering PRs | PRs #6, #7, #8, #9, #11, #12, #13 and #14 merged into the Commerce feature branch. PR #12: `3322b63241c28d01dabb818a4f7d9a73b4d7e195`; PR #13: `ac5d0df854bb22b78eae4628d70b56dd8471a5ce`; PR #14: `66d495bc174f44bfefa546a2dd4f26bfc0731b7a` | GitHub PR and merge records; latest PR #14 CI passed (`48942457131`, `48942457141`) | HIGH |
| Application stack | Next.js 15 App Router, React 19, TypeScript, Supabase Auth/PostgreSQL, PGMQ, Supabase Edge Function, Vitest and Playwright | Feature-branch package manifest and architecture inventory | HIGH |
| Core personas | Merchant owner, admin, manager, staff, customer/guest buyer; cashier, fulfilment, support and platform-admin roles are not complete | Project scope and database role implementation | HIGH |

## Connected infrastructure register

| Item | Current value | Evidence/source | Confidence / disposition |
|---|---|---|---|
| Commerce Vercel project | `automation` in team `Victor` | Vercel project metadata and Git deployment context | HIGH — linked to this repository |
| Vercel Git repository | `veerex758/Ai-automatiom` | Vercel Git deployment context | HIGH |
| Vercel framework metadata | `framework: null` despite the repository using Next.js 15 | Current Vercel project metadata read | HIGH — confirm project framework/root/build settings before release |
| Vercel plan | Hobby | Vercel team metadata | HIGH |
| Vercel deployments observed | One READY Production deployment; built from `main` initial commit `668dea7f9e5d9b6ed41cb77326067fed6dd923bf` | Vercel deployment history | HIGH — no deployment was triggered during this work |
| Vercel domains | Default `*.vercel.app` project/deployment domains; no Commerce custom domain verified | Vercel project metadata | HIGH for listed defaults; custom domain remains UNKNOWN |
| Vercel SSO | Deployment protection enabled for deployments except custom domains | Vercel project metadata | HIGH — must be reviewed before public launch |
| Automatic Git deployments | Repository `vercel.json` sets `git.deploymentEnabled: false`; Preview deployments are documented as disabled | Feature-branch configuration and runbook | HIGH for repo config; current project-level Preview toggle was not independently read |
| Production release control | Manual GitHub workflow only; checks repository owner, `main`, exact approval phrase and required environment variables | `.github/workflows/production-release.yml` | HIGH — no workflow dispatch or deployment performed |
| Victor Supabase organization | Organization named `Victor` | Supabase organization listing | HIGH |
| Project listed in Victor organization | `supabase-bistre-mirror`, ACTIVE_HEALTHY | Supabase project listing and PR #1 architecture/database notes | HIGH |
| Victor project ownership/isolation | Shared with ProofPort, including Commerce-prefixed database objects and shared Auth references | Existing Commerce PR #1 description and feature-branch architecture docs | HIGH — explicitly NOT an approved Commerce database |
| Other connected Supabase project named Commerce | `commerce-platform` in the separate email-named organization; status INACTIVE | Supabase project metadata | HIGH — outside the requested Victor organization; not restored or connected |
| Other project's migration ledger | Read attempt failed due connection timeout while project was inactive | Supabase migration-list request | UNKNOWN — no inference about its schema or suitability |
| Aivanta Supabase | `aivanta-staging` in the other connected organization | Supabase project listing | HIGH — excluded; not used or modified |
| Aivanta Vercel | `ai-automation`, linked to the different repository `veerex758/Ai-automation` | Vercel Git deployment context | HIGH — excluded; not used or modified |
| Commerce Auth instance | No dedicated Commerce Auth instance is configured; the available active Victor project is shared with ProofPort | Existing Commerce PR and architecture record; no user/Auth data queried | HIGH for shared-project conflict; dedicated target UNKNOWN |
| Storage buckets | No approved Commerce Storage project/bucket inventory available | No isolated Commerce project to inspect | UNKNOWN |
| Database host identifier | Victor host is redacted in this register; it belongs to the shared ProofPort project | Supabase project metadata | HIGH — never use for Commerce writes |
| Migration ledger for isolated Commerce | No active, approved isolated project available for inspection | Supabase account/project evidence | UNKNOWN / BLOCKED |

## Environment matrix

| Environment | Code/source | Supabase target | Provider mode | Status |
|---|---|---|---|---|
| Local development | `feat/commerce-foundation`; variable names documented in `.env.example` | Must be a disposable local Supabase stack or dedicated Commerce project; no shared ProofPort connection | Provider sandbox only after credentials are supplied | Configuration not verified in this session |
| GitHub CI | Pull-request commit; isolated local Supabase started by Database CI | Ephemeral local Supabase/Postgres | No external live provider requests in the passing CI suites | Verified CI path |
| Vercel Preview | No Preview release authorized; Preview deployment is documented disabled | No isolated Commerce target configured | UNKNOWN | Not enabled/verified for Commerce use |
| Vercel Production | Project `automation`; existing production deployment is the initial `main` commit | Commerce project reference, URL and publishable key are explicitly empty | Paystack/Flutterwave production variable names not present in the returned inventory | BLOCKED; no new deployment |
| Aivanta environments | Separate repository/project | Separate Aivanta Supabase project | Out of Commerce scope | DO NOT reuse |

## Environment-variable inventory

Values are intentionally not displayed.

- **Explicitly empty in Vercel Production:** `COMMERCE_SUPABASE_PROJECT_REF`, `NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_COMMERCE_SUPABASE_URL`.
- **Not present in the returned Commerce project variable-name inventory:** `COMMERCE_SUPABASE_SECRET_KEY`, `PAYSTACK_SECRET_KEY`, `PAYSTACK_WEBHOOK_SECRETS`, `FLUTTERWAVE_SECRET_KEY`, `FLUTTERWAVE_WEBHOOK_SECRET_HASH`, `NEXT_PUBLIC_SITE_URL`.
- Generic Supabase integration variable names are present in Vercel, but their values were not decrypted or inspected and they must not be assumed to belong to Commerce.
- `.env.example` documents the Commerce-specific names. It does not prove any local, Preview or Production value is configured.

## External integrations

| Integration | Code/configuration evidence | Live/sandbox evidence |
|---|---|---|
| Paystack | Server initialization, signature validation, provider verification and durable event intake exist in the feature branch | No sandbox or live transaction executed; credentials/webhook setup unavailable |
| Flutterwave | Server initialization, `verif-hash` validation, provider verification and durable event intake exist | No sandbox or live transaction executed; credentials/webhook setup unavailable |
| WhatsApp | Staff-assisted order capture and prefilled manual chat handoff exist | Official WhatsApp Business Platform/Cloud API is not configured |
| Notifications/email/SMS | No delivery provider verified as configured | UNKNOWN / not complete |
| Shipping/tax | No provider or policy configuration verified; current MVP excludes shipping rates and tax | UNKNOWN / out of current MVP |

## Decisions and blockers retained

1. Do not apply Commerce migrations, test fixtures or application writes to the ProofPort-shared Victor project.
2. Do not use the inactive `commerce-platform` project in the other Supabase organization without the user explicitly changing the Victor-organization requirement and approving its restoration/inspection.
3. Do not use Aivanta's Supabase or Vercel resources.
4. A dedicated active Commerce Supabase project in Victor, with separate Auth, Storage, database and secrets, is required before migration application, worker deployment, real provider setup or customer-data acceptance.
5. The launch-region/city list, tax, shipping/delivery prices, pickup, KYC, refunds/cancellations, stock reservation expiry, POS cash/register policy, WhatsApp identity/consent and privacy-retention decisions remain UNKNOWN until supported by requirements or approved by the product owner.
6. No production release is authorized. The release decision remains **NO-GO** until all Stage 29 gates are proven and the exact Stage 30 deployment approval is supplied.
