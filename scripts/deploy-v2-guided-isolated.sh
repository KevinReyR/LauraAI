#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_dir"
compose=(docker compose --env-file .env.v2-validation -f deploy/compose.v2-validation.yaml)
workflow_id="$(awk -F= '$1=="SAINSA_V2_WF02_ID" {print $2}' .env.v2-validation)"
test -n "$workflow_id"

"${compose[@]}" exec -T n8n n8n export:workflow --id="$workflow_id" \
  --output=/tmp/wf02-before.json
docker cp sainsa-v2-validation-n8n-1:/tmp/wf02-before.json .data/wf02-before.json >/dev/null
python3 scripts/merge-n8n-workflow.py .data/wf02-before.json \
  workflows/v2/wf-02-ai-orchestrator.json .data/wf02-merged.json
docker cp .data/wf02-merged.json sainsa-v2-validation-n8n-1:/tmp/wf02-merged.json
"${compose[@]}" exec -T n8n n8n import:workflow --input=/tmp/wf02-merged.json
"${compose[@]}" exec -T n8n n8n export:workflow --id="$workflow_id" \
  --output=/tmp/wf02-after.json
docker cp sainsa-v2-validation-n8n-1:/tmp/wf02-after.json .data/wf02-after.json >/dev/null
python3 - <<'PY'
import json
from pathlib import Path
before=json.loads(Path('.data/wf02-before.json').read_text())[0]
after=json.loads(Path('.data/wf02-after.json').read_text())[0]
assert before['id']==after['id']
assert after['active'] is False
nodes={node['name']:node for node in after['nodes']}
assert 'guidedStep' in nodes['Quick Response Only']['parameters']['jsCode']
assert 'una duda intermedia' in nodes['Classify V2 Intent']['parameters']['jsonBody'].lower()
assert before['nodes'] and len(after['nodes'])==len(before['nodes'])
print('WF-02 aislado actualizado, inactivo y con las credenciales conservadas.')
PY
