#!/usr/bin/env bash
set -euo pipefail

recipient='+573167468566'
repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
test -f "$repo_dir/.env.v2-validation"
db_container=sainsa-v2-validation-db-1
n8n_container=sainsa-v2-validation-n8n-1
compose=(docker compose --env-file "$repo_dir/.env.v2-validation" \
  -f "$repo_dir/deploy/compose.v2-validation.yaml")

pending="$(docker exec "$db_container" psql -U sainsa_validation -d sainsa_v2_validation \
  -t -A -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM integration_outbox
  WHERE consumer_version=2 AND status='pending';")"
target="$(docker exec "$db_container" psql -U sainsa_validation -d sainsa_v2_validation \
  -t -A -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM integration_outbox
  WHERE consumer_version=2 AND status='pending'
    AND kind='whatsapp.assistant.reply' AND payload->>'to'='$recipient';")"
if [[ "$pending" != 1 || "$target" != 1 ]]; then
  printf 'Expected exactly one pending V2 reply to the test recipient; found total=%s target=%s\n' \
    "$pending" "$target" >&2
  exit 1
fi

mkdir -p "$repo_dir/.data"
backup_file="$repo_dir/.data/v2-dispatcher-backup.json"
manual_file="$repo_dir/.data/v2-dispatcher-manual.json"
log_file="$repo_dir/.data/v2-dispatcher-probe.log"
modified=false
stopped=false
restore() {
  local original_status=$?
  set +e
  if [[ "$modified" == true ]]; then
    "${compose[@]}" run --rm --no-deps -v "$repo_dir/.data:/probes:ro" \
      n8n import:workflow --input /probes/v2-dispatcher-backup.json || original_status=1
  fi
  if [[ "$stopped" == true ]]; then
    "${compose[@]}" up -d n8n >/dev/null || original_status=1
  fi
  if [[ "$original_status" == 0 ]]; then rm -f "$backup_file" "$manual_file"; fi
  docker exec -u 0 "$n8n_container" rm -f /tmp/v2-dispatcher-backup.json >/dev/null 2>&1
  return "$original_status"
}
trap restore EXIT

docker exec "$n8n_container" n8n export:workflow --all --output=/tmp/v2-dispatcher-backup.json >/dev/null
docker cp "$n8n_container:/tmp/v2-dispatcher-backup.json" "$backup_file" >/dev/null
chown 1000:1000 "$backup_file"
chmod 600 "$backup_file"
dispatcher_id="$(python3 - "$backup_file" "$manual_file" <<'PY'
import json,re,sys
flows=json.load(open(sys.argv[1],encoding='utf-8'))
if len(flows)!=14 or any(w.get('active') is not False for w in flows):
    raise SystemExit('Expected exactly 14 inactive isolated workflows')
matches=[w for w in flows if w.get('name')=='SAINSA | Outbox Event Dispatcher | V2']
if len(matches)!=1 or not re.fullmatch(r'[A-Za-z0-9_-]+',str(matches[0].get('id',''))):
    raise SystemExit('WF-11 not found')
flow=matches[0]
triggers=[n for n in flow['nodes'] if n['name']=='V2 Dispatcher Schedule'
          and n['type']=='n8n-nodes-base.scheduleTrigger']
if len(triggers)!=1:
    raise SystemExit('WF-11 schedule trigger missing')
triggers[0]['type']='n8n-nodes-base.manualTrigger'
triggers[0]['typeVersion']=1
triggers[0]['parameters']={}
with open(sys.argv[2],'w',encoding='utf-8') as handle:
    json.dump(flow,handle)
print(flow['id'])
PY
)"
chown 1000:1000 "$manual_file"
chmod 600 "$manual_file"
touch "$log_file"
chmod 600 "$log_file"
"${compose[@]}" stop n8n
stopped=true
modified=true
"${compose[@]}" run --rm --no-deps -v "$repo_dir/.data:/probes:ro" \
  n8n import:workflow --input /probes/v2-dispatcher-manual.json
if ! "${compose[@]}" run --rm --no-deps n8n execute \
  --id="$dispatcher_id" --rawOutput >"$log_file" 2>&1; then
  tail -n 50 "$log_file"
  exit 1
fi
tail -n 20 "$log_file"
docker exec "$db_container" psql -U sainsa_validation -d sainsa_v2_validation \
  -v ON_ERROR_STOP=1 -P pager=off -c "
  SELECT kind,status,external_id,last_error FROM integration_outbox
  WHERE consumer_version=2 AND payload->>'to'='$recipient'
  ORDER BY created_at DESC LIMIT 1;"
