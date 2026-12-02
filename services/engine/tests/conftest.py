"""Pytest path setup so contracts/ and src/ resolve cleanly from services/engine."""

from __future__ import annotations

import sys
from pathlib import Path

ENGINE_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = ENGINE_DIR.parent.parent

for path_str in (str(REPO_ROOT), str(ENGINE_DIR)):
    if path_str not in sys.path:
        sys.path.insert(0, path_str)
