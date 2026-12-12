#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
env_file="$repo_dir/.env.v2-validation"
compose_file="$repo_dir/deploy/compose.v2-validation.yaml"

if [[ ! -e "$env_file" ]]; then
  umask 077
  cat > "$env_file" <<EOF
SAINSA_V2_TEST_DB_PASSWORD=$(openssl rand -hex 24)
SAINSA_V2_TEST_WORKFLOW_SECRET=$(openssl rand -hex 32)
SAINSA_V2_TEST_N8N_KEY=$(openssl rand -hex 32)
EOF
fi

chmod 600 "$env_file"
compose=(docker compose --env-file "$env_file" -f "$compose_file")

"${compose[@]}" up -d db redis
"${compose[@]}" run --rm --build api node apps/api/dist/migrate.js
"${compose[@]}" exec -T db psql -v ON_ERROR_STOP=1 -U sainsa_validation -d sainsa_v2_validation < "$repo_dir/db/seed_test.sql"
"${compose[@]}" exec -T db psql -v ON_ERROR_STOP=1 -U sainsa_validation -d sainsa_v2_validation < "$repo_dir/db/seed_v2_validation.sql"
"${compose[@]}" up -d --build api n8n

wait_for() {
  local url="$1"
  for ((attempt=1; attempt<=30; attempt++)); do
    if curl --fail --silent --output /dev/null "$url"; then return 0; fi
    sleep 1
  done
  printf 'Service did not become ready: %s\n' "$url" >&2
  return 1
}

wait_for http://127.0.0.1:3001/api/health
wait_for http://127.0.0.1:5679/healthz
printf 'Validation API: '
curl --fail --silent --show-error http://127.0.0.1:3001/api/health
printf '\nValidation n8n: healthy\n'
printf 'Isolated containers are bound to VPS loopback. V2 workflows remain inactive.\n'
