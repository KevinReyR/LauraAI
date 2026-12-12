#!/usr/bin/env python3
"""Patch only the V2 reminder template node in an exported n8n WF-11."""

import json
import sys
from pathlib import Path


def main() -> None:
    if len(sys.argv) != 4:
        raise SystemExit("usage: patch-v2-reminder-workflow.py EXPORT SOURCE OUTPUT")
    exported, source, output = map(Path, sys.argv[1:])
    flows = json.loads(exported.read_text(encoding="utf-8"))
    if not isinstance(flows, list) or len(flows) != 1:
        raise SystemExit("expected one exported workflow")
    flow = flows[0]
    definition = json.loads(source.read_text(encoding="utf-8"))
    expected = "SAINSA | Outbox Event Dispatcher | V2"
    if flow.get("name") != expected or definition.get("name") != expected:
        raise SystemExit("refusing to patch a different workflow")
    node_name = "Send Approved Reminder Template"
    current = [node for node in flow["nodes"] if node["name"] == node_name]
    desired = [node for node in definition["nodes"] if node["name"] == node_name]
    if len(current) != 1 or len(desired) != 1:
        raise SystemExit("reminder template node missing or duplicated")
    if current[0]["parameters"].get("operation") != "sendTemplate":
        raise SystemExit("unexpected reminder operation")
    if current[0].get("credentials", {}).get("whatsAppApi", {}).get("name") != "WhatsApp account":
        raise SystemExit("expected the WhatsApp account output credential")
    current[0]["parameters"]["template"] = desired[0]["parameters"]["template"]
    current[0]["parameters"]["components"] = desired[0]["parameters"]["components"]
    output.write_text(json.dumps(flows, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Patched {node_name} in {flow['id']}; published={flow.get('active')}")


if __name__ == "__main__":
    main()
