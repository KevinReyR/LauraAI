#!/usr/bin/env bash
set -euo pipefail

phone="${1:-+573110000002}"
if [[ ! "$phone" =~ ^\+57311000000[12]$ ]]; then
  printf 'Only fictitious validation numbers may be inspected\n' >&2
  exit 2
fi
db=sainsa-v2-validation-db-1
psql=(docker exec "$db" psql -U sainsa_validation -d sainsa_v2_validation
  -v ON_ERROR_STOP=1 -P pager=off)

"${psql[@]}" -c "
  SELECT m.direction,m.body,m.processing_status,m.processing_attempts,
    left(coalesce(m.processing_error,''),120) AS processing_error
  FROM messages m JOIN conversations v ON v.id=m.conversation_id
    JOIN contacts c ON c.id=v.contact_id
  WHERE c.phone_e164='$phone' AND m.consumer_version=2
  ORDER BY m.created_at DESC LIMIT 8;"

"${psql[@]}" -c "
  SELECT s.current_intent,s.conversation_stage,s.requested_date,
    s.selected_modality,s.selected_services,s.state_version
  FROM conversation_state s JOIN conversations v ON v.id=s.conversation_id
    JOIN contacts c ON c.id=v.contact_id WHERE c.phone_e164='$phone';"

"${psql[@]}" -c "
  SELECT o.kind,o.status,o.payload->>'text' AS reply
  FROM integration_outbox o WHERE o.consumer_version=2
    AND o.payload->>'to'='$phone'
  ORDER BY o.created_at DESC LIMIT 8;"

"${psql[@]}" -c "
  SELECT ao.code,ao.expires_at,ao.redeemed_at,
    ao.starts_at AT TIME ZONE 'America/Bogota' AS offered_bogota
  FROM appointment_offers ao JOIN contacts c ON c.id=ao.contact_id
  WHERE c.phone_e164='$phone' AND ao.consumer_version=2
  ORDER BY ao.created_at DESC LIMIT 8;"

"${psql[@]}" -c "
  SELECT a.id,a.kind,a.status,a.sync_state,a.calendar_event_id,
    a.starts_at AT TIME ZONE 'America/Bogota' AS starts_bogota
  FROM appointments a JOIN contacts c ON c.id=a.contact_id
  WHERE c.phone_e164='$phone' AND a.consumer_version=2
  ORDER BY a.created_at DESC LIMIT 8;"
