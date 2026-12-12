#!/usr/bin/env bash
set -euo pipefail

db_container=sainsa-v2-validation-db-1
n8n_container=sainsa-v2-validation-n8n-1
phone='+573110000001'

docker exec "$db_container" psql -U sainsa_validation -d sainsa_v2_validation \
  -v ON_ERROR_STOP=1 -P pager=off -c "
  SELECT m.direction,m.body,m.processing_status,m.processing_attempts,
         m.created_at AT TIME ZONE 'America/Bogota' AS created_bogota
  FROM messages m JOIN conversations v ON v.id=m.conversation_id
    JOIN contacts c ON c.id=v.contact_id
  WHERE c.phone_e164='$phone' AND m.consumer_version=2
  ORDER BY m.created_at DESC LIMIT 8;"

docker exec "$db_container" psql -U sainsa_validation -d sainsa_v2_validation \
  -v ON_ERROR_STOP=1 -P pager=off -c "
  SELECT o.kind,o.status,o.payload->>'text' AS reply
  FROM integration_outbox o
  WHERE o.consumer_version=2 AND o.payload->>'to'='$phone'
  ORDER BY o.created_at DESC LIMIT 8;"

docker exec "$db_container" psql -U sainsa_validation -d sainsa_v2_validation \
  -v ON_ERROR_STOP=1 -P pager=off -c "
  SELECT o.kind,o.status,o.payload->>'to' AS recipient,count(*) AS events
  FROM integration_outbox o WHERE o.consumer_version=2 AND o.status='pending'
  GROUP BY o.kind,o.status,o.payload->>'to' ORDER BY o.kind,recipient;"

docker exec "$n8n_container" n8n export:workflow --all --output=/tmp/v2-inspection.json >/dev/null
tmp_file="$(mktemp)"
trap 'rm -f "$tmp_file"; docker exec -u 0 "$n8n_container" rm -f /tmp/v2-inspection.json >/dev/null 2>&1' EXIT
docker cp "$n8n_container:/tmp/v2-inspection.json" "$tmp_file" >/dev/null
python3 - "$tmp_file" <<'PY'
import json,sys
flows=json.load(open(sys.argv[1],encoding='utf-8'))
print(f"Isolated workflows: {len(flows)}; inactive: {sum(w.get('active') is False for w in flows)}")
if len(flows)!=14 or any(w.get('active') is not False for w in flows):
    raise SystemExit('Unexpected isolated workflow activation')
PY
