#!/usr/bin/env python3
"""Set the approved appointment template in production API and n8n environments."""

from pathlib import Path
import os
import tempfile


TEMPLATE = "sainsa_recordatorio_cita_v2|es_CO"
FILES = {
    Path("/opt/sainsa-v2-prod/deploy/.env"): {
        "SAINSA_V2_REMINDERS_ENABLED": "true",
        "SAINSA_APPOINTMENT_REMINDER_TEMPLATE": TEMPLATE,
    },
    Path("/docker/n8n/sainsa.env"): {
        "SAINSA_APPOINTMENT_REMINDER_TEMPLATE": TEMPLATE,
    },
}


def replace(path: Path, settings: dict[str, str]) -> None:
    if not path.is_file():
        raise SystemExit(f"Missing environment file: {path}")
    lines = path.read_text(encoding="utf-8").splitlines()
    current = {line.split("=", 1)[0]: line.split("=", 1)[1]
               for line in lines if "=" in line and not line.startswith("#")}
    for key, value in settings.items():
        old = current.get(key)
        if old is not None and old not in ("", "false", value):
            raise SystemExit(f"Unexpected existing value for {key} in {path}")
    kept = [line for line in lines if line.split("=", 1)[0] not in settings]
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent,
                                     prefix=".sainsa-reminders-", delete=False) as handle:
        handle.write("\n".join(kept + [f"{key}={value}" for key, value in settings.items()]) + "\n")
        temporary = Path(handle.name)
    os.chmod(temporary, 0o600)
    os.replace(temporary, path)


def main() -> None:
    for path, settings in FILES.items():
        replace(path, settings)
    print("Approved appointment template configured in API and n8n environments.")


if __name__ == "__main__":
    main()
