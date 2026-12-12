#!/usr/bin/env bash
set -euo pipefail

# Read-only, redacted topology report. Never print container environment or secrets.
python3 - <<'PY'
import json
import subprocess

for name in ('n8n-traefik-1', 'n8n-n8n-1', 'sainsa-v2-validation-n8n-1'):
    raw = subprocess.check_output(['docker', 'inspect', name], text=True)
    item = json.loads(raw)[0]
    labels = item['Config'].get('Labels') or {}
    selected_labels = {
        key: value for key, value in labels.items()
        if key.startswith('traefik.') or key in (
            'com.docker.compose.project.working_dir',
            'com.docker.compose.project.config_files',
        )
    }
    print(json.dumps({
        'container': name,
        'compose_and_route_labels': selected_labels,
        'mounts': [
            {'source': mount['Source'], 'destination': mount['Destination'],
             'type': mount['Type'], 'rw': mount['RW']}
            for mount in item['Mounts']
        ],
        'networks': list(item['NetworkSettings']['Networks']),
        'published_ports': item['NetworkSettings'].get('Ports'),
    }, indent=2, ensure_ascii=False))
PY
