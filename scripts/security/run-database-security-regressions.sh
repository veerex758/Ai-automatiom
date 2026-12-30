#!/usr/bin/env bash
set -euo pipefail

DB_CONTAINER="${COMMERCE_DB_CONTAINER:-}"
if [[ -z "$DB_CONTAINER" ]]; then
  DB_CONTAINER="$(docker ps --format '{{.Names}}' | grep -E '^supabase_db_' | head -n 1 || true)"
fi

if [[ -z "$DB_CONTAINER" ]]; then
  echo "Could not find the isolated local Supabase Postgres container." >&2
  docker ps --format '{{.Names}}'
  exit 1
fi

security_tests=(
  "supabase/tests/commerce_security_posture.sql"
  "supabase/tests/public_account_ids.sql"
  "supabase/tests/commerce_authorization_hardening.sql"
  "supabase/tests/commerce_channel_and_audit_privacy.sql"
  "supabase/tests/commerce_order_and_payment_read_permissions.sql"
  "supabase/tests/commerce_worker_rpc_privileges.sql"
  "supabase/tests/guest_payment_retry.sql"
  "supabase/tests/commerce_ai_assist_rate_limit.sql"
  "supabase/tests/commerce_cashier_role.sql"
  "supabase/tests/commerce_multi_business_compatibility.sql"
  "supabase/tests/whatsapp_order_capture.sql"
  "supabase/tests/shipbubble_shipments.sql"
)

for test_file in "${security_tests[@]}"; do
  if [[ ! -f "$test_file" ]]; then
    echo "Required security regression test is missing: $test_file" >&2
    exit 1
  fi
  echo "::group::Security regression: $test_file"
  docker exec -i "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$test_file"
  echo "::endgroup::"
done
