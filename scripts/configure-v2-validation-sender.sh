#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 || ! "$1" =~ ^[0-9]{10,20}$ ]]; then
  printf 'usage: %s TEST_PHONE_NUMBER_ID\n' "$0" >&2
  exit 2
fi

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
env_file="$repo_dir/.env.v2-validation"
test -f "$env_file"
python3 - "$env_file" "$1" <<'PY'
from pathlib import Path
import os, sys
path = Path(sys.argv[1])
key = 'SAINSA_V2_TEST_WA_PHONE_ID'
lines = [line for line in path.read_text().splitlines() if not line.startswith(key + '=')]
lines.append(f'{key}={sys.argv[2]}')
temporary = path.with_name(path.name + '.tmp')
temporary.write_text('\n'.join(lines) + '\n')
os.chmod(temporary, 0o600)
temporary.replace(path)
PY

docker compose --env-file "$env_file" -f "$repo_dir/deploy/compose.v2-validation.yaml" \
  up -d --no-deps --force-recreate n8n
actual="$(docker exec sainsa-v2-validation-n8n-1 printenv SAINSA_WA_PHONE_ID)"
test "$actual" = "$1"
printf 'Isolated n8n sender ID configured and verified.\n'
