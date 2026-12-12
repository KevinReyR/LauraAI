#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
test -f "$repo_dir/.env.v2-validation"
db=sainsa-v2-validation-db-1
n8n=sainsa-v2-validation-n8n-1
compose=(docker compose --env-file "$repo_dir/.env.v2-validation" \
  -f "$repo_dir/deploy/compose.v2-validation.yaml")
appointment_id="$(docker exec "$db" psql -U sainsa_validation -d sainsa_v2_validation \
  -t -A -v ON_ERROR_STOP=1 -c "SELECT a.id FROM appointments a
  JOIN contacts c ON c.id=a.contact_id
  WHERE a.consumer_version=2 AND a.status='confirmed'
    AND c.phone_e164='+573110000002';")"
if [[ ! "$appointment_id" =~ ^[0-9a-f-]{36}$ ]]; then
  printf 'Expected one confirmed fictitious appointment\n' >&2
  exit 1
fi

mkdir -p "$repo_dir/.data"
backup="$repo_dir/.data/v2-calendar-subflow-backup.json"
probe="$repo_dir/.data/v2-calendar-subflow-probe.json"
log="$repo_dir/.data/v2-calendar-subflow-probe.log"
modified=false
stopped=false
restore() {
  local result=$?
  set +e
  if [[ "$modified" == true ]]; then
    "${compose[@]}" run --rm --no-deps -v "$repo_dir/.data:/probes:ro" \
      n8n import:workflow --input /probes/v2-calendar-subflow-backup.json || result=1
  fi
  if [[ "$stopped" == true ]]; then
    "${compose[@]}" up -d n8n >/dev/null || result=1
  fi
  if [[ "$result" == 0 ]]; then rm -f "$backup" "$probe"; fi
  docker exec -u 0 "$n8n" rm -f /tmp/v2-calendar-subflow-backup.json >/dev/null 2>&1
  return "$result"
}
trap restore EXIT

docker exec "$n8n" n8n export:workflow --all \
  --output=/tmp/v2-calendar-subflow-backup.json >/dev/null
docker cp "$n8n:/tmp/v2-calendar-subflow-backup.json" "$backup" >/dev/null
chown 1000:1000 "$backup"
chmod 600 "$backup"
workflow_id="$(python3 - "$backup" "$probe" "$appointment_id" <<'PY'
import json,re,sys
flows=json.load(open(sys.argv[1],encoding='utf-8'))
if len(flows)!=14 or any(w.get('active') is not False for w in flows):
    raise SystemExit('Expected exactly 14 inactive isolated workflows')
matches=[w for w in flows if w.get('name')=='SAINSA | Google Calendar Sync | V2']
if len(matches)!=1 or not re.fullmatch(r'[A-Za-z0-9_-]+',str(matches[0].get('id',''))):
    raise SystemExit('WF-12 not found')
flow=matches[0]
triggers=[n for n in flow['nodes'] if n['name']=='Calendar Input'
          and n['type']=='n8n-nodes-base.executeWorkflowTrigger']
if len(triggers)!=1:
    raise SystemExit('WF-12 input trigger missing')
triggers[0].update(type='n8n-nodes-base.code',typeVersion=2,
                   parameters={'jsCode':
                     "return [{json:{kind:'calendar.upsert',payload:{appointmentId:'"+
                     sys.argv[3]+"'}}}];"})
flow['nodes'].append({'name':'Manual Calendar Probe','type':'n8n-nodes-base.manualTrigger',
                     'typeVersion':1,'position':[-1000,0],'parameters':{}})
flow['connections']['Manual Calendar Probe']={
    'main':[[{'node':'Calendar Input','type':'main','index':0}]]}
with open(sys.argv[2],'w',encoding='utf-8') as handle:
    json.dump(flow,handle)
print(flow['id'])
PY
)"
chown 1000:1000 "$probe"
chmod 600 "$probe"
touch "$log"
chmod 600 "$log"

"${compose[@]}" stop n8n
stopped=true
modified=true
"${compose[@]}" run --rm --no-deps -v "$repo_dir/.data:/probes:ro" \
  n8n import:workflow --input /probes/v2-calendar-subflow-probe.json
if ! "${compose[@]}" run --rm --no-deps n8n execute \
  --id="$workflow_id" --rawOutput >"$log" 2>&1; then
  tail -n 50 "$log"
  exit 1
fi
python3 "$repo_dir/scripts/inspect-v2-calendar-dispatcher-log.py" "$log"
