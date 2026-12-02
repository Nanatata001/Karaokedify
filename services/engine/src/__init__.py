"""Karaokedify Local GPU Engine package."""

from __future__ import annotations

import sys
from pathlib import Path

__version__ = "0.2.0"

_ENGINE_DIR = Path(__file__).resolve().parent.parent
_REPO_ROOT = _ENGINE_DIR.parent.parent

for _p in (str(_REPO_ROOT), str(_ENGINE_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)
