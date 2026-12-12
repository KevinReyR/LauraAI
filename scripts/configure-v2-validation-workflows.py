#!/usr/bin/env python3
"""Verify isolated n8n imports and bind its generated subworkflow IDs."""

import json
import os
import re
import sys
from pathlib import Path


def main() -> None:
    if len(sys.argv) != 4:
        raise SystemExit("usage: configure-v2-validation-workflows.py EXPORT WORKFLOW_DIR ENV_FILE")

    export_path, workflow_dir, env_path = map(Path, sys.argv[1:])
    imported = json.loads(export_path.read_text(encoding="utf-8"))
    if not isinstance(imported, list):
        raise SystemExit("n8n export must be a JSON array")
    expected = {}
    for path in workflow_dir.glob("wf-*.json"):
        source = json.loads(path.read_text(encoding="utf-8"))
        expected[source["name"]] = path
        if source.get("active") is not False:
            raise SystemExit(f"source workflow is active: {path.name}")
    if len(expected) != 14:
        raise SystemExit(f"expected 14 source workflows, found {len(expected)}")

    by_name = {}
    for workflow in imported:
        name = workflow.get("name")
        if name in by_name:
            raise SystemExit(f"duplicate imported workflow: {name}")
        by_name[name] = workflow
        if workflow.get("active") is not False:
            raise SystemExit(f"imported workflow is active: {name}")
    if set(by_name) != set(expected):
        raise SystemExit(
            f"import mismatch: missing={sorted(set(expected)-set(by_name))}, "
            f"extra={sorted(set(by_name)-set(expected))}"
        )

    references = {}
    for number in (2, 3, 4, 5, 6, 7, 12, 13):
        paths = list(workflow_dir.glob(f"wf-{number:02d}-*.json"))
        if len(paths) != 1:
            raise SystemExit(f"expected one WF-{number:02d} source")
        name = json.loads(paths[0].read_text(encoding="utf-8"))["name"]
        workflow_id = str(by_name[name].get("id", ""))
        if not re.fullmatch(r"[A-Za-z0-9_-]+", workflow_id):
            raise SystemExit(f"invalid imported ID for {name}")
        references[f"SAINSA_V2_WF{number:02d}_ID"] = workflow_id

    existing = env_path.read_text(encoding="utf-8").splitlines()
    kept = [line for line in existing if line.split("=", 1)[0] not in references]
    env_path.write_text(
        "\n".join(kept + [f"{key}={value}" for key, value in references.items()]) + "\n",
        encoding="utf-8",
    )
    os.chmod(env_path, 0o600)
    print("Verified 14 inactive workflows in the isolated n8n instance.")
    for key, value in references.items():
        print(f"{key}={value}")


if __name__ == "__main__":
    main()
