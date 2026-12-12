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
WORKER_PID_FILE="/tmp/commerce-worker-one-${TOKEN}.pid"
cleanup() {
  rm -f "$WORKER_ONE_OUTPUT"
  docker exec "$DB_CONTAINER" rm -f "$WORKER_PID_FILE" >/dev/null 2>&1 || true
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

# Worker one claims the message under a thirty-second visibility lease. Keep
# the psql process alive, verify another worker cannot claim it, then kill the
# first worker process before acknowledgement.
docker exec "$DB_CONTAINER" sh -c "PGAPPNAME=commerce_worker_one psql -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 -c \"select coalesce(string_agg(message_id::text || ':' || read_count::text, ','), '') from public.read_commerce_payment_webhook_jobs(30, 1) where message->>'test_token' = '$TOKEN'; select pg_sleep(30);\" & WORKER_PID=\$!; echo \$WORKER_PID > '$WORKER_PID_FILE'; wait \$WORKER_PID" \
  >"$WORKER_ONE_OUTPUT" &
WORKER_ONE_DOCKER_PID=$!

WORKER_ONE_IN_SLEEP=0
for attempt in $(seq 1 40); do
  ACTIVE_QUERY="$(docker exec "$DB_CONTAINER" psql -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 \
    -c "select count(*) from pg_stat_activity where application_name = 'commerce_worker_one' and state = 'active' and query ilike '%pg_sleep(30)%';" | tr -d '[:space:]')"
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
  -c "select count(*) from public.read_commerce_payment_webhook_jobs(30, 1) where message->>'test_token' = '$TOKEN';" | tr -d '[:space:]')"

if [[ "$WORKER_TWO_COUNT" != "0" ]]; then
  echo "A second worker claimed a message while the first worker's visibility lease was active."
  exit 1
fi

# Verify worker one's claim directly from the disposable PGMQ table while
# the lease is active; stdout from a process killed below is not reliable.
WORKER_ONE_CLAIM="$(docker exec "$DB_CONTAINER" psql -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "select msg_id::text || ':' || read_ct::text from pgmq.q_commerce_payment_webhooks where message->>'test_token' = '$TOKEN' and vt > now();" | tr -d '[:space:]')"
if [[ "$WORKER_ONE_CLAIM" != "${MESSAGE_ID}:1" ]]; then
  echo "Worker one did not uniquely claim the synthetic job. Actual: '$WORKER_ONE_CLAIM'"
  exit 1
fi

WORKER_CONTAINER_PID="$(docker exec "$DB_CONTAINER" cat "$WORKER_PID_FILE" | tr -d '[:space:]')"
if [[ ! "$WORKER_CONTAINER_PID" =~ ^[0-9]+$ ]]; then
  echo "Could not determine the disposable worker process ID."
  exit 1
fi

docker exec "$DB_CONTAINER" kill -KILL "$WORKER_CONTAINER_PID"
wait "$WORKER_ONE_DOCKER_PID" 2>/dev/null || true
docker exec "$DB_CONTAINER" rm -f "$WORKER_PID_FILE" >/dev/null

# The message remains hidden after process death until its real visibility
# timeout elapses. A restarted worker must then receive the same message once.
sleep 31
RECOVERED_CLAIM="$(docker exec -e PGAPPNAME=commerce_worker_two "$DB_CONTAINER" psql -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "select message_id::text || ':' || read_count::text from public.read_commerce_payment_webhook_jobs(30, 1) where message->>'test_token' = '$TOKEN';" | tr -d '[:space:]')"

if [[ "$RECOVERED_CLAIM" != "${MESSAGE_ID}:2" ]]; then
  echo "Killed worker's lease was not recovered exactly once. Actual: '$RECOVERED_CLAIM'"
  exit 1
fi

docker exec "$DB_CONTAINER" psql -qAt -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "select pgmq.archive('commerce_payment_webhooks', ${MESSAGE_ID});" >/dev/null
MESSAGE_ID=""

echo "PASS: second worker was blocked while the first worker was alive; after killing it and waiting for its visibility lease, a restarted worker safely reclaimed the same job once."
