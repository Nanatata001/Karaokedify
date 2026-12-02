"""Unit tests for GpuWorkerManager isolated subprocess and idle auto-exit lifecycle."""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

from src.worker_manager import GpuWorkerManager

MOCK_WORKER_CODE = """
import json, sys
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    req = json.loads(line)
    action = req.get("action")
    if action == "shutdown":
        sys.stdout.write(json.dumps({"id": req.get("id"), "ok": True, "result": {"status": "bye"}}) + "\\n")
        sys.stdout.flush()
        break
    sys.stdout.write(json.dumps({"id": req.get("id"), "ok": True, "result": {"echo": action}}) + "\\n")
    sys.stdout.flush()
"""


def test_worker_manager_spawns_and_auto_exits_on_idle(tmp_path: Path) -> None:
    worker_script = tmp_path / "mock_worker.py"
    worker_script.write_text(MOCK_WORKER_CODE, encoding="utf-8")

    async def scenario() -> None:
        mgr = GpuWorkerManager(
            idle_timeout_sec=0.25,
            command=[sys.executable, str(worker_script)],
            cwd=tmp_path,
        )
        assert mgr.is_awake is False

        res = await mgr.request({"action": "ping"})
        assert res == {"echo": "ping"}
        assert mgr.is_awake is True

        # Wait past idle timeout -> subprocess must exit cleanly so VRAM returns to 0 MB
        await asyncio.sleep(0.55)
        assert mgr.is_awake is False

        # Next request transparently respawns worker
        res2 = await mgr.request({"action": "separate"})
        assert res2 == {"echo": "separate"}
        assert mgr.is_awake is True

        await mgr.shutdown()
        assert mgr.is_awake is False

    asyncio.run(scenario())
