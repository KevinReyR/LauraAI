#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
test -f "$repo_dir/.env.v2-validation"
docker exec -i sainsa-v2-validation-db-1 \
  psql -v ON_ERROR_STOP=1 -U sainsa_validation -d sainsa_v2_validation \
  < "$repo_dir/db/seed_v2_validation.sql"
docker exec sainsa-v2-validation-db-1 \
  psql -t -A -v ON_ERROR_STOP=1 -U sainsa_validation -d sainsa_v2_validation \
  -c "SELECT count(*) FROM v2_coverage_zones z JOIN v2_exams e ON e.home_eligible=true
    JOIN services s ON s.id=e.service_id WHERE z.municipality='Municipio ficticio'
    AND z.neighborhood='Barrio ficticio' AND z.active=true
    AND s.name='DEMO: Hemograma piloto';"
