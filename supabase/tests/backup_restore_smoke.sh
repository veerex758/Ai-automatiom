#!/usr/bin/env bash
set -euo pipefail

# Real database backup/restore smoke test against the disposable Supabase Postgres
# container started by CI. This never connects to a remote or production database.
DB_CONTAINER="$(docker ps --format '{{.Names}}' | grep -E '^supabase_db_' | head -n 1 || true)"
if [[ -z "$DB_CONTAINER" ]]; then
  echo "Could not find the disposable Supabase Postgres container."
  docker ps --format '{{.Names}}'
  exit 1
fi

RESTORE_DB="commerce_backup_restore_smoke"
DUMP_FILE="/tmp/commerce-backup-restore-smoke.dump"
BACKUP_MARKER="commerce-ci-restore-proof-2026-12-26"

cleanup() {
  docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
    -c "DROP TABLE IF EXISTS public.commerce_backup_restore_smoke;" >/dev/null 2>&1 || true
  docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS $RESTORE_DB WITH (FORCE);" >/dev/null 2>&1 || true
  docker exec "$DB_CONTAINER" rm -f "$DUMP_FILE" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "Preparing a rollback-safe synthetic restore marker in disposable Postgres."
docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 <<SQL
DROP TABLE IF EXISTS public.commerce_backup_restore_smoke;
CREATE TABLE public.commerce_backup_restore_smoke (
  marker text PRIMARY KEY,
  verified_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.commerce_backup_restore_smoke ENABLE ROW LEVEL SECURITY;
INSERT INTO public.commerce_backup_restore_smoke(marker) VALUES ('$BACKUP_MARKER');
SQL

echo "Creating a real custom-format backup of the Commerce-owned schemas."
# A hosted Supabase project's auth, storage, Realtime, Vault and pg_cron objects
# are platform-managed and are provisioned by Supabase in a new project. Restoring
# those internals into a second database in the same local stack is unsupported
# (pg_cron is database-bound and Realtime/Vault objects require elevated settings).
# Back up the Commerce-owned public/private schemas plus extension objects used by
# Commerce, then verify the resulting backup restores into a clean database.
docker exec "$DB_CONTAINER" pg_dump -U postgres -Fc -d postgres \
  --schema=public \
  --schema=commerce_private \
  --schema=extensions \
  --exclude-extension=pg_cron \
  -f "$DUMP_FILE"
docker exec "$DB_CONTAINER" test -s "$DUMP_FILE"

echo "Creating a fresh restore database."
docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS $RESTORE_DB WITH (FORCE);"
docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "CREATE DATABASE $RESTORE_DB;"

echo "Restoring the backup into a separate disposable database."
docker exec "$DB_CONTAINER" pg_restore -U postgres -d "$RESTORE_DB" --no-owner --no-privileges "$DUMP_FILE"

echo "Verifying restored Commerce schema and synthetic persisted data."
RESTORED_MARKER="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -v ON_ERROR_STOP=1 -Atqc \
  "SELECT marker FROM public.commerce_backup_restore_smoke WHERE marker = '$BACKUP_MARKER';")"
if [[ "$RESTORED_MARKER" != "$BACKUP_MARKER" ]]; then
  echo "The restored database did not contain the backup marker."
  exit 1
fi

COMMERCE_TABLE_COUNT="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -v ON_ERROR_STOP=1 -Atqc \
  "SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'commerce_%';")"
if [[ ! "$COMMERCE_TABLE_COUNT" =~ ^[0-9]+$ ]] || (( COMMERCE_TABLE_COUNT < 40 )); then
  echo "The restored database is missing expected Commerce tables (found: $COMMERCE_TABLE_COUNT)."
  exit 1
fi

RLS_DISABLED_COUNT="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -v ON_ERROR_STOP=1 -Atqc \
  "SELECT count(*) FROM pg_tables t JOIN pg_class c ON c.relname = t.tablename JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = t.schemaname WHERE t.schemaname = 'public' AND t.tablename LIKE 'commerce_%' AND c.relrowsecurity = false;")"
if [[ ! "$RLS_DISABLED_COUNT" =~ ^[0-9]+$ ]] || (( RLS_DISABLED_COUNT != 0 )); then
  echo "The restored database contains Commerce tables without RLS (found: $RLS_DISABLED_COUNT)."
  exit 1
fi

echo "Database backup/restore smoke test passed: restored marker, $COMMERCE_TABLE_COUNT Commerce tables, and RLS enabled."
