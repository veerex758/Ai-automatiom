#!/usr/bin/env bash
set -euo pipefail

DB_CONTAINER="$(docker ps --format '{{.Names}}' | grep -E '^supabase_db_' | head -n 1 || true)"
if [[ -z "$DB_CONTAINER" ]]; then
  echo "Could not find the local Supabase Postgres container."
  docker ps --format '{{.Names}}'
  exit 1
fi

TOKEN="$(cat /proc/sys/kernel/random/uuid)"
MESSAGE_ID=""
WORKER_ONE_OUTPUT="$(mktemp)"
cleanup() {
  rm -f "$WORKER_ONE_OUTPUT"
  if [[ -n "$MESSAGE_ID" ]]; then
    docker exec "$DB_CONTAINER" psql -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 \
      -c "select pgmq.archive('commerce_payment_webhooks', ${MESSAGE_ID});" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

MESSAGE_ID="$(docker exec "$DB_CONTAINER" psql -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "select pgmq.send('commerce_payment_webhooks', jsonb_build_object('test_token', '$TOKEN'));" | tr -d '[:space:]')"

if [[ ! "$MESSAGE_ID" =~ ^[0-9]+$ ]]; then
  echo "Could not enqueue the synthetic worker-competition message."
  exit 1
fi

# Worker one claims the message and keeps its session open briefly. Its PGMQ
# visibility lease must prevent a second worker from receiving the same job.
docker exec -e PGAPPNAME=commerce_worker_one "$DB_CONTAINER" \
  psql -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "select coalesce(string_agg(message_id::text || ':' || read_count::text, ','), '') from public.read_commerce_payment_webhook_jobs(300, 1) where message->>'test_token' = '$TOKEN'; select pg_sleep(5);" \
  >"$WORKER_ONE_OUTPUT" &
WORKER_ONE_PID=$!

WORKER_ONE_IN_SLEEP=0
for attempt in $(seq 1 40); do
  ACTIVE_QUERY="$(docker exec "$DB_CONTAINER" psql -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 \
    -c "select count(*) from pg_stat_activity where application_name = 'commerce_worker_one' and state = 'active' and query ilike '%pg_sleep(5)%';" | tr -d '[:space:]')"
  if [[ "$ACTIVE_QUERY" == "1" ]]; then
    WORKER_ONE_IN_SLEEP=1
    break
  fi
  sleep 0.1
done

if [[ "$WORKER_ONE_IN_SLEEP" != "1" ]]; then
  echo "Worker one did not enter its protected processing interval."
  exit 1
fi

WORKER_TWO_COUNT="$(docker exec -e PGAPPNAME=commerce_worker_two "$DB_CONTAINER" \
  psql -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "select count(*) from public.read_commerce_payment_webhook_jobs(300, 1) where message->>'test_token' = '$TOKEN';" | tr -d '[:space:]')"

wait "$WORKER_ONE_PID"

WORKER_ONE_CLAIM="$(head -n 1 "$WORKER_ONE_OUTPUT" | tr -d '[:space:]')"
if [[ "$WORKER_ONE_CLAIM" != "${MESSAGE_ID}:1" ]]; then
  echo "Worker one did not uniquely claim the synthetic job. Actual: '$WORKER_ONE_CLAIM'"
  exit 1
fi

if [[ "$WORKER_TWO_COUNT" != "0" ]]; then
  echo "A second worker claimed a message while the first worker's visibility lease was active."
  exit 1
fi

# Simulate worker termination before acknowledgement: expire its lease and
# verify the same message becomes visible with its read counter incremented.
docker exec "$DB_CONTAINER" psql -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "select pgmq.set_vt('commerce_payment_webhooks', ${MESSAGE_ID}, 0);" >/dev/null

RECOVERED_CLAIM="$(docker exec "$DB_CONTAINER" psql -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "select message_id::text || ':' || read_count::text from public.read_commerce_payment_webhook_jobs(300, 1) where message->>'test_token' = '$TOKEN';" | tr -d '[:space:]')"

if [[ "$RECOVERED_CLAIM" != "${MESSAGE_ID}:2" ]]; then
  echo "Lease-expired job was not recovered exactly once. Actual: '$RECOVERED_CLAIM'"
  exit 1
fi

docker exec "$DB_CONTAINER" psql -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "select pgmq.archive('commerce_payment_webhooks', ${MESSAGE_ID});" >/dev/null
MESSAGE_ID=""

echo "PASS: two workers did not receive the same leased message; lease expiry allowed safe redelivery."
