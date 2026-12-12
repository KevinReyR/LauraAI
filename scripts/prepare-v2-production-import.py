#!/usr/bin/env python3
"""Build an inactive V2 import after checking the live n8n inventory."""

import json
import os
import re
import sys
from pathlib import Path


def main() -> None:
    if len(sys.argv) != 8:
        raise SystemExit(
            "usage: prepare-v2-production-import.py EXISTING_EXPORT WORKFLOW_DIR OUTPUT "
            "TRIGGER_ID SEND_ID OPENAI_ID CALENDAR_ID"
        )
    existing_path, workflow_dir, output_path = map(Path, sys.argv[1:4])
    names = (
        "WhatsApp OAuth account 2",
        "WhatsApp account",
        "OpenAi account",
        "Google Calendar account",
    )
    credentials = dict(zip(names, sys.argv[4:], strict=True))
    if any(not re.fullmatch(r"[A-Za-z0-9_-]+", value)
           for value in credentials.values()):
        raise SystemExit("invalid credential ID")

    existing = json.loads(existing_path.read_text(encoding="utf-8"))
    if not isinstance(existing, list):
        raise SystemExit("existing n8n export must be an array")
    v1 = [flow for flow in existing if flow.get("name", "").startswith("SAINSA | ")
          and flow.get("name", "").endswith("| PILOTO")]
    if len(v1) != 3 or any(flow.get("active") is not False for flow in v1):
        raise SystemExit("expected all three SAINSA V1 workflows to be inactive")
    if any(flow.get("name", "").endswith("| V2") for flow in existing):
        raise SystemExit("V2 workflows already exist; inspect before importing again")

    paths = sorted(workflow_dir.glob("wf-*.json"))
    if len(paths) != 14:
        raise SystemExit(f"expected 14 V2 workflows, found {len(paths)}")
    workflows = [json.loads(path.read_text(encoding="utf-8")) for path in paths]
    if len({flow.get("name") for flow in workflows}) != 14:
        raise SystemExit("duplicate V2 workflow name")
    counts = dict.fromkeys(names, 0)
    for flow in workflows:
        if flow.get("active") is not False or not flow.get("name", "").endswith("| V2"):
            raise SystemExit(f"unsafe V2 source: {flow.get('name')}")
        for node in flow.get("nodes", []):
            for credential in node.get("credentials", {}).values():
                name = credential.get("name")
                if name not in credentials:
                    raise SystemExit(f"unexpected credential in {node.get('name')}: {name}")
                credential["id"] = credentials[name]
                counts[name] += 1
    if any(count == 0 for count in counts.values()):
        raise SystemExit(f"missing credential references: {counts}")

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(workflows, ensure_ascii=False), encoding="utf-8")
    os.chmod(output_path, 0o600)
    print(f"Prepared 14 inactive V2 workflows; bound {sum(counts.values())} credential references.")


if __name__ == "__main__":
    main()
