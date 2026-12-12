#!/usr/bin/env python3
"""Patch only reviewed conversation nodes in an exported n8n V2 workflow."""

import json
import sys
from pathlib import Path


NODES = {
    "SAINSA | AI Orchestrator & Conversation State | V2": [
        "Quick Response Only", "Needs Intent Model", "AI Guided Reply Transaction"
    ],
    "SAINSA | Outbox Event Dispatcher | V2": [
        "Authorized V2 Event", "Obsolete V2 Event"
    ],
}


def main() -> None:
    if len(sys.argv) != 4:
        raise SystemExit("usage: patch-v2-conversation-workflow.py EXPORT SOURCE OUTPUT")
    exported, source, output = map(Path, sys.argv[1:])
    flows = json.loads(exported.read_text(encoding="utf-8"))
    definition = json.loads(source.read_text(encoding="utf-8"))
    if not isinstance(flows, list) or len(flows) != 1 or flows[0].get("name") != definition.get("name"):
        raise SystemExit("expected one matching workflow export and source")
    name = flows[0]["name"]
    if name not in NODES:
        raise SystemExit("refusing to patch an unexpected workflow")
    for node_name in NODES[name]:
        current = [node for node in flows[0]["nodes"] if node["name"] == node_name]
        desired = [node for node in definition["nodes"] if node["name"] == node_name]
        if len(current) != 1 or len(desired) != 1 or current[0]["type"] != desired[0]["type"]:
            raise SystemExit(f"node missing, duplicated or changed type: {node_name}")
        field = "jsonBody" if node_name == "AI Guided Reply Transaction" else "jsCode"
        if field not in current[0]["parameters"] or field not in desired[0]["parameters"]:
            raise SystemExit(f"parameter missing: {node_name}.{field}")
        current[0]["parameters"][field] = desired[0]["parameters"][field]
    output.write_text(json.dumps(flows, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Patched {len(NODES[name])} nodes in {flows[0]['id']}; published={flows[0].get('active')}")


if __name__ == "__main__":
    main()
