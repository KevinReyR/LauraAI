#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 2 || $# -gt 3 ]]; then
  printf 'usage: %s KIND CREDENTIAL_ID [TEST_RECIPIENT]\n' "$0" >&2
  exit 2
fi
kind="$1"
credential_id="$2"
recipient="${3:-}"
case "$kind" in
  openai|calendar-onsite|calendar-home) test -z "$recipient" ;;
  whatsapp) test -n "$recipient" ;;
  *) printf 'unknown probe kind\n' >&2; exit 2 ;;
esac
repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
test -f "$repo_dir/.env.v2-validation"
mkdir -p "$repo_dir/.data"
probe_file="$repo_dir/.data/probe-$kind.json"
compose=(docker compose --env-file "$repo_dir/.env.v2-validation" -f "$repo_dir/deploy/compose.v2-validation.yaml")

restore() {
  rm -f "$probe_file"
  "${compose[@]}" up -d n8n >/dev/null
}
trap restore EXIT

"${compose[@]}" stop n8n
args=("$kind" "$credential_id")
if [[ "$kind" == whatsapp ]]; then args+=("$recipient"); fi
"${compose[@]}" run --rm --no-deps --user 0 --entrypoint node \
  -v "$repo_dir/scripts/make-v2-connection-probe.mjs:/probe.mjs:ro" \
  -v "$repo_dir/.data:/probes" \
  n8n /probe.mjs "${args[@]}" "/probes/probe-$kind.json"
chown 1000:1000 "$probe_file"
"${compose[@]}" run --rm --no-deps \
  -v "$repo_dir/.data:/probes:ro" \
  n8n execute --file "/probes/probe-$kind.json" --rawOutput
