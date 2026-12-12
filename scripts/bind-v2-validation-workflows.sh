#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
env_file="$repo_dir/.env.v2-validation"
compose_file="$repo_dir/deploy/compose.v2-validation.yaml"
export_file="$repo_dir/.data/v2-validation-workflows.json"

test -f "$env_file"
mkdir -p "$(dirname "$export_file")"
compose=(docker compose --env-file "$env_file" -f "$compose_file")

"${compose[@]}" exec -T n8n n8n export:workflow --all --output=/tmp/v2-validation-workflows.json
docker cp sainsa-v2-validation-n8n-1:/tmp/v2-validation-workflows.json "$export_file" >/dev/null
python3 "$repo_dir/scripts/configure-v2-validation-workflows.py" \
  "$export_file" "$repo_dir/workflows/v2" "$env_file"
"${compose[@]}" up -d --force-recreate n8n
printf 'Subworkflow IDs are now configured in isolated n8n only.\n'
