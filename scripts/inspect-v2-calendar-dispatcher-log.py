#!/usr/bin/env python3
"""Summarize a CLI execution without printing claim tokens or patient data."""
import json
from pathlib import Path
import sys

path = Path(sys.argv[1] if len(sys.argv) > 1 else '.data/v2-calendar-dispatcher.log')
raw = path.read_text(encoding='utf-8')
start = raw.find('\n{\n')
if start < 0:
    raise SystemExit('No execution JSON found')
execution = json.loads(raw[start + 1:])
run_data = execution.get('data', {}).get('resultData', {}).get('runData', {})
for name, runs in run_data.items():
    for run in runs:
        outputs = run.get('data', {}).get('main', [])
        counts = [len(branch or []) for branch in outputs]
        error = run.get('error')
        print(f'{name}: outputs={counts}' + (f' error={error.get("message", str(error))}' if error else ''))
        if name in {'Authorize V2 Event', 'Authorized V2 Event', 'Calendar Context',
                    'Calendar Event Only', 'Run Calendar Sync', 'Complete Calendar Event',
                    'Create Calendar Event', 'Update Calendar Event',
                    'Create Result', 'Update Result', 'Calendar Sync Result'}:
            for branch in outputs:
                for item in (branch or [])[:1]:
                    obj = item.get('json') or {}
                    fields = ['authorized', 'kind', 'success', 'obsolete', 'externalId',
                              'error', 'errorCode', 'status', 'message',
                              'startsAt', 'endsAt', 'calendarId', 'eventId']
                    summary = {key: obj[key] for key in fields if key in obj and key != 'error'}
                    error = obj.get('error')
                    if isinstance(error, dict):
                        summary['errorKeys'] = list(error)
                        summary['error'] = {
                            key: str(error[key])[:300]
                            for key in ('message', 'description', 'code', 'httpCode') if key in error
                        }
                    elif error:
                        summary['error'] = str(error)[:300]
                    print('  ' + json.dumps(summary, ensure_ascii=False))
