## Current infrastructure addendum — 15 December 2026

- Active Victor `commerce-platform` (`ooflgfianrnbgtrnispu`) is the dedicated Commerce Supabase project and the only active dedicated Commerce project found in Victor. It is ACTIVE_HEALTHY and currently wired to the Vercel Preview environment.
- Vercel Production's Commerce URL, publishable key and project-ref variables are unset. The project brief requires use of an existing Victor project and says not to create a new project as a shortcut. Whether the current dedicated Commerce project can serve both Preview and Production requires explicit owner approval; do not assume or silently repoint Production.
- The manual Production release workflow now requires `APPROVED_COMMERCE_PRODUCTION_SUPABASE_PROJECT_REF` from the protected GitHub Production environment, exact-matches it against the Vercel Production ref/URL, and blocks known ProofPort/Bistre, Aivanta staging and inactive other-account Commerce refs.
- The Bistre mirror remains shared with ProofPort, Aivanta staging remains separate, and the inactive Commerce project in the other account remains excluded.

# Commerce Platform — source-of-truth register

**Evidence snapshot:** 13 December 2026  
**Purpose:** Record verified project identity and connected-resource selection. Unknowns are deliberately left unknown. Secret values and full infrastructure identifiers are excluded.

## Product and repository register

| Item | Current value | Evidence/source | Confidence / disposition |
|---|---|---|---|
| Canonical product name | Commerce Platform | Feature-branch `package.json`, README and project scope | HIGH — confirmed |
| Product purpose | Multi-tenant commerce workspace for merchants, social sellers, SMEs and retailers; Nigeria is the first stated market | Feature-branch README and `docs/commerce/project-scope.md` | HIGH — exact launch regions remain unknown |
| Repository | `veerex758/Ai-automatiom` | GitHub repository metadata, package manifest on feature branch, PR #1 and Vercel Git link | HIGH — exact spelling confirmed |
| Repository default branch | `main` | GitHub repository metadata | HIGH |
| Repository visibility | Public | GitHub repository metadata read on 13 December 2026 | HIGH — current tree path scan found `.env.example` but no `.env`, private-key or credential-file path; full file-content and git-history secret scanning remain unverified |
| Default-branch baseline | Initial commit `668dea7f9e5d9b6ed41cb77326067fed6dd923bf`; README on this branch is stale and describes AI automation | GitHub commit and main-branch README | HIGH |
| Commerce implementation branch | `feat/commerce-foundation` | Feature branch files and open PR #1 | HIGH |
| Commerce feature integration commit after PR #23 | `4d0d43789cffd8479e576e6163ed107991b569aa` | PR #20 tenant isolation, PR #21 live-infrastructure documentation, and PR #23 secure merchant invitations are integrated; subsequent commits on this branch update documentation only | HIGH |
| Integration PR | PR #1, draft, from `feat/commerce-foundation` to `main` | GitHub PR #1 | HIGH — not merged to main |
| Related engineering PRs | PRs #6–#21 except #10, plus PR #23, are merged into `feat/commerce-foundation`. PR #20 added two-tenant isolation tests; PR #21 merged live-infrastructure evidence; PR #23 added secure merchant invitations as merge commit `4d0d43789cffd8479e576e6163ed107991b569aa`. Stale PR #22 was closed unmerged. | PR #20 Application CI `49131525288` / Database CI `49131525323`; PR #21 Application CI `49132236983` / Database CI `49132237024`; PR #23 Application CI `49135837136` / Database CI `49135837172` passed; post-merge Application CI `49136250498` / Database CI `49136250502` also passed on merge commit `4d0d43789cffd8479e576e6163ed107991b569aa` | HIGH |
| Application stack | Next.js 15 App Router, React 19, TypeScript, Supabase Auth/PostgreSQL, PGMQ, Supabase Edge Function, Vitest 4.1.12, Vite 7.3.8 and Playwright; lockfile resolves Next 15.5.29 and PostCSS 8.5.35 | Feature-branch package manifest/lockfile after PR #19 | HIGH |
| Core personas | Merchant owner, admin, manager, staff, customer/guest buyer; cashier, fulfilment, support and platform-admin roles are not complete | Project scope and database role implementation | HIGH |

## Connected infrastructure register

| Item | Current value | Evidence/source | Confidence / disposition |
|---|---|---|---|
| Commerce Vercel project | `automation` in team `Victor` | Vercel project metadata and Git deployment context | HIGH — linked to this repository |
| Vercel Git repository | `veerex758/Ai-automatiom` | Vercel Git deployment context | HIGH |
| Vercel framework metadata | `framework: null` despite the repository using Next.js 15 | Current Vercel project metadata read after team access was granted | HIGH — set/verify project framework, root and build settings before release |
| Vercel plan | Hobby | Vercel team metadata | HIGH |
| Vercel deployments observed | One READY Production deployment; built from `main` initial commit `668dea7f9e5d9b6ed41cb77326067fed6dd923bf` | Vercel deployment history read 13 December 2026 | HIGH — not the Commerce feature branch; no deployment was triggered during this work |
| Vercel domains | Default `*.vercel.app` project/deployment domains; no Commerce custom domain verified | Vercel project metadata | HIGH for listed defaults; custom domain remains UNKNOWN |
| Vercel SSO | Deployment protection enabled for deployments except custom domains | Vercel project metadata read 13 December 2026 | HIGH — custom domains are excluded and require review before public launch |
| Automatic Git deployments | Repository `vercel.json` sets `git.deploymentEnabled: false`; Preview deployments are documented as disabled | Feature-branch config; Vercel project read did not expose `previewDeploymentsDisabled` | HIGH for repository Git deploy control; project-level Preview toggle remains unverified |
| Production release control | Manual GitHub workflow only; checks repository owner, `main`, exact approval phrase and required environment variables; runs `npm audit --audit-level=high` before release | `.github/workflows/production-release.yml` after PR #19 | HIGH — no workflow dispatch or deployment performed |
| Victor Supabase organization | Organization named `Victor` | Supabase organization listing | HIGH |
| Project listed in Victor organization | `supabase-bistre-mirror`, ACTIVE_HEALTHY | Supabase project listing and PR #1 architecture/database notes | HIGH |
| Victor project ownership/isolation | Shared with ProofPort, including Commerce-prefixed database objects and shared Auth references | Existing Commerce PR #1 description and feature-branch architecture docs | HIGH — explicitly NOT an approved Commerce database |
| Dedicated Commerce Supabase project | `commerce-platform`, ACTIVE_HEALTHY in Victor, region `ap-south-1`; project reference omitted from this public register | Supabase project metadata and user-authorized creation, 13 December 2026 | HIGH — separate project/Auth/Storage from ProofPort and Aivanta |
| Dedicated Commerce database state | Live target remains at 25 baseline migrations; 16 Commerce public tables have RLS enabled and 32 policies are registered; private `commerce-product-media` bucket; PGMQ main and DLQ queues; cash-tender fields/constraint and invoker-wrapper hardening. Feature branch now contains migration 26 for workspace invitations. | Read-only Supabase migration ledger, schema/policy/queue queries, Storage bucket query and security/health advisors, 13 December 2026; migration 26 replayed only in disposable Database CI | HIGH — live project remains empty and unchanged; invitation migration not applied live |
| Other connected Supabase project named Commerce | `commerce-platform` in the separate email-named organization; status INACTIVE | Supabase project metadata | HIGH — outside Victor; not restored or connected |
| Other project's migration ledger | Read attempt failed due connection timeout while project was inactive | Supabase migration-list request | UNKNOWN — no inference about its schema or suitability |
| Aivanta Supabase | `aivanta-staging` in the other connected organization | Supabase project listing | HIGH — excluded; not used or modified |
| Aivanta Vercel | `ai-automation`, linked to the different repository `veerex758/Ai-automation` | Vercel Git deployment context | HIGH — excluded; not used or modified |
| Commerce Auth instance | Dedicated Auth instance is provided by the new `commerce-platform` project; no users have been provisioned | New project identity and zero-row `auth.users` read | HIGH — separate from the ProofPort-shared project |
| Storage buckets | Private `commerce-product-media` bucket exists; public access is disabled; 4 MiB limit and PNG/JPEG/WebP MIME allowlist | Read-only query of `storage.buckets` | HIGH — no storage objects uploaded |
| Database host identifier | Dedicated Commerce host identifier is omitted from this public register; it is distinct from the ProofPort-shared Victor host | Supabase project metadata | HIGH — never use the shared ProofPort host for Commerce writes |
| Migration ledger for isolated Commerce | All 25 repository migrations recorded on dedicated project; source filenames match generated ledger versions, including `20261213150507_commerce_pos_cash_tender.sql` and `20261213151027_commerce_cash_tender_invoker_wrapper.sql` | Supabase migration listing and GitHub branch tree | HIGH — exact order verified |

## Environment matrix

| Environment | Code/source | Supabase target | Provider mode | Status |
|---|---|---|---|---|
| Local development | `feat/commerce-foundation`; variable names documented in `.env.example` | Disposable local Supabase stack or dedicated `commerce-platform` project only; never the ProofPort-shared project | Provider sandbox only after credentials are supplied | Local secret configuration not verified |
| GitHub CI | Pull-request commit; isolated local Supabase started by Database CI | Ephemeral local Supabase/Postgres | No external live provider requests in the passing CI suites | Verified CI path |
| Vercel Preview | Preview-only Commerce Supabase URL, publishable key and project ref configured; one-time Preview deployment authorized and pending | Vercel environment inventory; Preview SSO/toggle settings and Auth redirect allowlist still require checking | PARTIAL | Server-only and provider sandbox secrets remain missing |
| Vercel Production | Project `automation`; existing production deployment is the initial `main` commit | Commerce project reference, URL and publishable key are explicitly empty | Paystack/Flutterwave production variable names not present in the returned inventory | BLOCKED; no new deployment |
| Aivanta environments | Separate repository/project | Separate Aivanta Supabase project | Out of Commerce scope | DO NOT reuse |

## Environment-variable inventory

Secret values were not requested or decrypted; the Vercel inventory was queried with `decrypt=false`.

- **Explicitly empty in Vercel Production:** `COMMERCE_SUPABASE_PROJECT_REF`, `NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_COMMERCE_SUPABASE_URL`.
- **Not present in the returned project variable-name inventory:** `COMMERCE_SUPABASE_SECRET_KEY`, `PAYSTACK_SECRET_KEY`, `PAYSTACK_WEBHOOK_SECRETS`, `FLUTTERWAVE_SECRET_KEY`, `FLUTTERWAVE_WEBHOOK_SECRET_HASH`, `NEXT_PUBLIC_SITE_URL`.
- Generic integration-generated `SUPABASE_*` variable names are present for Preview and Production. Their values were not decrypted and must not be assumed to belong to Commerce or be reused.
- `.env.example` documents the Commerce-specific names and warns against the ProofPort-shared Victor project. Runtime clients verify the remote URL/ref binding before connecting. It does not prove any local or sandbox secret value is configured.
- A path-only scan of the public repository tree found `.env.example` and no `.env`, PEM/P12/PFX/private-key or service-account credential file path. This is not a content/history secret scan; that remains a Stage 22 security task.

## CI supply-chain controls

- Pull-request Application CI installs from the lockfile and runs `npm audit --audit-level=high` before Deno/lint/typecheck/unit/build/E2E checks.
- The manual Production release workflow runs the same audit gate before it can deploy.
- `.github/dependabot.yml` schedules weekly npm and GitHub Actions updates.
- PR #19 upgraded Vitest and its mocker to 4.1.12, removed Tinypool from the resolved dependency graph, and pins PostCSS to 8.5.35; final-head Application CI `49083011109` and Database CI `49083011113` passed.
- This check fails on high/critical npm audit findings; it does not substitute for a source-code/secret-history scan or a complete security review.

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
4. The dedicated active Commerce Supabase project in Victor remains on the 25-migration live baseline. The feature branch includes the 26th invitation migration from PR #23, proven by disposable Database CI but not applied to the live target. Configure only Commerce-specific environment variables and credentials in the correct isolated environment before deploying workers, executing provider sandbox flows or accepting customer data.
5. The launch-region/city list, tax, shipping/delivery prices, pickup, KYC, refunds/cancellations, stock reservation expiry, POS cash/register policy, WhatsApp identity/consent and privacy-retention decisions remain UNKNOWN until supported by requirements or approved by the product owner.
6. No production release is authorized. The release decision remains **NO-GO** until all Stage 29 gates are proven and the exact Stage 30 deployment approval is supplied.
