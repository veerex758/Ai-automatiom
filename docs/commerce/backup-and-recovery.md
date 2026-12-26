# Commerce backup and recovery

This runbook describes a manual, encrypted backup and restore drill. The GitHub Actions workflow is committed but is **not configured or run**. No claim of successful backup or recovery is made.

## Coverage

A complete backup contains:

1. The Commerce PostgreSQL database dump.
2. Every object in the private `commerce-product-media` bucket.
3. Every object in the private `commerce-storefront-media` bucket.
4. A SHA-256 manifest for media objects and a SHA-256 digest for the encrypted archive.

Supabase database backups cover the database, not Storage object bytes. This workflow therefore exports both media buckets separately through the project's S3-compatible Storage endpoint and includes them in the encrypted archive.

## Protected GitHub environment

Create the protected GitHub Environment named `commerce-backup`. Restrict who may approve and run it. Configure the required variables/secrets referenced by `.github/workflows/commerce-backup.yml`:

- Exact dedicated Commerce project URL `https://ooflgfianrnbgtrnispu.supabase.co`.
- Direct database connection URL for the dedicated Commerce project.
- Service-role key used only to write backup-run evidence.
- Supabase Storage S3-compatible endpoint, region, and S3 access key pair.
- Off-site S3-compatible backup endpoint, region, bucket, and restricted access key pair.
- An age encryption recipient; store the age identity (private decryption key) only as a protected GitHub secret.
- A separately provisioned scratch Supabase database and Storage endpoint for restore verification.
- `COMMERCE_BACKUP_RESTORE_TARGET_APPROVED=true` only after the scratch database and scratch Storage destination have been verified to be separate from the active Commerce project.

To use Supabase Storage via S3, first enable S3 protocol in the project's Storage configuration and generate a dedicated S3 access key pair. Use least-privilege credentials and do not reuse the service-role key as an S3 key.

## Run

The workflow is manual-only:

- Select `backup` to dump the database and media, build a manifest, encrypt the archive with age, upload it off-site, and write a backup ledger record.
- Select `verify-restore` with a completed backup run ID and an isolated restore target label to download, decrypt, verify, restore the database, restore media into the scratch Storage endpoint, check Commerce tables/RLS and mark the backup restore-verified.

The restore step refuses to run when the configured source and restore database hostnames match, or when the Storage endpoints match. The scratch target must be disposable and must not contain production data.

## Operational policy

- No automatic schedule is installed in this branch.
- No backup was run during development.
- The latest backup status is not healthy until a completed backup exists and an isolated restore drill succeeds.
- Protect and rotate the age identity and S3 credentials. Loss of the age identity makes encrypted archives unreadable.
- Retain backup objects according to the approved retention policy at the off-site storage provider.
- Monitor workflow failures and the `commerce_backup_runs` ledger.
- This workflow is a backup/export design, not a substitute for the provider's own point-in-time recovery plan.
