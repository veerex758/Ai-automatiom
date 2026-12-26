# Commerce custom domains

Custom-domain management is implemented on the feature branch, but it is not active until its migration is approved/applied and the Commerce Vercel project variables are configured.

## Requirements

Set these as **server-only** variables on the Commerce Vercel project:

- `COMMERCE_VERCEL_TOKEN`: Vercel token with permission to manage domains on the Commerce project.
- `COMMERCE_VERCEL_PROJECT_ID`: exact Vercel project ID.
- `COMMERCE_VERCEL_TEAM_ID`: team ID when the project belongs to a team context that requires it.

Never put the token in a `NEXT_PUBLIC_*` variable or in browser code. The domain manager checks the selected store belongs to the active merchant workspace and refuses to attach domains to draft or paused stores.

## Domain lifecycle

1. An owner/admin submits a domain or subdomain.
2. Commerce normalizes and validates the hostname, then asks Vercel to add it to the configured project.
3. Commerce reads Vercel's project-domain record and DNS configuration.
4. The dashboard displays the DNS and ownership-verification records returned by Vercel.
5. The owner updates DNS at the registrar and uses **Check DNS again**.
6. The domain becomes publicly routable only when Vercel reports the domain as verified and its DNS config as not misconfigured.
7. Removing a domain updates Vercel first and disables Commerce routing only after Vercel confirms removal.

Pending, failed and removed domains are not visible to anonymous storefront routing. Store pause/unpublish status disables the domain route. No domain was added during development.

## Boundaries

- Commerce does not buy domains or change registrar DNS automatically.
- No wildcard domain is granted.
- There is a maximum of 20 domain records per workspace.
- Domain ownership and DNS readiness are separate checks.
- If Vercel accepts a domain but Commerce cannot save its record, an operator must reconcile the Vercel project and Commerce database before retrying.
