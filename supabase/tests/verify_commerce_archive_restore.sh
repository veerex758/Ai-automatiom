#!/usr/bin/env bash
set -Eeuo pipefail

# This verifier accepts only a local disposable Supabase container. It never
# accepts a production connection string or connects to the live database.
: "$ARCHIVE_PAYLOAD" >/dev/null 2>&1 || { echo "ARCHIVE_PAYLOAD is required."; exit 2; }
: "$DB_CONTAINER" >/dev/null 2>&1 || { echo "DB_CONTAINER is required."; exit 2; }

[[ -s "$ARCHIVE_PAYLOAD/commerce.dump" ]] || { echo "Missing commerce.dump"; exit 1; }
[[ -f "$ARCHIVE_PAYLOAD/storage.manifest" ]] || { echo "Missing storage.manifest"; exit 1; }
[[ -d "$ARCHIVE_PAYLOAD/storage" ]] || { echo "Missing storage directory"; exit 1; }

echo "1/5 Validate and checksum every archived media object."
manifest_count=0
while IFS= read -r entry || [[ -n "$entry" ]]; do
  [[ "$entry" =~ ^[[:xdigit:]]{64}[[:space:]][[:space:]](.+)$ ]] || {
    echo "Invalid storage manifest entry."; exit 1;
  }
  relpath="$(printf '%s' "$entry" | sed -E 's/^[[:xdigit:]]{64}[[:space:]]{2}//')"
  [[ "$relpath" == storage/* ]] || {
    echo "Storage manifest path must begin with storage/."; exit 1;
  }
  case "/$relpath/" in
    *"/../"*|*"/./"*|*//*|*\\\\*)
      echo "Storage manifest contains an unsafe path segment."; exit 1 ;;
  esac
  [[ -f "$ARCHIVE_PAYLOAD/$relpath" && ! -L "$ARCHIVE_PAYLOAD/$relpath" ]] || {
    echo "Storage manifest references a missing or linked media file."; exit 1;
  }
  manifest_count=$((manifest_count + 1))
done < "$ARCHIVE_PAYLOAD/storage.manifest"

(( manifest_count > 0 )) || { echo "Storage manifest is empty."; exit 1; }
(
  cd "$ARCHIVE_PAYLOAD"
  sha256sum --check storage.manifest
)

echo "2/5 Create a separate restore database inside the disposable CI Supabase container."
RESTORE_DB="commerce_archive_restore_verify"
docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \\
  -c "DROP DATABASE IF EXISTS $RESTORE_DB WITH (FORCE);"
docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \\
  -c "CREATE DATABASE $RESTORE_DB;"

cleanup() {
  docker exec "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \\
    -c "DROP DATABASE IF EXISTS $RESTORE_DB WITH (FORCE);" >/dev/null 2>&1 || true
  docker exec "$DB_CONTAINER" rm -f /tmp/commerce-actual-archive.dump >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "3/5 Restore the actual custom-format database archive."
docker cp "$ARCHIVE_PAYLOAD/commerce.dump" "$DB_CONTAINER:/tmp/commerce-actual-archive.dump"
docker exec "$DB_CONTAINER" pg_restore -U postgres -d "$RESTORE_DB" \\
  --exit-on-error --no-owner --no-acl /tmp/commerce-actual-archive.dump

echo "4/5 Verify restored Commerce schema, RLS and Storage object metadata."
TABLE_COUNT="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -Atqc \\
  "SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'commerce_%';")"
[[ "$TABLE_COUNT" =~ ^[0-9]+$ ]] && (( TABLE_COUNT > 0 )) || {
  echo "No Commerce tables found after restore (count: $TABLE_COUNT)."; exit 1;
}
RLS_DISABLED="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -Atqc \\
  "SELECT count(*) FROM pg_tables t JOIN pg_class c ON c.oid = to_regclass(format('%I.%I', t.schemaname, t.tablename)) WHERE t.schemaname='public' AND t.tablename LIKE 'commerce_%' AND c.relrowsecurity=false;")"
[[ "$RLS_DISABLED" == "0" ]] || { echo "Commerce tables without RLS found: $RLS_DISABLED"; exit 1; }

OBJECTS_TABLE="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" -Atqc \\
  "SELECT to_regclass('storage.objects') IS NOT NULL;")"
[[ "$OBJECTS_TABLE" == "t" ]] || {
  echo "Restored database has no storage.objects table; cannot cross-check media metadata."
  exit 1
}

while IFS= read -r entry || [[ -n "$entry" ]]; do
  [[ "$entry" =~ ^[[:xdigit:]]{64}[[:space:]][[:space:]](.+)$ ]] || {
    echo "Invalid storage manifest entry."; exit 1;
  }
  relpath="$(printf '%s' "$entry" | sed -E 's/^[[:xdigit:]]{64}[[:space:]]{2}//')"
  bucket="$(printf '%s' "$relpath" | cut -d '/' -f 2)"
  object_name="$(printf '%s' "$relpath" | cut -d '/' -f 3-)"
  [[ -n "$bucket" && -n "$object_name" ]] || {
    echo "Storage manifest entry has no bucket or object name."; exit 1;
  }
  [[ "$bucket" =~ ^[a-z0-9][a-z0-9._-]{0,62}$ ]] || {
    echo "Storage manifest bucket name is invalid."; exit 1;
  }
  count="$(docker exec "$DB_CONTAINER" psql -U postgres -d "$RESTORE_DB" \\
    -v ON_ERROR_STOP=1 -v "bucket_id=$bucket" -v "object_name=$object_name" -Atqc \\
    "SELECT count(*) FROM storage.objects WHERE bucket_id = :'bucket_id' AND name = :'object_name';")"
  [[ "$count" == "1" ]] || {
    echo "Restored Storage metadata missing $bucket/$object_name"; exit 1;
  }
done < "$ARCHIVE_PAYLOAD/storage.manifest"

echo "5/5 Verify archived media file count and byte totals."
MEDIA_COUNT="$(find "$ARCHIVE_PAYLOAD/storage" -type f ! -type l | wc -l | tr -d ' ')"
MEDIA_BYTES="$(du -sb "$ARCHIVE_PAYLOAD/storage" | cut -f1)"
[[ "$MEDIA_COUNT" == "$manifest_count" ]] || {
  echo "Media file count ($MEDIA_COUNT) does not match manifest count ($manifest_count)."; exit 1;
}
[[ "$MEDIA_COUNT" -gt 0 ]] || { echo "No media objects found in archive."; exit 1; }

echo "Actual archive restore verification passed."
echo "Restored Commerce tables: $TABLE_COUNT"
echo "Commerce tables without RLS: $RLS_DISABLED"
echo "Media objects checksum-verified: $MEDIA_COUNT"
echo "Media bytes checksum-verified: $MEDIA_BYTES"
