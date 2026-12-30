#!/usr/bin/env bash
set -euo pipefail

: "${GITHUB_WORKSPACE:=$PWD}"
cd "$GITHUB_WORKSPACE"

image="ghcr.io/gitleaks/gitleaks:v8.30.1"
log_opts="--all"

if [[ "${GITHUB_EVENT_NAME:-}" == "pull_request" ]]; then
  base="${GITLEAKS_BASE_SHA:-}"
  head="${GITLEAKS_HEAD_SHA:-}"
  if [[ -z "$base" || -z "$head" ]]; then
    echo "Pull request secret scan requires base and head SHAs." >&2
    exit 1
  fi
  log_opts="$base..$head"
elif [[ "${GITHUB_EVENT_NAME:-}" == "push" ]]; then
  before="${GITLEAKS_BEFORE_SHA:-}"
  head="${GITLEAKS_HEAD_SHA:-}"
  if [[ -n "$before" && "$before" != "0000000000000000000000000000000000000000" && -n "$head" ]]; then
    log_opts="$before..$head"
  fi
fi

echo "Scanning Git history with Gitleaks (redacted output; secrets are never printed)."
docker run --rm --user "$(id -u):$(id -g)" --env HOME=/tmp \
  --volume "$GITHUB_WORKSPACE:/repo:ro" \
  --workdir /repo \
  "$image" git \
  --redact \
  --exit-code 1 \
  --log-opts="$log_opts" \
  .
