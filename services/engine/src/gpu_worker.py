"""Isolated GPU Worker subprocess (JSON-lines over stdin/stdout).

Loads PyTorch / python-audio-separator / faster-whisper strictly inside this child process
so that when idle timeout triggers exit, parent RAM stays ~50 MB and GPU VRAM returns to 0 MB.
"""

from __future__ import annotations

import json
import os
import sys
import traceback
from pathlib import Path
from typing import Any


def _emit(payload: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def _is_oom_error(exc: BaseException) -> bool:
    name = type(exc).__name__.lower()
    msg = str(exc).lower()
    return "outofmemory" in name or "out of memory" in msg or "cuda err" in msg


def _handle_separate(req: dict[str, Any]) -> dict[str, Any]:
    from audio_separator.separator import Separator  # type: ignore[import-not-found]

    input_path = Path(str(req["inputPath"]))
    output_dir = Path(str(req["outputDir"]))
    output_dir.mkdir(parents=True, exist_ok=True)

    model_filename = str(req["modelFilename"])
    use_autocast = bool(req.get("useAutocast", True))
    overlap = req.get("overlap", 4)
    segment_size = int(req.get("segmentSize", 128))
    batch_size = int(req.get("batchSize", 1))
    shifts = int(req.get("shifts", 0))

    separator = Separator(
        output_dir=str(output_dir),
        output_format="WAV",
        use_autocast=use_autocast,
        mdxc_params={
            "segment_size": segment_size,
            "override_model_segment_size": False,
            "batch_size": batch_size,
            "overlap": int(overlap) if isinstance(overlap, int) else 4,
            "pitch_shift": 0,
        },
        demucs_params={
            "segment_size": "Default",
            "shifts": shifts,
            "overlap": float(overlap) if isinstance(overlap, (int, float)) else 0.25,
            "segments_enabled": True,
        },
    )
    separator.load_model(model_filename=model_filename)
    output_files = separator.separate(str(input_path))

    resolved = [Path(f) if os.path.isabs(f) else (output_dir / f) for f in output_files]
    instrumental: Path | None = None
    vocals: Path | None = None
    for path in resolved:
        lower = path.name.lower()
        if "instrumental" in lower or "no_vocals" in lower or "backing" in lower:
            instrumental = path
        elif "vocal" in lower:
            vocals = path

    if instrumental is None or vocals is None:
        if len(resolved) >= 2:
            instrumental = instrumental or resolved[0]
            vocals = vocals or resolved[1]
        else:
            raise RuntimeError(f"Unexpected separator outputs: {output_files}")

    return {
        "instrumentalPath": str(instrumental),
        "vocalsPath": str(vocals),
    }


def _handle_transcribe(req: dict[str, Any]) -> dict[str, Any]:
    from faster_whisper import WhisperModel  # type: ignore[import-not-found]

    vocals_path = str(req["vocalsPath"])
    language = req.get("language")
    device = str(req.get("device") or "cuda")
    compute_type = "int8_float16" if device == "cuda" else "int8"

    model = WhisperModel("large-v3-turbo", device=device, compute_type=compute_type)
    segments, _info = model.transcribe(
        vocals_path,
        language=language,
        vad_filter=True,
        word_timestamps=True,
    )

    lines: list[dict[str, Any]] = []
    for seg in segments:
        words = None
        if getattr(seg, "words", None):
            words = [
                {
                    "start": round(max(0.0, float(w.start)), 3),
                    "end": round(max(0.0, float(w.end)), 3),
                    "text": str(w.word).strip(),
                }
                for w in seg.words
                if str(w.word).strip()
            ]
        text = str(seg.text).strip()
        if text:
            lines.append(
                {
                    "start": round(max(0.0, float(seg.start)), 3),
                    "end": round(max(0.0, float(seg.end)), 3),
                    "text": text,
                    "words": words,
                }
            )
    return {"lines": lines}


def main() -> int:
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            action = req.get("action")
            if action == "ping":
                _emit({"id": req_id, "ok": True, "result": {"status": "awake"}})
            elif action == "shutdown":
                _emit({"id": req_id, "ok": True, "result": {"status": "bye"}})
                return 0
            elif action == "separate":
                result = _handle_separate(req)
                _emit({"id": req_id, "ok": True, "result": result})
            elif action == "transcribe":
                result = _handle_transcribe(req)
                _emit({"id": req_id, "ok": True, "result": result})
            else:
                _emit(
                    {
                        "id": req_id,
                        "ok": False,
                        "errorCode": "INTERNAL",
                        "error": f"Unknown action: {action}",
                    }
                )
        except Exception as exc:
            error_code = "OOM" if _is_oom_error(exc) else "INTERNAL"
            _emit(
                {
                    "id": req_id,
                    "ok": False,
                    "errorCode": error_code,
                    "error": str(exc),
                    "traceback": traceback.format_exc(limit=4),
                }
            )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
