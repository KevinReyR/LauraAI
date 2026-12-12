#!/usr/bin/env python3
"""Validate one n8n credential in memory without printing its private fields."""

import json
import sys


if len(sys.argv) != 3:
    raise SystemExit("usage: validate-v2-credential-stream.py EXPECTED_ID EXPECTED_NAME")

raw = sys.stdin.read()
credentials = json.loads(raw)
if not isinstance(credentials, list) or len(credentials) != 1:
    raise SystemExit("credential export must contain exactly one item")
credential = credentials[0]
if credential.get("id") != sys.argv[1] or credential.get("name") != sys.argv[2]:
    raise SystemExit("credential ID or name does not match expected source")
if not isinstance(credential.get("data"), dict):
    raise SystemExit("credential export is not decrypted")

sys.stdout.write(raw)
