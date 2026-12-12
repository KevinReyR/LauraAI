#!/usr/bin/env python3
"""Patch the existing inactive production gateway with its stable webhook ID."""

import json
import os
import re
import sys
from pathlib import Path


def main() -> None:
    if len(sys.argv) != 4:
        raise SystemExit("usage: update-v2-production-gateway.py FULL_EXPORT SOURCE OUTPUT")
    export_path, source_path, output_path = map(Path, sys.argv[1:])
    flows = json.loads(export_path.read_text(encoding="utf-8"))
    matches = [flow for flow in flows if flow.get("name") == "SAINSA | WhatsApp Gateway | V2"]
    if len(matches) != 1 or matches[0].get("active") is not False:
        raise SystemExit("expected one inactive production V2 gateway")
    source = json.loads(source_path.read_text(encoding="utf-8"))
    if source.get("name") != matches[0]["name"] or source.get("active") is not False:
        raise SystemExit("unsafe gateway source")
    old = [node for node in matches[0]["nodes"] if node.get("type") == "n8n-nodes-base.whatsAppTrigger"]
    new = [node for node in source["nodes"] if node.get("type") == "n8n-nodes-base.whatsAppTrigger"]
    if len(old) != 1 or len(new) != 1 or old[0].get("id") != new[0].get("id"):
        raise SystemExit("WhatsApp trigger node mismatch")
    if old[0].get("credentials", {}).get("whatsAppTriggerApi", {}).get("name") != "WhatsApp OAuth account 2":
        raise SystemExit("unexpected production trigger credential")
    webhook_id = new[0].get("webhookId")
    if not isinstance(webhook_id, str) or not re.fullmatch(r"[0-9a-f-]{36}", webhook_id):
        raise SystemExit("source webhookId missing")
    old[0]["webhookId"] = webhook_id
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps([matches[0]], ensure_ascii=False), encoding="utf-8")
    os.chmod(output_path, 0o600)
    print("Prepared one inactive gateway update with stable webhookId.")


if __name__ == "__main__":
    main()
