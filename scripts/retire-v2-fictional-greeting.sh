#!/usr/bin/env bash
set -euo pipefail

docker exec sainsa-v2-validation-db-1 psql -U sainsa_validation -d sainsa_v2_validation \
  -v ON_ERROR_STOP=1 -P pager=off -c "
  BEGIN;
  UPDATE messages m SET processing_status='processed',processed_at=now(),
    processing_error='SYNTHETIC_RETIRED'
  FROM conversations v JOIN contacts c ON c.id=v.contact_id
  WHERE m.conversation_id=v.id AND c.phone_e164='+573110000001'
    AND m.consumer_version=2 AND m.direction='inbound'
    AND m.processing_status='unprocessed';
  UPDATE integration_outbox SET status='done',last_error='SYNTHETIC_RETIRED',
    updated_at=now()
  WHERE consumer_version=2 AND status='pending'
    AND payload->>'to'='+573110000001';
  COMMIT;"
