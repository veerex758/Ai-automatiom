# Commerce storefront security, versioning and rollback

This capability builds on the custom-domain/publication foundation. It keeps storefront editing private until an explicit publish, records revisions and publication events, and makes rollback an atomic live-theme operation.

## Draft saving

Store Builder automatically saves edits after a short idle period. An autosave writes only the selected store's draft under the workspace's online-store channel settings; it does not update the public live theme. The editor reports saving, saved, conflict and failure states. A transient save failure leaves the last live design unchanged. A stale editor gets a conflict response and must reload before continuing.

The save API uses a store-scoped concurrency token containing the selected store's published theme, draft theme and revision history. A database function locks the channel row, compares that token with the current database state, and merges only the selected store's draft/history. This prevents two tabs editing the same store from silently overwriting each other and prevents edits for one store from erasing another store's settings in the same workspace.

## Named revisions and comparisons

Owners/admins can create named revision snapshots (maximum 80 characters). Snapshots are stored per store, and existing history retention keeps the latest 20 revision records. The version list supports a comparison against the current editor draft with concise change categories for style, homepage content, brand/layout, pages, SEO, redirects and saved theme library.

The manual recovery action creates a labelled draft snapshot. It is separate from autosave and named releases.

## Publishing summaries

Publishing is an explicit owner/admin action. The database function checks the store-scoped concurrency token again, updates only the selected store's published theme, clears that store's saved draft, and inserts a publication event in the same transaction. Each event records:
- revision name and ID;
- actor and publication timestamp;
- live content publication status and application deployment status;
- a bounded change summary.

The content publish is marked `not_required` for application deployment because storefront content is database-backed; it does not represent a new Vercel application build.

## Restore and live rollback

**Restore as draft** copies a prior saved revision into the private draft and does not publish it.

**Rollback live to this version** is a one-action operation against an older publication record. It atomically replaces the currently published theme, writes a new rollback publication event with a source-publication link and inserts an audit-log entry. It leaves a newer private draft unchanged. The newest currently-live publication is not offered as a rollback target.

Both operations use the same store-scoped concurrency token and reject stale editor state. Only workspace owners/admins may use them.

## Security and audit

- Audit-log reads are restricted to workspace owners/admins; staff do not receive audit metadata.
- Storefront publication rows are readable by workspace owners/admins only. Authenticated users have no direct insert/update/delete grant on publication history.
- Draft saves, named revisions, publish events and live rollbacks run through role-checked database functions.
- The functions lock the online-store channel and validate the store/workspace relationship before changing data.
- The tenant-isolation SQL suite covers publications and audit logs for two workspaces, plus a same-workspace staff role that cannot read or directly write these records.

## Automated verification

Application CI includes dependency audit, Deno checks, lint, TypeScript, unit tests, production build, clean local Supabase migration replay and the Playwright public/merchant lifecycle suite. Database CI applies every migration to an isolated clean database, runs Supabase security advisors and schema/function lint, then runs all rollback SQL suites and worker-concurrency recovery tests.

The Store Builder browser journey verifies autosave persistence, named revisions, comparison output, draft restoration, publication summaries, publication history and rollback to an older live theme. SQL tests validate stale-token rejection, publication atomicity, audit entries, rollback source links and preservation of a newer draft.

## Release boundary

The migration `20261221120000_commerce_storefront_versioning_security.sql` must pass clean replay and SQL tests before merge. Do not reset the shared Commerce Preview/Production database. Apply the migration only through the approved migration workflow when the feature is authorized for release. This feature branch does not merge to `main`, migrate shared environments or deploy Production on its own.
