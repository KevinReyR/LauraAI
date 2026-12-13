"""Merge a generated workflow into an exported n8n workflow, preserving live bindings.

Usage: python3 scripts/merge-n8n-workflow.py EXISTING TEMPLATE OUTPUT
The output is an inactive workflow intended for n8n import:workflow.
"""
import copy
import json
import sys

existing_path, template_path, output_path = sys.argv[1:4]
with open(existing_path, encoding="utf-8") as handle:
    exported = json.load(handle)
existing = exported[0] if isinstance(exported, list) else exported
with open(template_path, encoding="utf-8") as handle:
    template = json.load(handle)

merged = copy.deepcopy(existing)
previous_nodes = {node["name"]: node for node in existing["nodes"]}
merged["nodes"] = copy.deepcopy(template["nodes"])
for node in merged["nodes"]:
    previous = previous_nodes.get(node["name"])
    if previous and previous.get("credentials"):
        node["credentials"] = previous["credentials"]
    for credentials in node.get("credentials", {}).values():
        if credentials.get("id") == "SELECT_IN_N8N":
            raise SystemExit(f"Missing credential binding for {node['name']}")
merged["connections"] = template["connections"]
merged["settings"] = template["settings"]
merged["active"] = False
merged["pinData"] = {}
with open(output_path, "w", encoding="utf-8") as handle:
    json.dump([merged], handle, ensure_ascii=False)
print(f"Merged workflow {merged['id']} with {len(merged['nodes'])} nodes")
