#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
test -f "$repo_dir/.env.v2-validation"
mkdir -p "$repo_dir/.data"
backup="$repo_dir/.data/v2-calendar-update-backup.json"
update="$repo_dir/.data/v2-calendar-update.json"
verify="$repo_dir/.data/v2-calendar-update-verify.json"
compose=(docker compose --env-file "$repo_dir/.env.v2-validation" \
  -f "$repo_dir/deploy/compose.v2-validation.yaml")
stopped=false
completed=false
restore() {
  local result=$?
  set +e
  if [[ "$stopped" == true && "$completed" == false && -f "$backup" ]]; then
    "${compose[@]}" run --rm --no-deps -v "$repo_dir/.data:/probes:ro" \
      n8n import:workflow --input /probes/v2-calendar-update-backup.json || result=1
  fi
  if [[ "$stopped" == true ]]; then
    "${compose[@]}" up -d n8n >/dev/null || result=1
  fi
  if [[ "$result" == 0 ]]; then rm -f "$backup" "$update" "$verify"; fi
  return "$result"
}
trap restore EXIT

docker exec sainsa-v2-validation-n8n-1 n8n export:workflow --all \
  --output=/tmp/v2-calendar-update-backup.json >/dev/null
docker cp sainsa-v2-validation-n8n-1:/tmp/v2-calendar-update-backup.json "$backup" >/dev/null
docker exec -u 0 sainsa-v2-validation-n8n-1 rm -f /tmp/v2-calendar-update-backup.json
chown 1000:1000 "$backup"
chmod 600 "$backup"

python3 - "$backup" "$repo_dir/workflows/v2/wf-12-google-calendar-sync.json" "$update" <<'PY'
import json,re,sys
flows=json.load(open(sys.argv[1],encoding='utf-8'))
if len(flows)!=14 or any(flow.get('active') is not False for flow in flows):
    raise SystemExit('Expected exactly 14 inactive isolated workflows')
template=json.load(open(sys.argv[2],encoding='utf-8'))
matches=[flow for flow in flows if flow.get('name')==template.get('name')]
if len(matches)!=1 or not re.fullmatch(r'[A-Za-z0-9_-]+',str(matches[0].get('id',''))):
    raise SystemExit('WF-12 missing in isolated n8n')
previous=matches[0]
template['id']=previous['id']
template['active']=False
previous_nodes={node['name']:node for node in previous['nodes']}
calendar_credentials={node.get('credentials',{}).get('googleCalendarOAuth2Api',{}).get('id')
    for node in previous['nodes'] if node.get('type')=='n8n-nodes-base.googleCalendar'}
calendar_credentials.discard(None)
if len(calendar_credentials)!=1:
    raise SystemExit('Expected exactly one existing Google Calendar credential')
calendar_credential_id=next(iter(calendar_credentials))
for node in template['nodes']:
    if 'credentials' not in node:
        continue
    prior=previous_nodes.get(node['name'],{})
    credentials=prior.get('credentials',{})
    if not credentials and node.get('type')=='n8n-nodes-base.googleCalendar':
        credentials={'googleCalendarOAuth2Api':{
            'id':calendar_credential_id,'name':'Google Calendar account'}}
    if set(credentials)!=set(node['credentials']):
        raise SystemExit(f"Credential binding missing: {node['name']}")
    for value in credentials.values():
        if value.get('id') in (None,'','SELECT_IN_N8N'):
            raise SystemExit(f"Credential ID missing: {node['name']}")
    node['credentials']=credentials
with open(sys.argv[3],'w',encoding='utf-8') as handle:
    json.dump(template,handle)
print('Prepared inactive WF-12 with existing isolated credential binding')
PY
chown 1000:1000 "$update"
chmod 600 "$update"

"${compose[@]}" stop n8n
stopped=true
"${compose[@]}" run --rm --no-deps -v "$repo_dir/.data:/probes:ro" \
  n8n import:workflow --input /probes/v2-calendar-update.json
touch "$verify"
chown 1000:1000 "$verify"
chmod 600 "$verify"
"${compose[@]}" run --rm --no-deps -v "$repo_dir/.data:/probes" \
  n8n export:workflow --all --output=/probes/v2-calendar-update-verify.json >/dev/null
python3 - "$verify" <<'PY'
import json,sys
flows=json.load(open(sys.argv[1],encoding='utf-8'))
if len(flows)!=14 or any(flow.get('active') is not False for flow in flows):
    raise SystemExit('Workflow update changed isolated active state')
matches=[flow for flow in flows if flow.get('name')=='SAINSA | Google Calendar Sync | V2']
if len(matches)!=1:
    raise SystemExit('Updated WF-12 missing')
nodes={node['name']:node for node in matches[0]['nodes']}
for name in ('Switch Calendar Action','Switch Create Outcome','Switch Move Outcome',
             'Switch Move Recovery Outcome'):
    if nodes.get(name,{}).get('type')!='n8n-nodes-base.switch':
        raise SystemExit(f'Calendar route missing: {name}')
for node in nodes.values():
    if node['type']=='n8n-nodes-base.googleCalendar':
        cred=node.get('credentials',{}).get('googleCalendarOAuth2Api',{})
        if not cred.get('id') or cred['id']=='SELECT_IN_N8N':
            raise SystemExit('Google Calendar credential was not retained')
print('Verified updated WF-12 and 14 inactive workflows')
PY
completed=true
