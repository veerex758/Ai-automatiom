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

# Security audit runs can explicitly request the complete repository history.
# This override is used by the dedicated Security Scanning workflow.
if [[ "${GITLEAKS_SCAN_ALL_HISTORY:-false}" == "true" ]]; then
  log_opts="--all"
fi

report_dir="$(mktemp -d "${RUNNER_TEMP:-/tmp}/gitleaks-report.XXXXXX")"
cleanup() { rm -rf "$report_dir"; }
trap cleanup EXIT

echo "Scanning Git history with Gitleaks; raw secret values are never printed."
set +e
docker run --rm --user "$(id -u):$(id -g)" --env HOME=/tmp \
  --volume "$GITHUB_WORKSPACE:/repo:ro" \
  --volume "$report_dir:/report" \
  --workdir /repo \
  "$image" git \
  --redact \
  --report-format json \
  --report-path /report/gitleaks.json \
  --exit-code 1 \
  --log-opts="$log_opts" \
  .
scan_status=$?
set -e

# Print only non-secret finding metadata. Never print Match, Secret, Author,
# Email, or commit Message fields from the Gitleaks report.
if [[ -f "$report_dir/gitleaks.json" ]]; then
  python3 - "$report_dir/gitleaks.json" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as report_file:
    findings = json.load(report_file)

safe_fields = (
    "RuleID",
    "File",
    "StartLine",
    "StartColumn",
    "EndLine",
    "EndColumn",
    "Commit",
    "Date",
    "Fingerprint",
)
print(f"Gitleaks finding count: {len(findings)}")
for number, finding in enumerate(findings, start=1):
    metadata = {key: finding.get(key) for key in safe_fields if finding.get(key) is not None}
    print(f"Finding {number}: " + json.dumps(metadata, ensure_ascii=True, separators=(",", ":")))
PY
else
  echo "Gitleaks did not produce a metadata report." >&2
fi

exit "$scan_status"
