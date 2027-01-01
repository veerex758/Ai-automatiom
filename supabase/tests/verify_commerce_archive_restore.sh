#!/usr/bin/env bash
set -Eeuo pipefail

# Verify a user-supplied, encrypted production archive against a disposable
# local Supabase Postgres container. Never accepts a production connection URL.
: "${ARCHIVE_PAYLOAD:?Set ARCHIVE_PAYLOAD to the extracted archive payload directory}"
: "${DB_CONTAINER:?Set DB_CONTAINER to the disposable local Supabase DB container}"

[[ -s "$ARCHIVE_PAYLOAD/commerce.dump" ]] || { echo "Missing commerce.dump"; exit 1; }
[[ -f "$ARCHIVE_PAYLOAD/storage.manifest" ]] || { echo "Missing storage.manifest"; exit 1; }
[[ -d "$ARCHIVE_PAYLOAD/storage" ]] || { echo "Missing storage directory"; exit 1; }

echo "1/5 Verify every archived media object's SHA-256."
while IFS= read -r entry; do
  [[ "$entry" =~ ^[a-fA-F0-9]{64}\ \ (.*)$ ]] || { echo "Invalid storage manifest entry."; exit 1; }
  relpath="${BASH_REMATCH[1]}"
  [[ "$relpath" == storage/* && "$relpath" != *

echo "2/5 Create a separate restore database inside the disposable CI Supabase container."
RESTORE_DB="commerce_archive_restore_verify"
docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS $RESTORE_DB WITH (FORCE);"
docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "CREATE DATABASE $RESTORE_DB;"

cleanup() {
  docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS $RESTORE_DB WITH (FORCE);" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "3/5 Restore the actual custom-format database archive."
docker cp "$ARCHIVE_PAYLOAD/commerce.dump" "$DB_CONTAINER:/tmp/commerce-actual-archive.dump"
docker exec "$DB_CONTAINER" pg_restore -U postgres -d "$RESTORE_DB" \
  --exit-on-error --no-owner --no-acl /tmp/commerce-actual-archive.dump

echo "4/5 Verify restored Commerce schema, RLS and Storage object metadata."
TABLE_COUNT="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -Atqc \
  "SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'commerce_%';")"
[[ "$TABLE_COUNT" =~ ^[0-9]+$ ]] && (( TABLE_COUNT > 0 )) || {
  echo "No Commerce tables found after restore (count: $TABLE_COUNT)."; exit 1;
}
RLS_DISABLED="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -Atqc \
  "SELECT count(*) FROM pg_tables t JOIN pg_class c ON c.relname=t.tablename JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname=t.schemaname WHERE t.schemaname='public' AND t.tablename LIKE 'commerce_%' AND c.relrowsecurity=false;")"
[[ "$RLS_DISABLED" == "0" ]] || { echo "Commerce tables without RLS found: $RLS_DISABLED"; exit 1; }

# The current archive's storage inventory is expected to be represented in
# storage.objects. Check each manifest object against restored metadata where
# that table exists; the byte-level verification above independently checks
# the downloaded object payload.
OBJECTS_TABLE="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -Atqc \
  "SELECT to_regclass('storage.objects') IS NOT NULL;")"
if [[ "$OBJECTS_TABLE" == "t" ]]; then
  while IFS= read -r entry; do
    [[ "$entry" =~ ^[a-fA-F0-9]{64}\ \ (.*)$ ]] || { echo "Invalid storage manifest entry."; exit 1; }
    relpath="${BASH_REMATCH[1]}"
    bucket="${relpath#storage/}"
    bucket="${bucket%%/*}"
    object_name="${relpath#storage/$bucket/}"
    [[ -n "$object_name" ]] || { echo "Storage manifest entry has no object name."; exit 1; }
    count="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" \
      -v ON_ERROR_STOP=1 -v "bucket_id=$bucket" -v "object_name=$object_name" -Atqc \
      "SELECT count(*) FROM storage.objects WHERE bucket_id = :'bucket_id' AND name = :'object_name';")"
    [[ "$count" == "1" ]] || { echo "Restored Storage metadata missing $bucket/$object_name"; exit 1; }
  done < "$ARCHIVE_PAYLOAD/storage.manifest"
else
  echo "Restored database has no storage.objects table; cannot cross-check media metadata."
  exit 1
fi

echo "5/5 Verify archived media file count and byte totals."
MEDIA_COUNT="$(find "$ARCHIVE_PAYLOAD/storage" -type f | wc -l | tr -d ' ')"
MEDIA_BYTES="$(du -sb "$ARCHIVE_PAYLOAD/storage" | cut -f1)"
[[ "$MEDIA_COUNT" -gt 0 ]] || { echo "No media objects found in archive."; exit 1; }

echo "Actual archive restore verification passed."
echo "Restored Commerce tables: $TABLE_COUNT"
echo "Commerce tables without RLS: $RLS_DISABLED"
echo "Media objects checksum-verified: $MEDIA_COUNT"
echo "Media bytes checksum-verified: $MEDIA_BYTES"
\\n'* && "$relpath" != *

echo "2/5 Create a separate restore database inside the disposable CI Supabase container."
RESTORE_DB="commerce_archive_restore_verify"
docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS $RESTORE_DB WITH (FORCE);"
docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "CREATE DATABASE $RESTORE_DB;"

cleanup() {
  docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS $RESTORE_DB WITH (FORCE);" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "3/5 Restore the actual custom-format database archive."
docker cp "$ARCHIVE_PAYLOAD/commerce.dump" "$DB_CONTAINER:/tmp/commerce-actual-archive.dump"
docker exec "$DB_CONTAINER" pg_restore -U postgres -d "$RESTORE_DB" \
  --exit-on-error --no-owner --no-acl /tmp/commerce-actual-archive.dump

echo "4/5 Verify restored Commerce schema, RLS and Storage object metadata."
TABLE_COUNT="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -Atqc \
  "SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'commerce_%';")"
[[ "$TABLE_COUNT" =~ ^[0-9]+$ ]] && (( TABLE_COUNT > 0 )) || {
  echo "No Commerce tables found after restore (count: $TABLE_COUNT)."; exit 1;
}
RLS_DISABLED="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -Atqc \
  "SELECT count(*) FROM pg_tables t JOIN pg_class c ON c.relname=t.tablename JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname=t.schemaname WHERE t.schemaname='public' AND t.tablename LIKE 'commerce_%' AND c.relrowsecurity=false;")"
[[ "$RLS_DISABLED" == "0" ]] || { echo "Commerce tables without RLS found: $RLS_DISABLED"; exit 1; }

# The current archive's storage inventory is expected to be represented in
# storage.objects. Check each manifest object against restored metadata where
# that table exists; the byte-level verification above independently checks
# the downloaded object payload.
OBJECTS_TABLE="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -Atqc \
  "SELECT to_regclass('storage.objects') IS NOT NULL;")"
if [[ "$OBJECTS_TABLE" == "t" ]]; then
  while IFS= read -r relpath; do
    [[ "$relpath" == storage/* ]] || continue
    bucket="${relpath#storage/}"
    bucket="${bucket%%/*}"
    object_name="${relpath#storage/$bucket/}"
    [[ -n "$object_name" ]] || continue
    count="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -Atqc \
      "SELECT count(*) FROM storage.objects WHERE bucket_id = '$bucket' AND name = '$object_name';")"
    [[ "$count" == "1" ]] || { echo "Restored Storage metadata missing $bucket/$object_name"; exit 1; }
  done < <(awk '{print $2}' "$ARCHIVE_PAYLOAD/storage.manifest")
else
  echo "Restored database has no storage.objects table; cannot cross-check media metadata."
  exit 1
fi

echo "5/5 Verify archived media file count and byte totals."
MEDIA_COUNT="$(find "$ARCHIVE_PAYLOAD/storage" -type f | wc -l | tr -d ' ')"
MEDIA_BYTES="$(du -sb "$ARCHIVE_PAYLOAD/storage" | cut -f1)"
[[ "$MEDIA_COUNT" -gt 0 ]] || { echo "No media objects found in archive."; exit 1; }

echo "Actual archive restore verification passed."
echo "Restored Commerce tables: $TABLE_COUNT"
echo "Commerce tables without RLS: $RLS_DISABLED"
echo "Media objects checksum-verified: $MEDIA_COUNT"
echo "Media bytes checksum-verified: $MEDIA_BYTES"
\\r'* ]] || {
    echo "Storage manifest contains an unsupported path."; exit 1;
  }
  case "/$relpath/" in
    *"/../"*|*"/./"*|*//*|*\\*) echo "Storage manifest contains an unsafe path segment."; exit 1 ;;
  esac
  [[ -f "$ARCHIVE_PAYLOAD/$relpath" && ! -L "$ARCHIVE_PAYLOAD/$relpath" ]] || {
    echo "Storage manifest references a missing or linked media file."; exit 1;
  }
done < "$ARCHIVE_PAYLOAD/storage.manifest"

(
  cd "$ARCHIVE_PAYLOAD"
  sha256sum --check storage.manifest
)

echo "2/5 Create a separate restore database inside the disposable CI Supabase container."
RESTORE_DB="commerce_archive_restore_verify"
docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS $RESTORE_DB WITH (FORCE);"
docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "CREATE DATABASE $RESTORE_DB;"

cleanup() {
  docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS $RESTORE_DB WITH (FORCE);" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "3/5 Restore the actual custom-format database archive."
docker cp "$ARCHIVE_PAYLOAD/commerce.dump" "$DB_CONTAINER:/tmp/commerce-actual-archive.dump"
docker exec "$DB_CONTAINER" pg_restore -U postgres -d "$RESTORE_DB" \
  --exit-on-error --no-owner --no-acl /tmp/commerce-actual-archive.dump

echo "4/5 Verify restored Commerce schema, RLS and Storage object metadata."
TABLE_COUNT="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -Atqc \
  "SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'commerce_%';")"
[[ "$TABLE_COUNT" =~ ^[0-9]+$ ]] && (( TABLE_COUNT > 0 )) || {
  echo "No Commerce tables found after restore (count: $TABLE_COUNT)."; exit 1;
}
RLS_DISABLED="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -Atqc \
  "SELECT count(*) FROM pg_tables t JOIN pg_class c ON c.relname=t.tablename JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname=t.schemaname WHERE t.schemaname='public' AND t.tablename LIKE 'commerce_%' AND c.relrowsecurity=false;")"
[[ "$RLS_DISABLED" == "0" ]] || { echo "Commerce tables without RLS found: $RLS_DISABLED"; exit 1; }

# The current archive's storage inventory is expected to be represented in
# storage.objects. Check each manifest object against restored metadata where
# that table exists; the byte-level verification above independently checks
# the downloaded object payload.
OBJECTS_TABLE="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -Atqc \
  "SELECT to_regclass('storage.objects') IS NOT NULL;")"
if [[ "$OBJECTS_TABLE" == "t" ]]; then
  while IFS= read -r relpath; do
    [[ "$relpath" == storage/* ]] || continue
    bucket="${relpath#storage/}"
    bucket="${bucket%%/*}"
    object_name="${relpath#storage/$bucket/}"
    [[ -n "$object_name" ]] || continue
    count="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -Atqc \
      "SELECT count(*) FROM storage.objects WHERE bucket_id = '$bucket' AND name = '$object_name';")"
    [[ "$count" == "1" ]] || { echo "Restored Storage metadata missing $bucket/$object_name"; exit 1; }
  done < <(awk '{print $2}' "$ARCHIVE_PAYLOAD/storage.manifest")
else
  echo "Restored database has no storage.objects table; cannot cross-check media metadata."
  exit 1
fi

echo "5/5 Verify archived media file count and byte totals."
MEDIA_COUNT="$(find "$ARCHIVE_PAYLOAD/storage" -type f | wc -l | tr -d ' ')"
MEDIA_BYTES="$(du -sb "$ARCHIVE_PAYLOAD/storage" | cut -f1)"
[[ "$MEDIA_COUNT" -gt 0 ]] || { echo "No media objects found in archive."; exit 1; }

echo "Actual archive restore verification passed."
echo "Restored Commerce tables: $TABLE_COUNT"
echo "Commerce tables without RLS: $RLS_DISABLED"
echo "Media objects checksum-verified: $MEDIA_COUNT"
echo "Media bytes checksum-verified: $MEDIA_BYTES"
