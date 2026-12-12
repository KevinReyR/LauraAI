#!/usr/bin/env python3
"""Verify the production import and write V2 subworkflow references to n8n env."""

import json
import os
import re
import sys
import tempfile
from pathlib import Path


CALENDARS = {
    "SAINSA_CALENDAR_ONSITE_ID":
        "73b6dd92334b25014358b8646d234f46865d5e1593ff7a3ef693650bd100c820@group.calendar.google.com",
    "SAINSA_CALENDAR_HOME_ID":
        "8838229b1b3bef1ca1eee5ef3824839226e60df6fe07b19e2061be54fab7416c@group.calendar.google.com",
}


def main() -> None:
    if len(sys.argv) != 4:
        raise SystemExit("usage: configure-v2-production-workflows.py FULL_EXPORT WORKFLOW_DIR ENV_FILE")
    export_path, workflow_dir, env_path = map(Path, sys.argv[1:])
    if env_path.resolve() != Path("/docker/n8n/sainsa.env"):
        raise SystemExit("refusing to change an unexpected n8n environment file")
    all_flows = json.loads(export_path.read_text(encoding="utf-8"))
    if not isinstance(all_flows, list):
        raise SystemExit("n8n export must be an array")
    v1 = [flow for flow in all_flows if flow.get("name", "").startswith("SAINSA | ")
          and flow.get("name", "").endswith("| PILOTO")]
    if len(v1) != 3 or any(flow.get("active") is not False for flow in v1):
        raise SystemExit("SAINSA V1 is not fully inactive")
    v2 = [flow for flow in all_flows if flow.get("name", "").endswith("| V2")]
    if len(v2) != 14 or any(flow.get("active") is not False for flow in v2):
        raise SystemExit("expected exactly 14 inactive V2 workflows")
    by_name = {flow["name"]: flow for flow in v2}
    source = {}
    for path in workflow_dir.glob("wf-*.json"):
        data = json.loads(path.read_text(encoding="utf-8"))
        source[data["name"]] = path
    if len(source) != 14 or set(by_name) != set(source):
        raise SystemExit("production V2 workflow names differ from the source")

    refs = {}
    for number in (2, 3, 4, 5, 6, 7, 12, 13):
        paths = list(workflow_dir.glob(f"wf-{number:02d}-*.json"))
        if len(paths) != 1:
            raise SystemExit(f"WF-{number:02d} source missing")
        name = json.loads(paths[0].read_text(encoding="utf-8"))["name"]
        workflow_id = str(by_name[name].get("id", ""))
        if not re.fullmatch(r"[A-Za-z0-9_-]+", workflow_id):
            raise SystemExit(f"invalid imported ID for {name}")
        refs[f"SAINSA_V2_WF{number:02d}_ID"] = workflow_id

    lines = env_path.read_text(encoding="utf-8").splitlines()
    existing = dict(line.split("=", 1) for line in lines if "=" in line)
    for key in ("SAINSA_API_BASE", "SAINSA_WORKFLOW_SECRET", "SAINSA_WA_PHONE_ID"):
        if not existing.get(key):
            raise SystemExit(f"missing existing production variable: {key}")
    additions = {**refs, **CALENDARS}
    kept = [line for line in lines if line.split("=", 1)[0] not in additions]
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=env_path.parent,
                                     prefix=".sainsa-v2-env-", delete=False) as handle:
        handle.write("\n".join(kept + [f"{key}={value}" for key, value in additions.items()]) + "\n")
        temporary = Path(handle.name)
    os.chmod(temporary, 0o600)
    os.replace(temporary, env_path)
    print("Verified 3 inactive SAINSA V1 and 14 inactive V2 workflows; n8n references configured.")


if __name__ == "__main__":
    main()
