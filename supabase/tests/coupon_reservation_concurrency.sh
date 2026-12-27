#!/usr/bin/env bash
set -euo pipefail

DB_CONTAINER="$(docker ps --format '{{.Names}}' | grep -E '^supabase_db_' | head -n 1 || true)"
if [[ -z "$DB_CONTAINER" ]]; then
  echo "Could not find the disposable local Supabase Postgres container." >&2
  exit 1
fi

db_psql() {
  docker exec -i "$DB_CONTAINER" psql -X -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"
}

WORKSPACE_ID='fa280000-0000-4000-8000-000000000101'
USER_ID='fa280000-0000-4000-8000-000000000001'
STORE_ID='fa280000-0000-4000-8000-000000000201'
PRODUCT_ID='fa280000-0000-4000-8000-000000000501'
VARIANT_ID='fa280000-0000-4000-8000-000000000601'
LIMIT_COUPON_ID='fa280000-0000-4000-8000-000000000801'
REPLAY_COUPON_ID='fa280000-0000-4000-8000-000000000802'
ITEMS='[{"variant_id":"fa280000-0000-4000-8000-000000000601","quantity":1}]'
TEMP_DIR="$(mktemp -d)"

cleanup() {
  db_psql >/dev/null 2>&1 <<'SQL' || true
delete from public.commerce_coupon_redemptions
where coupon_id in (
  'fa280000-0000-4000-8000-000000000801',
  'fa280000-0000-4000-8000-000000000802'
);
delete from public.commerce_coupons
where id in (
  'fa280000-0000-4000-8000-000000000801',
  'fa280000-0000-4000-8000-000000000802'
);
delete from public.commerce_product_variants
where id='fa280000-0000-4000-8000-000000000601';
delete from public.commerce_products
where id='fa280000-0000-4000-8000-000000000501';
delete from public.commerce_stores
where id='fa280000-0000-4000-8000-000000000201';
delete from public.commerce_workspaces
where id='fa280000-0000-4000-8000-000000000101';
delete from auth.users
where id='fa280000-0000-4000-8000-000000000001';
SQL
  rm -rf "$TEMP_DIR"
}
trap cleanup EXIT

# Clean up leftovers from an interrupted previous run before inserting fixtures.
cleanup_fixtures() {
  db_psql >/dev/null 2>&1 <<'SQL' || true
delete from public.commerce_coupon_redemptions
where coupon_id in (
  'fa280000-0000-4000-8000-000000000801',
  'fa280000-0000-4000-8000-000000000802'
);
delete from public.commerce_coupons
where id in (
  'fa280000-0000-4000-8000-000000000801',
  'fa280000-0000-4000-8000-000000000802'
);
delete from public.commerce_product_variants where id='fa280000-0000-4000-8000-000000000601';
delete from public.commerce_products where id='fa280000-0000-4000-8000-000000000501';
delete from public.commerce_stores where id='fa280000-0000-4000-8000-000000000201';
delete from public.commerce_workspaces where id='fa280000-0000-4000-8000-000000000101';
delete from auth.users where id='fa280000-0000-4000-8000-000000000001';
SQL
}
cleanup_fixtures

db_psql <<'SQL'
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values('fa280000-0000-4000-8000-000000000001','authenticated','authenticated',
  'coupon-race-owner@example.invalid','',now(),
  '{"provider":"email","providers":["email"]}','{}',now(),now());

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values('fa280000-0000-4000-8000-000000000101','Coupon Race Test','coupon-race-test',
  'fa280000-0000-4000-8000-000000000001','NGN');

insert into public.commerce_stores(id,workspace_id,name,slug,status)
values('fa280000-0000-4000-8000-000000000201',
  'fa280000-0000-4000-8000-000000000101','Coupon Race Store','main','active');

insert into public.commerce_products(id,workspace_id,title,description,status,category)
values('fa280000-0000-4000-8000-000000000501',
  'fa280000-0000-4000-8000-000000000101','Coupon Race Product',
  'Disposable coupon concurrency fixture','active','Footwear');

insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values('fa280000-0000-4000-8000-000000000601',
  'fa280000-0000-4000-8000-000000000101',
  'fa280000-0000-4000-8000-000000000501',
  'COUPON-RACE-001','Default',100000,'NGN');

insert into public.commerce_coupons(
  id,workspace_id,store_id,code,discount_type,value,usage_limit,minimum_subtotal_minor
) values
  ('fa280000-0000-4000-8000-000000000801',
   'fa280000-0000-4000-8000-000000000101',
   'fa280000-0000-4000-8000-000000000201',
   'RACECAP10','percentage',1000,1,0),
  ('fa280000-0000-4000-8000-000000000802',
   'fa280000-0000-4000-8000-000000000101',
   'fa280000-0000-4000-8000-000000000201',
   'REPLAY10','percentage',1000,5,0);
SQL

run_race() {
  local scenario="$1"
  local coupon_id="$2"
  local code="$3"
  local key_a="$4"
  local key_b="$5"
  local app_name="commerce-coupon-$\{scenario}"
  local a_output="$TEMP_DIR/$\{scenario}-a.out"
  local a_error="$TEMP_DIR/$\{scenario}-a.err"
  local b_output="$TEMP_DIR/$\{scenario}-b.out"
  local b_error="$TEMP_DIR/$\{scenario}-b.err"

  echo "Starting $\{scenario} concurrent reservation check"
  docker exec -e "PGAPPNAME=$\{app_name}" -i "$DB_CONTAINER" \
    psql -X -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 \
    >"$a_output" 2>"$a_error" <<SQL &
begin;
select 1 from public.commerce_coupons where id='$\{coupon_id}' for update;
select pg_sleep(1.5);
select public.reserve_commerce_coupon(
  'coupon-race-test','main','$\{code}','$\{ITEMS}'::jsonb,'$\{key_a}'
)::text;
commit;
SQL
  local holder_pid=$!

  # Wait until session A has acquired the coupon row lock and is sleeping while
  # it holds the transaction open. Session B therefore must contend on that row.
  local ready=0
  for _ in $(seq 1 60); do
    ready="$(db_psql -c "select count(*) from pg_stat_activity where application_name='$\{app_name}' and query ilike '%pg_sleep(1.5)%';" | tr -d '[:space:]')"
    if [[ "$ready" == "1" ]]; then
      break
    fi
    sleep 0.05
  done
  if [[ "$ready" != "1" ]]; then
    wait "$holder_pid" || true
    cat "$a_error" >&2
    echo "Coupon race holder did not acquire its lock in time." >&2
    return 1
  fi

  db_psql -c "select public.reserve_commerce_coupon(
    'coupon-race-test','main','$\{code}','$\{ITEMS}'::jsonb,'$\{key_b}'
  )::text;" >"$b_output" 2>"$b_error" || {
    wait "$holder_pid" || true
    cat "$b_error" >&2
    return 1
  }

  wait "$holder_pid" || {
    cat "$a_error" >&2
    return 1
  }

  python3 - "$scenario" "$a_output" "$b_output" <<'PY'
import json
import pathlib
import sys

scenario, a_path, b_path = sys.argv[1:]
def read_result(path: str) -> dict:
    for line in pathlib.Path(path).read_text().splitlines():
        value = line.strip()
        if value.startswith("{"):
            return json.loads(value)
    raise SystemExit(f"No JSON reservation result found in {path}")

a = read_result(a_path)
b = read_result(b_path)
if scenario == "limit":
    if a.get("valid") is not True:
        raise SystemExit(f"First checkout did not reserve the one-use coupon: {a}")
    if b.get("valid") is not False or b.get("error") != "coupon_limit_reached":
        raise SystemExit(f"Concurrent checkout overspent the one-use coupon: {b}")
    print("PASS: concurrent distinct checkouts produced exactly one reservation.")
elif scenario == "idempotency":
    if a.get("valid") is not True or b.get("valid") is not True:
        raise SystemExit(f"Concurrent same-key replay did not return success twice: A={a}, B={b}")
    if not a.get("redemption_id") or a.get("redemption_id") != b.get("redemption_id"):
        raise SystemExit(f"Concurrent same-key replay did not reuse one redemption: A={a}, B={b}")
    print("PASS: concurrent same-key requests returned the same redemption.")
else:
    raise SystemExit(f"Unknown concurrency scenario: {scenario}")
PY
}

run_race "limit" "$LIMIT_COUPON_ID" "RACECAP10" "coupon-race-limit-a" "coupon-race-limit-b"
run_race "idempotency" "$REPLAY_COUPON_ID" "REPLAY10" "coupon-race-replay-same" "coupon-race-replay-same"

count="$(db_psql -c "select count(*) from public.commerce_coupon_redemptions where idempotency_key in ('coupon-race-limit-a','coupon-race-limit-b','coupon-race-replay-same');" | tr -d '[:space:]')"
if [[ "$count" != "2" ]]; then
  echo "Expected one limited-use redemption and one same-key replay redemption; found $\{count}." >&2
  exit 1
fi

echo "Coupon reservation concurrency and idempotency checks passed."
