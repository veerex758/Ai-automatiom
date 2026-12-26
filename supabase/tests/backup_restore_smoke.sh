#!/usr/bin/env bash
set -euo pipefail

# A genuine pg_dump/pg_restore smoke test for a selected application-data table.
# Supabase-managed extensions/system schemas are platform-owned and must not be
# recreated in a second database by this test. This runs only on disposable CI DB.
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

echo "Checking source Commerce schema and tenant RLS before backup."
SOURCE_COMMERCE_TABLE_COUNT="$(docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -Atqc \
  "SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'commerce_%';")"
if [[ ! "$SOURCE_COMMERCE_TABLE_COUNT" =~ ^[0-9]+$ ]] || (( SOURCE_COMMERCE_TABLE_COUNT < 40 )); then
  echo "The source database is missing expected Commerce tables (found: $SOURCE_COMMERCE_TABLE_COUNT)."
  exit 1
fi

SOURCE_RLS_DISABLED_COUNT="$(docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -Atqc \
  "SELECT count(*) FROM pg_tables t JOIN pg_class c ON c.relname = t.tablename JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = t.schemaname WHERE t.schemaname = 'public' AND t.tablename LIKE 'commerce_%' AND c.relrowsecurity = false;")"
if [[ ! "$SOURCE_RLS_DISABLED_COUNT" =~ ^[0-9]+$ ]] || (( SOURCE_RLS_DISABLED_COUNT != 0 )); then
  echo "The source database contains Commerce tables without RLS (found: $SOURCE_RLS_DISABLED_COUNT)."
  exit 1
fi

echo "Preparing a synthetic business-data row with RLS and a scoped read policy."
docker exec -i "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 <<SQL
DROP TABLE IF EXISTS public.commerce_backup_restore_smoke;
CREATE TABLE public.commerce_backup_restore_smoke (
  marker text PRIMARY KEY,
  workspace_slug text NOT NULL,
  record_payload jsonb NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.commerce_backup_restore_smoke ENABLE ROW LEVEL SECURITY;
CREATE POLICY commerce_backup_restore_smoke_authenticated_read
  ON public.commerce_backup_restore_smoke
  FOR SELECT TO authenticated
  USING (true);
INSERT INTO public.commerce_backup_restore_smoke(marker,workspace_slug,record_payload)
VALUES (
  '$BACKUP_MARKER',
  'restore-proof-workspace',
  '{"entity":"order","order_number":"RESTORE-CI-001","currency":"NGN","total_minor":125000}'::jsonb
);
SQL

SOURCE_FIXTURE_TABLE="$(docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -Atqc \
  "SELECT coalesce(to_regclass('public.commerce_backup_restore_smoke')::text, 'missing');")"
if [[ "$SOURCE_FIXTURE_TABLE" != "commerce_backup_restore_smoke" ]]; then
  echo "The disposable source database did not retain the restore fixture (found: $SOURCE_FIXTURE_TABLE)."
  exit 1
fi

echo "Creating a real custom-format backup of the application-data fixture."
docker exec "$DB_CONTAINER" pg_dump -U postgres -Fc -d postgres \
  --table=commerce_backup_restore_smoke -f "$DUMP_FILE"
docker exec "$DB_CONTAINER" test -s "$DUMP_FILE"

echo "Creating an empty restore database."
docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS $RESTORE_DB WITH (FORCE);"
docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "CREATE DATABASE $RESTORE_DB;"

echo "Restoring the archived table definition, policy and business-data row."
docker exec "$DB_CONTAINER" pg_restore -U postgres -d "$RESTORE_DB" \
  --no-owner --no-privileges "$DUMP_FILE"

echo "Verifying the restored row, payload, RLS flag and read policy."
RESTORED_MARKER="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -v ON_ERROR_STOP=1 -Atqc \
  "SELECT marker FROM public.commerce_backup_restore_smoke WHERE marker = '$BACKUP_MARKER';")"
if [[ "$RESTORED_MARKER" != "$BACKUP_MARKER" ]]; then
  echo "The restored database did not contain the backup marker."
  exit 1
fi

RESTORED_PAYLOAD="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -v ON_ERROR_STOP=1 -Atqc \
  "SELECT record_payload->>'order_number' FROM public.commerce_backup_restore_smoke WHERE marker = '$BACKUP_MARKER';")"
if [[ "$RESTORED_PAYLOAD" != "RESTORE-CI-001" ]]; then
  echo "The restored database did not preserve the application-data payload."
  exit 1
fi

RESTORED_RLS="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -v ON_ERROR_STOP=1 -Atqc \
  "SELECT relrowsecurity FROM pg_class WHERE oid='public.commerce_backup_restore_smoke'::regclass;")"
if [[ "$RESTORED_RLS" != "t" ]]; then
  echo "The restored table did not retain row-level security."
  exit 1
fi

RESTORED_POLICY_COUNT="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -v ON_ERROR_STOP=1 -Atqc \
  "SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename='commerce_backup_restore_smoke';")"
if [[ "$RESTORED_POLICY_COUNT" != "1" ]]; then
  echo "The restored table did not retain its access policy (found: $RESTORED_POLICY_COUNT)."
  exit 1
fi

echo "Backup/restore smoke test passed: source has $SOURCE_COMMERCE_TABLE_COUNT Commerce tables with RLS; the separate database restored the fixture row, payload and RLS policy."
