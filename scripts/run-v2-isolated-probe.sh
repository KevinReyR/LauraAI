#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 2 ]]; then
  printf 'usage: %s KIND CREDENTIAL_ID [TEST_RECIPIENT] [TEST_MESSAGE]\n' "$0" >&2
  exit 2
fi
kind="$1"
credential_id="$2"
recipient="${3:-}"
message="${*:4}"
case "$kind" in
  openai|calendar-onsite|calendar-home|calendar-onsite-id|calendar-onsite-parity|calendar-onsite-exact|calendar-onsite-lookup|template-lookup|synthetic-greeting) test "$#" -eq 2 ;;
  whatsapp|whatsapp-buttons|synthetic-live-greeting) test "$#" -eq 3 ;;
  synthetic-message) test "$#" -ge 4 && test -n "$recipient" && test -n "$message" ;;
  *) printf 'unknown probe kind\n' >&2; exit 2 ;;
esac
repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
test -f "$repo_dir/.env.v2-validation"
mkdir -p "$repo_dir/.data"
probe_file="$repo_dir/.data/probe-$kind.json"
backup_file="$repo_dir/.data/probe-workflow-backup.json"
compose=(docker compose --env-file "$repo_dir/.env.v2-validation" -f "$repo_dir/deploy/compose.v2-validation.yaml")

restore() {
  local original_status=$?
  set +e
  if [[ -f "$backup_file" && -f "$probe_file" ]]; then
    "${compose[@]}" run --rm --no-deps -v "$repo_dir/.data:/probes:ro" \
      n8n import:workflow --input /probes/probe-workflow-backup.json
    if [[ $? -ne 0 ]]; then
      printf 'WARNING: restore the 14-workflow backup before further testing: %s\n' "$backup_file" >&2
      "${compose[@]}" up -d n8n >/dev/null
      return 1
    fi
  fi
  rm -f "$probe_file" "$backup_file"
  "${compose[@]}" up -d n8n >/dev/null
  return "$original_status"
}
trap restore EXIT

docker exec sainsa-v2-validation-n8n-1 n8n export:workflow --all --output=/tmp/v2-probe-backup.json
docker cp "sainsa-v2-validation-n8n-1:/tmp/v2-probe-backup.json" "$backup_file" >/dev/null
docker exec -u 0 sainsa-v2-validation-n8n-1 rm -f /tmp/v2-probe-backup.json
chown 1000:1000 "$backup_file"
chmod 600 "$backup_file"
probe_id="$(python3 - "$backup_file" <<'PY'
import json,re,sys
flows=json.load(open(sys.argv[1],encoding='utf-8'))
if len(flows)!=14 or any(w.get('active') is not False for w in flows):
    raise SystemExit('expected exactly 14 inactive isolated workflows')
matches=[w for w in flows if w.get('name')=='SAINSA | Error Handler & Observability | V2']
if len(matches)!=1 or not re.fullmatch(r'[A-Za-z0-9_-]+',str(matches[0].get('id',''))):
    raise SystemExit('WF-14 backup ID missing')
print(matches[0]['id'])
PY
)"

"${compose[@]}" stop n8n
args=("$kind" "$credential_id")
if [[ "$kind" == whatsapp || "$kind" == whatsapp-buttons || "$kind" == synthetic-live-greeting || "$kind" == synthetic-message ]]; then args+=("$recipient"); fi
if [[ "$kind" == synthetic-message ]]; then args+=("$message"); fi
"${compose[@]}" run --rm --no-deps --user 0 --entrypoint node \
  -v "$repo_dir/scripts/make-v2-connection-probe.mjs:/probe.mjs:ro" \
  -v "$repo_dir/.data:/probes" \
  n8n /probe.mjs "${args[@]}" "/probes/probe-$kind.json" "$probe_id"
chown 1000:1000 "$probe_file"
if [[ "$kind" == synthetic-greeting || "$kind" == synthetic-live-greeting || "$kind" == synthetic-message ]]; then
  mapfile -t publish_ids < <(python3 - "$backup_file" "$kind" <<'PY'
import json,re,sys
flows=json.load(open(sys.argv[1],encoding='utf-8'))
names=['SAINSA | AI Orchestrator & Conversation State | V2']
if sys.argv[2]=='synthetic-message':
    names += [
      'SAINSA | FAQ & Knowledge Retrieval | V2',
      'SAINSA | Exams Packages & Quotes | V2',
      'SAINSA | On-site Appointments | V2',
      'SAINSA | Home Appointments | V2',
      'SAINSA | Appointment Management | V2',
    ]
for name in names:
    matches=[w for w in flows if w.get('name')==name]
    if len(matches)!=1 or not re.fullmatch(r'[A-Za-z0-9_-]+',str(matches[0].get('id',''))):
        raise SystemExit(f'Workflow missing from isolated backup: {name}')
    print(matches[0]['id'])
PY
  )
  if [[ ${#publish_ids[@]} -lt 1 ]]; then
    printf 'No isolated workflows selected for temporary publication\n' >&2
    exit 1
  fi
fi
"${compose[@]}" run --rm --no-deps \
  -v "$repo_dir/.data:/probes:ro" \
  n8n import:workflow --input "/probes/probe-$kind.json"
if [[ "$kind" == synthetic-greeting || "$kind" == synthetic-live-greeting || "$kind" == synthetic-message ]]; then
  for flow_id in "${publish_ids[@]}"; do
    "${compose[@]}" run --rm --no-deps n8n publish:workflow --id="$flow_id"
  done
fi
"${compose[@]}" run --rm --no-deps \
  n8n execute --id="$probe_id" --rawOutput
