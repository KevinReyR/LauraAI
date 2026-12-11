#!/usr/bin/env python3
"""Replace credential placeholders in an isolated n8n workflow export."""

import json
import re
import sys
from pathlib import Path


def main() -> None:
    if len(sys.argv) != 7:
        raise SystemExit(
            "usage: bind-v2-validation-credentials.py EXPORT OUTPUT "
            "TRIGGER_ID WHATSAPP_SEND_ID OPENAI_ID CALENDAR_ID"
        )
    export_path, output_path = map(Path, sys.argv[1:3])
    names = (
        "WhatsApp OAuth account 2",
        "WhatsApp account",
        "OpenAi account",
        "Google Calendar account",
    )
    mapping = dict(zip(names, sys.argv[3:], strict=True))
    if any(not re.fullmatch(r"[A-Za-z0-9_-]+", value) for value in mapping.values()):
        raise SystemExit("invalid credential ID")

    workflows = json.loads(export_path.read_text(encoding="utf-8"))
    if not isinstance(workflows, list) or len(workflows) != 14:
        raise SystemExit("expected 14 isolated workflows")
    counts = dict.fromkeys(names, 0)
    for workflow in workflows:
        if workflow.get("active") is not False:
            raise SystemExit(f"active workflow: {workflow.get('name')}")
        for node in workflow.get("nodes", []):
            for credential in node.get("credentials", {}).values():
                name = credential.get("name")
                if name not in mapping:
                    raise SystemExit(f"unexpected credential in {node.get('name')}: {name}")
                credential["id"] = mapping[name]
                counts[name] += 1
    if any(count == 0 for count in counts.values()):
        raise SystemExit(f"missing credential references: {counts}")
    output_path.write_text(json.dumps(workflows, ensure_ascii=False), encoding="utf-8")
    print(f"Bound {sum(counts.values())} nodes in 14 inactive isolated workflows.")


if __name__ == "__main__":
    main()
