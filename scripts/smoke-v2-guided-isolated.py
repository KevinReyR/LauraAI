#!/usr/bin/env python3
"""Queue and inspect a synthetic isolated WF-02 conversation without WhatsApp delivery."""

import json
import random
import subprocess
import sys
import uuid
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / '.data' / 'guided-smoke.json'
ENV = dict(line.split('=', 1) for line in (ROOT / '.env.v2-validation').read_text().splitlines()
           if '=' in line and not line.startswith('#'))
SECRET = ENV['SAINSA_V2_TEST_WORKFLOW_SECRET']


def post(path: str, body: dict) -> dict:
    request = Request('http://127.0.0.1:3001/api/integration/v2/' + path,
                      data=json.dumps(body).encode(),
                      headers={'Content-Type': 'application/json', 'X-Workflow-Secret': SECRET},
                      method='POST')
    with urlopen(request, timeout=20) as result:
        return json.load(result)


if sys.argv[1:] == ['enqueue']:
    number = '+57399' + str(random.randrange(10**8)).zfill(8)
    received = post('inbound', {'events': [{'eventType': 'message',
        'externalId': str(uuid.uuid4()), 'phone': number, 'messageType': 'text',
        'body': '¿Cuánto cuesta SALUD RENAL?'}]})
    item = received['items'][0]
    DATA.write_text(json.dumps({'messageId': item['messageId'],
                                'phone': number, 'phase': 'quote'}))
    print('Synthetic message queued:', item['messageId'])
elif sys.argv[1:] == ['followup']:
    saved = json.loads(DATA.read_text())
    received = post('inbound', {'events': [{'eventType': 'message',
        'externalId': str(uuid.uuid4()), 'phone': saved['phone'],
        'messageType': 'text', 'body': 'Sede'}]})
    item = received['items'][0]
    DATA.write_text(json.dumps({'messageId': item['messageId'],
                                'phone': saved['phone'], 'phase': 'modality'}))
    print('Synthetic follow-up queued:', item['messageId'])
elif sys.argv[1:] == ['check']:
    saved = json.loads(DATA.read_text())
    message_id = saved['messageId']
    if str(uuid.UUID(message_id)) != message_id:
        raise SystemExit('Invalid stored message ID')
    command = ['docker', 'compose', '--env-file', '.env.v2-validation', '-f',
               'deploy/compose.v2-validation.yaml', 'exec', '-T', 'db', 'psql',
               '-U', 'sainsa_validation', '-d', 'sainsa_v2_validation', '-Atc',
               "SELECT m.processing_status||'|'||COALESCE(o.payload->>'text','') "
               "FROM messages m LEFT JOIN integration_outbox o ON "
               "o.dedupe_key='v2-reply:'||m.id::text WHERE m.id='" + message_id + "'"]
    result = subprocess.run(command, cwd=ROOT, text=True, capture_output=True, check=True)
    status, _, answer = result.stdout.strip().partition('|')
    expected = ('SALUD RENAL' in answer and '50.000' in answer
                if saved['phase'] == 'quote' else 'fecha' in answer.lower())
    if status != 'processed' or not expected:
        raise SystemExit('Isolated WF-02 failed: ' + result.stdout.strip())
    print('Isolated WF-02 processed:', answer)
else:
    raise SystemExit('usage: smoke-v2-guided-isolated.py enqueue|followup|check')
