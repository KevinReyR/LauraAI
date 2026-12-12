#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export_file="$repo_dir/.data/v2-production-after-import.json"
test -f "$export_file"
test -f /docker/n8n/sainsa.env
test -f "$repo_dir/deploy/.env"

pending_v1="$(docker exec sainsa-pilot-db-1 psql -U sainsa -d sainsa -Atc \
  "SELECT count(*) FROM integration_outbox WHERE consumer_version=1
   AND status IN ('pending','processing');")"
if [[ "$pending_v1" != 0 ]]; then
  printf 'V1 still has %s pending or processing outbox events\n' "$pending_v1" >&2
  exit 1
fi
docker exec sainsa-pilot-api-1 sh -c \
  'test "$SAINSA_V2_RESULTS_ENABLED" = false && test "$SAINSA_V2_REMINDERS_ENABLED" = false'

mapfile -t workflow_ids < <(python3 - "$export_file" <<'PY'
import json,sys
flows=json.load(open(sys.argv[1],encoding='utf-8'))
by_name={flow['name']:flow for flow in flows}
v1=[flow for flow in flows if flow['name'].startswith('SAINSA | ')
    and flow['name'].endswith('| PILOTO')]
v2=[flow for flow in flows if flow['name'].endswith('| V2')]
if len(v1)!=3 or any(flow['active'] for flow in v1):
    raise SystemExit('SAINSA V1 must be inactive')
if len(v2)!=14 or any(flow['active'] for flow in v2):
    raise SystemExit('the 14 imported V2 workflows must be inactive')
names={
    1:'WhatsApp Gateway',2:'AI Orchestrator & Conversation State',
    3:'FAQ & Knowledge Retrieval',4:'Exams Packages & Quotes',
    5:'On-site Appointments',6:'Home Appointments',7:'Appointment Management',
    8:'Human Handoff',11:'Outbox Event Dispatcher',12:'Google Calendar Sync',
    13:'Knowledge RAG Indexer',14:'Error Handler & Observability',
}
for number in (2,3,4,5,6,7,8,12,13,14,11,1):
    name=f'SAINSA | {names[number]} | V2'
    flow=by_name.get(name)
    if not flow or flow['active']:
        raise SystemExit(f'missing or active workflow: {name}')
    print(flow['id'])
PY
)
if [[ ${#workflow_ids[@]} != 12 ]]; then
  printf 'Expected 12 production workflow IDs, found %s\n' "${#workflow_ids[@]}" >&2
  exit 1
fi

published=()
rollback() {
  local result=$?
  if [[ "$result" != 0 ]]; then
    for id in "${published[@]}"; do
      docker exec n8n-n8n-1 n8n unpublish:workflow --id="$id" >/dev/null 2>&1 || true
    done
    (cd /docker/n8n && docker compose -f docker-compose.yml up -d --force-recreate n8n) >/dev/null 2>&1 || true
    printf 'Activation failed; attempted to unpublish the V2 workflows that were changed. Inspect n8n before retrying.\n' >&2
  fi
}
trap rollback EXIT

for id in "${workflow_ids[@]}"; do
  docker exec n8n-n8n-1 n8n publish:workflow --id="$id" >/dev/null
  published+=("$id")
done
(cd /docker/n8n && docker compose -f docker-compose.yml up -d --force-recreate n8n) >/dev/null
printf 'Published 12 V2 workflows; WF-09 results and WF-10 reminders remain inactive.\n'
