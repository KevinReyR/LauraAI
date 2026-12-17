#!/usr/bin/env python3
"""Patch only the reviewed WhatsApp username nodes in exported n8n workflows."""

import json
import sys
from pathlib import Path

TARGETS = {
    "SAINSA | WhatsApp Gateway | V2": (("Normalize Individual Events", "jsCode"),),
    "SAINSA | Outbox Event Dispatcher | V2": (
        ("Send V2 Hour Buttons", "jsonBody"),
        ("Send V2 Text", "parameters"),
        ("Send Approved Reminder Template", "parameters"),
        ("Send V2 Result Notice", "parameters"),
        ("Send V2 Protected PDF", "parameters"),
    ),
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
    for node_name, field in TARGETS[flow["name"]]:
        current = [node for node in flow["nodes"] if node["name"] == node_name]
        desired = [node for node in source["nodes"] if node["name"] == node_name]
        if len(current) != 1 or len(desired) != 1:
            raise SystemExit("node missing")
        before_node, after_node = current[0], desired[0]
        if field == "parameters":
            if before_node["type"] not in ("n8n-nodes-base.whatsApp", "n8n-nodes-base.httpRequest"):
                raise SystemExit("live text sender differs from reviewed version")
            if after_node["type"] != "n8n-nodes-base.httpRequest":
                raise SystemExit("source text sender is not HTTP")
            before_node.update({key: after_node[key] for key in
                ("type", "typeVersion", "parameters", "credentials", "onError")})
            continue
        if before_node["type"] != after_node["type"]:
            raise SystemExit("node type differs")
        before = before_node["parameters"].get(field)
        after = after_node["parameters"].get(field)
        if not isinstance(before, str) or not isinstance(after, str):
            raise SystemExit("node parameter missing")
        if node_name == "Normalize Individual Events" and "message.from||''" not in before and "message.from_user_id" not in before:
            raise SystemExit("live normalizer differs from reviewed version")
        if node_name == "Send V2 Hour Buttons" and "payload.to.replace(/\\D/g,'')" not in before and "payload.to.startsWith('+')" not in before:
            raise SystemExit("live button sender differs from reviewed version")
        before_node["parameters"][field] = after
    if flow["name"] == "SAINSA | Outbox Event Dispatcher | V2":
        upload = [node for node in source["nodes"] if node["name"] == "Upload V2 Protected PDF"]
        if len(upload) != 1:
            raise SystemExit("source upload node missing")
        if not any(node["name"] == upload[0]["name"] for node in flow["nodes"]):
            flow["nodes"].append(upload[0])
        for name in ("Download V2 PDF", "Upload V2 Protected PDF", "Send V2 Protected PDF"):
            flow["connections"][name] = source["connections"][name]
    flow["active"] = False
    output_path.write_text(json.dumps(exported, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Patched {flow['id']}: {', '.join(name for name, _ in TARGETS[flow['name']])}")


if __name__ == "__main__":
    main()
