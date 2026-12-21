# Commerce custom domains, DNS and SSL

Custom-domain connection, DNS ownership verification, host routing, certificate observation, removal/recovery and live publication history are implemented on the feature branch. The capability is not active in a shared or production environment until the migration and server-side project configuration are reviewed and deliberately applied.

## Server configuration

Set these as **server-only** variables on the Commerce Vercel project:

- `COMMERCE_VERCEL_TOKEN`: least-privilege Vercel token that can manage domains on the Commerce project.
- `COMMERCE_VERCEL_PROJECT_ID`: exact Vercel project ID.
- `COMMERCE_VERCEL_TEAM_ID`: team ID when required by the Vercel project.
- `CRON_SECRET`: high-entropy secret used by the scheduled SSL health endpoint.
- `NEXT_PUBLIC_SITE_URL`: canonical Commerce platform host, used to avoid routing platform traffic as a merchant domain.
- Existing Commerce Supabase URL, publishable key, project ref and server secret.

Never expose the Vercel token or cron secret through a `NEXT_PUBLIC_*` variable or browser code.

## Connect and verify a domain

1. An owner/admin selects an active store and enters a domain or subdomain they control.
2. Commerce normalizes and validates the hostname, checks it is not already registered, and asks Vercel to attach it to the configured project.
3. Commerce reads the project-domain details and Vercel's `/v6/domains/{domain}/config` response. For an apex domain it displays the rank-1 `recommendedIPv4` value as an `A @` record; for a subdomain it displays the rank-1 `recommendedCNAME` value under the relative host label. Any ownership TXT challenge is displayed separately. These values are project-specific and are never hardcoded.
4. The merchant changes DNS at their registrar and selects **Check DNS again**.
5. Commerce marks the host active only after Vercel reports ownership verified and DNS not misconfigured. The database also requires the parent store to remain active.
6. Middleware resolves the incoming host through a restricted database RPC and rewrites only customer-facing paths to the matching published storefront. Unknown hosts, pending domains and merchant/private routes return 404.

Commerce does not buy domains or edit registrar DNS. Wildcards are not supported. A workspace may connect up to 20 domains.

## SSL issuance and renewal monitoring

Vercel provisions and renews the edge certificate after domain and DNS configuration are valid. Commerce does not request or upload a separate certificate. Vercel uses Let's Encrypt by default and can fail over to Google Trust Services and ZeroSSL. When a domain has a restrictive CAA policy, it must permit the certificate authorities Vercel may use (including `letsencrypt.org`, `pki.goog`, and `sectigo.com`). The daily `/api/cron/store-domain-health` job checks the certificate actually presented by the custom host over HTTPS and stores its validity window, fingerprint, last-check time and state:

- `active`: hostname and certificate chain are valid, with more than 30 days before expiry.
- `expiring`: the certificate is valid but expires within 30 days.
- `expired`: the observed certificate has passed its expiry.
- `error`: DNS/TLS connection or certificate validation could not be completed.
- `pending`: no SSL observation has been made yet.

The manager also provides **Check SSL** for an immediate observation. The cron endpoint requires the configured `CRON_SECRET`. The schedule is checked into Vercel configuration, but it will not execute until this branch is deployed to the intended project and the secret is configured. A failed observation is an alert condition; it does not silently mark an invalid host healthy.

The TLS monitor pins the outbound connection to a resolved public IPv4 address and rejects private/reserved destinations to avoid turning health checks into arbitrary private-network requests. The `/.well-known/acme-challenge` path is excluded from middleware rewrites so Vercel's HTTP certificate challenge remains reachable.

## Removal and recovery

Removal is provider-first: Vercel must confirm removal (or report the domain already absent) before Commerce disables public routing and records who removed it. The database row is retained as a recovery record. **Reconnect domain** reattaches that same record to Vercel and requires DNS and ownership verification again; it does not make an unverified host public.

Pausing/unpublishing the store disables its domain routing. The database prevents a later DNS verification from reactivating a host while the store is inactive. Reactivating the store can restore routing only if the saved Vercel and DNS checks remain valid; the owner can recheck them at any time.

## Drafts, live content and publication history

Store Builder edits are saved in a private draft snapshot. Customers continue to receive the last published theme until an owner/admin explicitly publishes the saved draft. Restoring a version creates a draft and never changes the live storefront by itself. Per-store theme history retains the latest 20 revisions.

Every explicit live publish is now written atomically with the published theme update to `commerce_storefront_publications`. The history shows the live environment, revision ID, publication result and application deployment status. For theme/content publishing, deployment is `not_required`: the storefront is database-backed and the currently deployed application serves the new content. This is distinct from deploying a new Commerce application build through Vercel.

## Database and release gates

The migration `20261221100000_commerce_domain_ssl_publication_events.sql` adds SSL observation fields, guarded custom-domain activation, a restricted public host-resolution RPC, and atomic live-publication audit history. It must be applied through the approved Commerce database migration process. Do not reset the shared Preview/Production database or apply this migration by hand during feature verification.

The feature branch must pass the full Application CI and Database CI, including SQL tests, before merge approval. No merchant domain is added, no registrar DNS is changed, no live database migration is applied and no Production deployment is triggered as part of feature-branch implementation.
