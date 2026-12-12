#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 4 ]]; then
  printf 'usage: %s TRIGGER_ID WHATSAPP_SEND_ID OPENAI_ID CALENDAR_ID\n' "$0" >&2
  exit 2
fi

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export_file="$repo_dir/.data/v2-validation-workflows.json"
bound_file="$repo_dir/.data/v2-validation-workflows-bound.json"
test -f "$export_file"
python3 "$repo_dir/scripts/bind-v2-validation-credentials.py" "$export_file" "$bound_file" "$@"

target_container=sainsa-v2-validation-n8n-1
docker cp "$bound_file" "$target_container:/tmp/v2-validation-workflows-bound.json"
docker exec "$target_container" n8n import:workflow --input /tmp/v2-validation-workflows-bound.json
docker exec -u 0 "$target_container" rm -f /tmp/v2-validation-workflows-bound.json
bash "$repo_dir/scripts/bind-v2-validation-workflows.sh"
