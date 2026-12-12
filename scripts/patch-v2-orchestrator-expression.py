#!/usr/bin/env python3
"""Patch the malformed reply expression in an exported n8n V2 WF-02."""

import json
import sys
from pathlib import Path


def main() -> None:
    if len(sys.argv) != 4:
        raise SystemExit("usage: patch-v2-orchestrator-expression.py EXPORT SOURCE OUTPUT")
    exported, source, output = map(Path, sys.argv[1:])
    flows = json.loads(exported.read_text(encoding="utf-8"))
    definition = json.loads(source.read_text(encoding="utf-8"))
    name = "SAINSA | AI Orchestrator & Conversation State | V2"
    if not isinstance(flows, list) or len(flows) != 1 or flows[0].get("name") != name:
        raise SystemExit("expected one V2 orchestrator export")
    if definition.get("name") != name:
        raise SystemExit("source workflow mismatch")
    target = "AI Guided Reply Transaction"
    current = [node for node in flows[0]["nodes"] if node["name"] == target]
    desired = [node for node in definition["nodes"] if node["name"] == target]
    if len(current) != 1 or len(desired) != 1:
        raise SystemExit("reply node missing or duplicated")
    old = current[0]["parameters"].get("jsonBody", "")
    new = desired[0]["parameters"].get("jsonBody", "")
    if "context:$json.context||{}}" not in old or "context:$json.context||null" not in new:
        raise SystemExit("unexpected reply expression; inspect the workflow before changing it")
    current[0]["parameters"]["jsonBody"] = new
    output.write_text(json.dumps(flows, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Patched {target} in {flows[0]['id']}; published={flows[0].get('active')}")


if __name__ == "__main__":
    main()
