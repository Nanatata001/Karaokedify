"""SHA-256 Opus stem cache with atomic writes, 30-min raw TTL, and LRU eviction."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import time
from pathlib import Path

from contracts.models import EngineQualityTier, StudioVocalMode

INSTRUMENTAL_BITRATE = "128k"
VOCALS_BITRATE = "96k"


def compute_cache_key(
    video_id: str,
    tier: EngineQualityTier,
    studio_vocal_mode: StudioVocalMode = "keep_backing",
    ultra_overlap: bool = False,
) -> str:
    """Compute a deterministic SHA-256 hex cache key for a stem configuration."""
    payload = f"{video_id}|{tier}|{studio_vocal_mode}|ultra={int(bool(ultra_overlap))}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:32]


def _win_creationflags() -> int:
    return subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0


def encode_to_opus(src_path: Path, dst_path: Path, bitrate: str) -> Path:
    """Convert audio file to Opus atomically via ffmpeg subprocess list (no shell)."""
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = dst_path.with_suffix(".tmp.opus")
    ffmpeg = shutil.which("ffmpeg") or "ffmpeg"
    cmd = [
        ffmpeg,
        "-y",
        "-i",
        str(src_path),
        "-vn",
        "-c:a",
        "libopus",
        "-b:a",
        bitrate,
        "-vbr",
        "on",
        str(tmp_path),
    ]
    res = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        check=False,
        creationflags=_win_creationflags(),
    )
    if res.returncode != 0 or not tmp_path.is_file():
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise RuntimeError(f"ffmpeg Opus encoding failed: {res.stderr.strip()}")
    os.replace(tmp_path, dst_path)
    return dst_path


class StemCache:
    """Manages Opus stems, 30-minute raw_tmp dedupe cache, and LRU disk quota."""

    def __init__(
        self,
        cache_dir: Path,
        max_cache_gb: float = 10.0,
        raw_ttl_sec: int = 1800,
    ) -> None:
        self.cache_dir = Path(cache_dir)
        self.stems_dir = self.cache_dir / "stems"
        self.raw_tmp_dir = self.cache_dir / "raw_tmp"
        self.max_bytes = int(max_cache_gb * 1024 * 1024 * 1024)
        self.raw_ttl_sec = raw_ttl_sec
        self.stems_dir.mkdir(parents=True, exist_ok=True)
        self.raw_tmp_dir.mkdir(parents=True, exist_ok=True)

    def stem_dir(self, cache_key: str) -> Path:
        safe_key = Path(cache_key).name
        if safe_key != cache_key or not safe_key:
            raise ValueError("Invalid cache key")
        return self.stems_dir / safe_key

    def get_stems(self, cache_key: str) -> tuple[Path, Path] | None:
        """Return (instrumental.opus, vocals.opus) if cached, updating LRU mtime."""
        sdir = self.stem_dir(cache_key)
        inst = sdir / "instrumental.opus"
        voc = sdir / "vocals.opus"
        if inst.is_file() and voc.is_file():
            now = time.time()
            try:
                os.utime(sdir, (now, now))
            except OSError:
                pass
            return inst, voc
        return None

    def get_stem_file(self, cache_key: str, stem_name: str) -> Path | None:
        if stem_name not in ("instrumental", "vocals"):
            return None
        stems = self.get_stems(cache_key)
        if stems is None:
            return None
        return stems[0] if stem_name == "instrumental" else stems[1]

    def store_stems(
        self,
        cache_key: str,
        instrumental_src: Path,
        vocals_src: Path,
        *,
        convert_opus: bool = True,
        metadata: dict[str, object] | None = None,
    ) -> tuple[Path, Path]:
        """Store stems atomically (encoding to Opus 128k/96k when convert_opus=True)."""
        sdir = self.stem_dir(cache_key)
        sdir.mkdir(parents=True, exist_ok=True)
        inst_dst = sdir / "instrumental.opus"
        voc_dst = sdir / "vocals.opus"

        if convert_opus:
            encode_to_opus(instrumental_src, inst_dst, INSTRUMENTAL_BITRATE)
            encode_to_opus(vocals_src, voc_dst, VOCALS_BITRATE)
        else:
            inst_tmp = inst_dst.with_suffix(".tmp")
            voc_tmp = voc_dst.with_suffix(".tmp")
            shutil.copy2(instrumental_src, inst_tmp)
            shutil.copy2(vocals_src, voc_tmp)
            os.replace(inst_tmp, inst_dst)
            os.replace(voc_tmp, voc_dst)

        if metadata is not None:
            meta_path = sdir / "meta.json"
            meta_tmp = meta_path.with_suffix(".tmp")
            meta_tmp.write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(meta_tmp, meta_path)

        self.evict_lru_if_needed()
        return inst_dst, voc_dst

    def get_raw_audio(self, video_id: str, *, now: float | None = None) -> Path | None:
        """Return non-expired raw YouTube audio for mode upgrades without re-downloading."""
        current = time.time() if now is None else now
        for candidate in self.raw_tmp_dir.glob(f"{video_id}.*"):
            if candidate.suffix == ".tmp" or not candidate.is_file():
                continue
            age = current - candidate.stat().st_mtime
            if age <= self.raw_ttl_sec:
                return candidate
            candidate.unlink(missing_ok=True)
        return None

    def store_raw_audio(self, video_id: str, src_path: Path) -> Path:
        """Atomically persist raw downloaded audio into raw_tmp/ for 30-min TTL reuse."""
        suffix = src_path.suffix or ".webm"
        dst = self.raw_tmp_dir / f"{video_id}{suffix}"
        tmp = self.raw_tmp_dir / f"{video_id}{suffix}.tmp"
        shutil.copy2(src_path, tmp)
        os.replace(tmp, dst)
        return dst

    def cleanup_expired_raw(self, *, now: float | None = None) -> int:
        """Remove expired files from raw_tmp/ and return count removed."""
        current = time.time() if now is None else now
        removed = 0
        for item in self.raw_tmp_dir.iterdir():
            if not item.is_file():
                continue
            if (current - item.stat().st_mtime) > self.raw_ttl_sec:
                item.unlink(missing_ok=True)
                removed += 1
        return removed

    def evict_lru_if_needed(self) -> list[str]:
        """Evict oldest stem directories when total cache size exceeds max_bytes."""
        entries: list[tuple[float, int, Path]] = []
        total_size = 0
        for child in self.stems_dir.iterdir():
            if not child.is_dir():
                continue
            dir_size = sum(f.stat().st_size for f in child.rglob("*") if f.is_file())
            mtime = child.stat().st_mtime
            entries.append((mtime, dir_size, child))
            total_size += dir_size

        if total_size <= self.max_bytes:
            return []

        entries.sort(key=lambda item: item[0])
        evicted: list[str] = []
        for _mtime, dir_size, path in entries:
            if total_size <= self.max_bytes:
                break
            shutil.rmtree(path, ignore_errors=True)
            total_size -= dir_size
            evicted.append(path.name)
        return evicted
