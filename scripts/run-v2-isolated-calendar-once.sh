#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
test -f "$repo_dir/.env.v2-validation"
db=sainsa-v2-validation-db-1
n8n=sainsa-v2-validation-n8n-1
phone="${1:-+573110000002}"
if [[ ! "$phone" =~ ^\+57311000000[12]$ ]]; then
  printf 'Only fictitious validation numbers may be dispatched\n' >&2
  exit 2
fi
event_kind="${2:-calendar.upsert}"
if [[ "$event_kind" != calendar.upsert && "$event_kind" != calendar.delete ]]; then
  printf 'Only calendar.upsert or calendar.delete may be dispatched\n' >&2
  exit 2
fi
appointment_status=confirmed
if [[ "$event_kind" == calendar.delete ]]; then appointment_status=cancelled; fi
compose=(docker compose --env-file "$repo_dir/.env.v2-validation" \
  -f "$repo_dir/deploy/compose.v2-validation.yaml")
query() { docker exec "$db" psql -U sainsa_validation -d sainsa_v2_validation \
  -t -A -v ON_ERROR_STOP=1 -c "$1"; }

pending="$(query "SELECT count(*) FROM integration_outbox
  WHERE consumer_version=2 AND attempts<5 AND available_at<=now()
    AND (status='pending' OR (status='failed' AND kind NOT LIKE 'whatsapp.%') OR
    (status='processing' AND kind NOT LIKE 'whatsapp.%' AND locked_until<now()));")"
target="$(query "SELECT count(*) FROM integration_outbox o
  JOIN appointments a ON a.id::text=o.payload->>'appointmentId'
  JOIN contacts c ON c.id=a.contact_id
  WHERE o.consumer_version=2 AND o.attempts<5 AND o.available_at<=now()
    AND (o.status IN ('pending','failed') OR
    (o.status='processing' AND o.locked_until<now()))
    AND o.kind='$event_kind' AND a.status='$appointment_status'
    AND c.phone_e164='$phone';")"
if [[ "$pending" != 1 || "$target" != 1 ]]; then
  printf 'Expected one claimable calendar event for the fictitious appointment; total=%s target=%s\n' \
    "$pending" "$target" >&2
  exit 1
fi

mkdir -p "$repo_dir/.data"
backup="$repo_dir/.data/v2-calendar-dispatcher-backup.json"
manual="$repo_dir/.data/v2-calendar-dispatcher-manual.json"
log="$repo_dir/.data/v2-calendar-dispatcher.log"
modified=false
stopped=false
restore() {
  local result=$?
  set +e
  if [[ "$modified" == true ]]; then
    "${compose[@]}" run --rm --no-deps -v "$repo_dir/.data:/probes:ro" \
      n8n import:workflow --input /probes/v2-calendar-dispatcher-backup.json || result=1
  fi
  if [[ "$stopped" == true ]]; then
    "${compose[@]}" up -d n8n >/dev/null || result=1
  fi
  if [[ "$result" == 0 ]]; then rm -f "$backup" "$manual"; fi
  docker exec -u 0 "$n8n" rm -f /tmp/v2-calendar-dispatcher-backup.json >/dev/null 2>&1
  return "$result"
}
trap restore EXIT

docker exec "$n8n" n8n export:workflow --all \
  --output=/tmp/v2-calendar-dispatcher-backup.json >/dev/null
docker cp "$n8n:/tmp/v2-calendar-dispatcher-backup.json" "$backup" >/dev/null
chown 1000:1000 "$backup"
chmod 600 "$backup"
readarray -t ids < <(python3 - "$backup" "$manual" <<'PY'
import json,re,sys
flows=json.load(open(sys.argv[1],encoding='utf-8'))
if len(flows)!=14 or any(w.get('active') is not False for w in flows):
    raise SystemExit('Expected exactly 14 inactive isolated workflows')
def one(name):
    matches=[w for w in flows if w.get('name')==name]
    if len(matches)!=1 or not re.fullmatch(r'[A-Za-z0-9_-]+',str(matches[0].get('id',''))):
        raise SystemExit(f'Isolated workflow missing: {name}')
    return matches[0]
dispatcher=one('SAINSA | Outbox Event Dispatcher | V2')
calendar=one('SAINSA | Google Calendar Sync | V2')
triggers=[n for n in dispatcher['nodes'] if n['name']=='V2 Dispatcher Schedule'
          and n['type']=='n8n-nodes-base.scheduleTrigger']
if len(triggers)!=1:
    raise SystemExit('WF-11 schedule trigger missing')
triggers[0].update(type='n8n-nodes-base.manualTrigger',typeVersion=1,parameters={})
with open(sys.argv[2],'w',encoding='utf-8') as handle:
    json.dump(dispatcher,handle)
print(dispatcher['id'])
print(calendar['id'])
PY
)
if [[ ${#ids[@]} != 2 ]]; then
  printf 'Expected dispatcher and calendar workflow IDs\n' >&2
  exit 1
fi
chown 1000:1000 "$manual"
chmod 600 "$manual"
touch "$log"
chmod 600 "$log"

"${compose[@]}" stop n8n
stopped=true
modified=true
"${compose[@]}" run --rm --no-deps -v "$repo_dir/.data:/probes:ro" \
  n8n import:workflow --input /probes/v2-calendar-dispatcher-manual.json
"${compose[@]}" run --rm --no-deps n8n publish:workflow --id="${ids[1]}"
if ! "${compose[@]}" run --rm --no-deps n8n execute \
  --id="${ids[0]}" --rawOutput >"$log" 2>&1; then
  tail -n 70 "$log"
  exit 1
fi
tail -n 25 "$log"
docker exec "$db" psql -U sainsa_validation -d sainsa_v2_validation \
  -v ON_ERROR_STOP=1 -P pager=off -c "
  SELECT o.kind,o.status,o.external_id,o.last_error,
    a.sync_state,a.calendar_event_id
  FROM integration_outbox o JOIN appointments a
    ON a.id::text=o.payload->>'appointmentId'
  JOIN contacts c ON c.id=a.contact_id
  WHERE o.consumer_version=2 AND o.kind='$event_kind'
    AND c.phone_e164='$phone'
  ORDER BY o.created_at DESC LIMIT 1;"
