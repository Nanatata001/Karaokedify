"""Karaokedify Environment & Contract Doctor (portable across T400 4GB & RTX 3050 8GB)."""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTRACTS_DIR = ROOT / "contracts"
FIXTURES_DIR = CONTRACTS_DIR / "fixtures"
REQUIRED_FIXTURES = (
    "capabilities.json",
    "room_state.json",
    "search_results.json",
    "library_entry.json",
)


def check_contracts() -> bool:
    ok = True
    for fname in REQUIRED_FIXTURES:
        path = FIXTURES_DIR / fname
        if not path.is_file():
            print(f"[FAIL] Missing fixture: {path}")
            ok = False
            continue
        try:
            json.loads(path.read_text(encoding="utf-8"))
            print(f"[OK]   Fixture valid JSON: {fname}")
        except json.JSONDecodeError as exc:
            print(f"[FAIL] Invalid JSON in {fname}: {exc}")
            ok = False

    for fname in ("types.ts", "models.py"):
        path = CONTRACTS_DIR / fname
        if not path.is_file():
            print(f"[FAIL] Missing contract: {path}")
            ok = False
        else:
            print(f"[OK]   Contract present: contracts/{fname}")

    # Validate fixtures against Pydantic models if pydantic is available
    try:
        sys.path.insert(0, str(ROOT))
        from contracts.models import (
            EngineCapabilities,
            LibraryEntry,
            RoomState,
            SearchResult,
        )

        EngineCapabilities.model_validate_json((FIXTURES_DIR / "capabilities.json").read_text(encoding="utf-8"))
        RoomState.model_validate_json((FIXTURES_DIR / "room_state.json").read_text(encoding="utf-8"))
        for item in json.loads((FIXTURES_DIR / "search_results.json").read_text(encoding="utf-8")):
            SearchResult.model_validate(item)
        LibraryEntry.model_validate_json((FIXTURES_DIR / "library_entry.json").read_text(encoding="utf-8"))
        print("[OK]   Pydantic contract parity passed for all 4 fixtures")
    except ModuleNotFoundError:
        print("[WARN] pydantic not installed in active Python (run inside services/engine/.venv for full check)")
    except Exception as exc:  # pragma: no cover - doctor diagnostic
        print(f"[FAIL] Pydantic contract parity error: {exc}")
        ok = False

    return ok


def detect_gpu() -> None:
    smi = shutil.which("nvidia-smi")
    if not smi:
        print("[WARN] nvidia-smi not found (CPU/WebGPU fallback mode)")
        return
    flags = subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0
    res = subprocess.run(
        [smi, "--query-gpu=name,memory.total", "--format=csv,noheader"],
        capture_output=True,
        text=True,
        check=False,
        timeout=10,
        creationflags=flags,
    )
    if res.returncode == 0 and res.stdout.strip():
        print(f"[OK]   GPU detected: {res.stdout.strip()}")
    else:
        print("[WARN] nvidia-smi returned no GPU")


def check_tools() -> None:
    print(f"[INFO] Python: {sys.version.split()[0]}")
    detect_gpu()
    venv_scripts = ROOT / "services" / "engine" / ".venv" / "Scripts"
    for tool in ("node", "npm", "ffmpeg", "git", "yt-dlp", "cloudflared"):
        found = shutil.which(tool)
        if not found and tool == "yt-dlp":
            venv_bin = venv_scripts / "yt-dlp.exe"
            if venv_bin.is_file():
                found = str(venv_bin)
        status = "[OK]  " if found else "[WARN]"
        print(f"{status} {tool}: {found or 'not found in PATH'}")

    venv_py = ROOT / "services" / "engine" / ".venv" / "Scripts" / "python.exe"
    print(f"{'[OK]  ' if venv_py.is_file() else '[WARN]'} engine .venv: {venv_py}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Karaokedify environment & contract doctor")
    parser.add_argument("--check-contracts", action="store_true", help="Only validate contracts and fixtures")
    args = parser.parse_args()

    if not args.check_contracts:
        check_tools()
    ok = check_contracts()
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
