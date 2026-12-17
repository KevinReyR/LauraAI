#!/usr/bin/env python3
"""Patch only the reviewed WhatsApp username nodes in exported n8n workflows."""

import json
import sys
from pathlib import Path

TARGETS = {
    "SAINSA | WhatsApp Gateway | V2": ("Normalize Individual Events", "jsCode"),
    "SAINSA | Outbox Event Dispatcher | V2": ("Send V2 Hour Buttons", "jsonBody"),
}


def main() -> None:
    if len(sys.argv) != 4:
        raise SystemExit("usage: patch-v2-whatsapp-username-workflows.py EXPORT SOURCE OUTPUT")
    export_path, source_path, output_path = map(Path, sys.argv[1:])
    exported = json.loads(export_path.read_text(encoding="utf-8"))
    source = json.loads(source_path.read_text(encoding="utf-8"))
    if not isinstance(exported, list) or len(exported) != 1 or exported[0]["name"] != source["name"]:
        raise SystemExit("expected one matching workflow export")
    flow = exported[0]
    if flow["name"] not in TARGETS:
        raise SystemExit("unexpected workflow")
    node_name, field = TARGETS[flow["name"]]
    current = [node for node in flow["nodes"] if node["name"] == node_name]
    desired = [node for node in source["nodes"] if node["name"] == node_name]
    if len(current) != 1 or len(desired) != 1 or current[0]["type"] != desired[0]["type"]:
        raise SystemExit("node missing or changed type")
    before = current[0]["parameters"].get(field)
    after = desired[0]["parameters"].get(field)
    if not isinstance(before, str) or not isinstance(after, str):
        raise SystemExit("node parameter missing")
    if node_name == "Normalize Individual Events" and "message.from||''" not in before:
        raise SystemExit("live normalizer differs from reviewed version")
    if node_name == "Send V2 Hour Buttons" and "payload.to.replace(/\\D/g,'')" not in before:
        raise SystemExit("live button sender differs from reviewed version")
    current[0]["parameters"][field] = after
    flow["active"] = False
    output_path.write_text(json.dumps(exported, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Patched {flow['id']}: {node_name}")


if __name__ == "__main__":
    main()
