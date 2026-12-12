#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 4 ]]; then
  printf 'usage: %s TRIGGER_ID WHATSAPP_SEND_ID OPENAI_ID CALENDAR_ID\n' "$0" >&2
  exit 2
fi

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source_container=n8n-n8n-1
target_container=sainsa-v2-validation-n8n-1
temporary_file="/tmp/sainsa-v2-credential-$$.json"
ids=("$1" "$2" "$3" "$4")
names=("WhatsApp OAuth account 2" "WhatsApp account" "OpenAi account" "Google Calendar account")

cleanup() {
  docker exec "$source_container" rm -f "$temporary_file" >/dev/null 2>&1 || true
  docker exec "$target_container" rm -f "$temporary_file" >/dev/null 2>&1 || true
}
trap cleanup EXIT

for index in 0 1 2 3; do
  credential_id="${ids[$index]}"
  credential_name="${names[$index]}"
  if [[ ! "$credential_id" =~ ^[A-Za-z0-9_-]+$ ]]; then
    printf 'Invalid credential ID argument.\n' >&2
    exit 2
  fi

  docker exec "$source_container" sh -c \
    'umask 077; n8n export:credentials --id "$1" --decrypted --output "$2" >/dev/null' \
    sh "$credential_id" "$temporary_file"

  docker exec "$source_container" cat "$temporary_file" |
    python3 "$repo_dir/scripts/validate-v2-credential-stream.py" "$credential_id" "$credential_name" |
    docker exec -i "$target_container" sh -c 'umask 077; cat > "$1"' sh "$temporary_file"

  docker exec "$target_container" n8n import:credentials --input "$temporary_file" >/dev/null
  cleanup
  printf 'Imported into isolated n8n: %s\n' "$credential_name"
done

printf 'Only four named credentials were transferred. Temporary plaintext copies were removed.\n'
