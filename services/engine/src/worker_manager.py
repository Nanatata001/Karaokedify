"""Async GPU worker subprocess manager with 1-job lock and idle auto-exit timer."""

from __future__ import annotations

import asyncio
import json
import subprocess
import sys
import uuid
from pathlib import Path
from typing import Any

from contracts.models import ErrorCode
from src.vram_profile import SeparationParams


class GpuWorkerError(RuntimeError):
    """Error raised when the GPU worker subprocess fails."""

    def __init__(self, error_code: ErrorCode, message: str) -> None:
        super().__init__(message)
        self.error_code: ErrorCode = error_code


class GpuWorkerManager:
    """Manages an isolated GPU worker subprocess that auto-exits after idle_timeout_sec."""

    def __init__(
        self,
        *,
        idle_timeout_sec: float = 300.0,
        command: list[str] | None = None,
        cwd: Path | None = None,
    ) -> None:
        self.idle_timeout_sec = max(0.05, float(idle_timeout_sec))
        self.command = command or [sys.executable, "-m", "src.gpu_worker"]
        self.cwd = cwd or Path(__file__).resolve().parent.parent
        self._lock = asyncio.Lock()
        self._proc: asyncio.subprocess.Process | None = None
        self._idle_task: asyncio.Task[None] | None = None

    @property
    def is_awake(self) -> bool:
        return self._proc is not None and self._proc.returncode is None

    def _cancel_idle_timer(self) -> None:
        if self._idle_task is not None and not self._idle_task.done():
            self._idle_task.cancel()
        self._idle_task = None

    def _schedule_idle_timer(self) -> None:
        self._cancel_idle_timer()

        async def _idle_shutdown() -> None:
            try:
                await asyncio.sleep(self.idle_timeout_sec)
                async with self._lock:
                    if self.is_awake:
                        await self._terminate_locked()
            except asyncio.CancelledError:
                return

        self._idle_task = asyncio.create_task(_idle_shutdown())

    async def _ensure_started_locked(self) -> asyncio.subprocess.Process:
        if self._proc is not None and self._proc.returncode is None:
            return self._proc

        kwargs: dict[str, Any] = {
            "stdin": asyncio.subprocess.PIPE,
            "stdout": asyncio.subprocess.PIPE,
            "stderr": asyncio.subprocess.PIPE,
            "cwd": str(self.cwd),
        }
        if hasattr(subprocess, "CREATE_NO_WINDOW"):
            kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW

        self._proc = await asyncio.create_subprocess_exec(*self.command, **kwargs)
        return self._proc

    async def _terminate_locked(self) -> None:
        self._cancel_idle_timer()
        proc = self._proc
        self._proc = None
        if proc is None or proc.returncode is not None:
            return
        try:
            if proc.stdin is not None and not proc.stdin.is_closing():
                msg = json.dumps({"id": "shutdown", "action": "shutdown"}) + "\n"
                proc.stdin.write(msg.encode("utf-8"))
                await proc.stdin.drain()
                proc.stdin.close()
            await asyncio.wait_for(proc.wait(), timeout=2.0)
        except Exception:
            try:
                proc.terminate()
                await asyncio.wait_for(proc.wait(), timeout=2.0)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass

    async def request(self, payload: dict[str, Any], *, timeout_sec: float = 600.0) -> dict[str, Any]:
        """Send a single JSON-line request to the GPU worker under the 1-job lock."""
        async with self._lock:
            self._cancel_idle_timer()
            proc = await self._ensure_started_locked()
            assert proc.stdin is not None and proc.stdout is not None

            req_id = str(payload.get("id") or uuid.uuid4().hex[:12])
            wire = {**payload, "id": req_id}
            proc.stdin.write((json.dumps(wire, ensure_ascii=False) + "\n").encode("utf-8"))
            await proc.stdin.drain()

            try:
                raw_line = await asyncio.wait_for(proc.stdout.readline(), timeout=timeout_sec)
            except asyncio.TimeoutError as exc:
                await self._terminate_locked()
                raise GpuWorkerError("INTERNAL", "GPU worker timed out") from exc

            if not raw_line:
                stderr_text = ""
                if proc.stderr is not None:
                    try:
                        stderr_bytes = await asyncio.wait_for(proc.stderr.read(), timeout=1.0)
                        stderr_text = stderr_bytes.decode("utf-8", errors="replace").strip()
                    except Exception:
                        pass
                await self._terminate_locked()
                raise GpuWorkerError("INTERNAL", f"GPU worker exited unexpectedly: {stderr_text}")

            try:
                resp = json.loads(raw_line.decode("utf-8"))
            except json.JSONDecodeError as exc:
                await self._terminate_locked()
                raise GpuWorkerError("INTERNAL", "Invalid JSON response from GPU worker") from exc

            self._schedule_idle_timer()

            if not resp.get("ok"):
                code: ErrorCode = resp.get("errorCode") or "INTERNAL"
                raise GpuWorkerError(code, str(resp.get("error") or "GPU worker error"))
            return dict(resp.get("result") or {})

    async def separate(
        self,
        input_path: Path,
        output_dir: Path,
        params: SeparationParams,
    ) -> tuple[Path, Path]:
        result = await self.request(
            {
                "action": "separate",
                "inputPath": str(input_path),
                "outputDir": str(output_dir),
                "modelFilename": params.model_filename,
                "useAutocast": params.use_autocast,
                "overlap": params.overlap,
                "segmentSize": params.segment_size,
                "batchSize": params.batch_size,
                "shifts": params.shifts,
                "device": params.device,
            }
        )
        return Path(str(result["instrumentalPath"])), Path(str(result["vocalsPath"]))

    async def transcribe(
        self,
        vocals_path: Path,
        *,
        device: str = "cuda",
        language: str | None = None,
    ) -> list[dict[str, Any]]:
        result = await self.request(
            {
                "action": "transcribe",
                "vocalsPath": str(vocals_path),
                "device": device,
                "language": language,
            }
        )
        return list(result.get("lines") or [])

    async def shutdown(self) -> None:
        """Immediately shut down the GPU worker subprocess if running."""
        async with self._lock:
            await self._terminate_locked()
