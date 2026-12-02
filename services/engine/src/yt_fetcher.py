"""YouTube search and audio download via yt-dlp (--js-runtimes node, no shell)."""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

from contracts.models import ErrorCode, SearchResult
from src.url_validator import validate_youtube_url


class YtFetchError(RuntimeError):
    """Error raised when yt-dlp fails with a classified ErrorCode and Thai message."""

    def __init__(self, error_code: ErrorCode, message_th: str, detail: str = "") -> None:
        super().__init__(message_th)
        self.error_code: ErrorCode = error_code
        self.message_th = message_th
        self.detail = detail


def _win_creationflags() -> int:
    return subprocess.CREATE_NO_WINDOW if hasattr(subprocess, "CREATE_NO_WINDOW") else 0


def classify_ytdlp_error(stderr: str) -> tuple[ErrorCode, str]:
    """Classify yt-dlp stderr into a contract ErrorCode and user-facing Thai message."""
    lower = (stderr or "").lower()

    if any(
        token in lower
        for token in (
            "sign in to confirm you're not a bot",
            "sign in to confirm you’re not a bot",
            "confirm you're not a bot",
            "too many requests",
            "http error 429",
            "captcha",
        )
    ):
        return (
            "BOT_BLOCKED",
            "YouTube บล็อกการเข้าถึงชั่วคราว กรุณารอสักครู่แล้วลองใหม่ หรือเปลี่ยนเพลงอื่น",
        )

    if any(
        token in lower
        for token in (
            "unable to extract",
            "nsig",
            "signature extraction",
            "cipher",
            "jsinterp",
            "extractor",
            "sabr",
        )
    ):
        return (
            "EXTRACTOR_OUTDATED",
            "ตัวดึงข้อมูล yt-dlp อาจล้าสมัย กรุณาอัปเดต yt-dlp แล้วลองใหม่อีกครั้ง",
        )

    if any(
        token in lower
        for token in (
            "timed out",
            "timeout",
            "getaddrinfo failed",
            "name or service not known",
            "network is unreachable",
            "connection reset",
            "connection refused",
            "unable to download webpage",
        )
    ):
        return (
            "NETWORK",
            "ไม่สามารถเชื่อมต่อ YouTube ได้ กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ต",
        )

    return ("INTERNAL", "ไม่สามารถดึงข้อมูลจาก YouTube ได้ กรุณาลองใหม่อีกครั้ง")


def _find_ytdlp() -> str | None:
    venv_dir = Path(sys.executable).resolve().parent
    for name in ("yt-dlp.exe", "yt-dlp"):
        candidate = venv_dir / name
        if candidate.is_file():
            return str(candidate)
    return shutil.which("yt-dlp")


def _ytdlp_bin() -> str:
    return _find_ytdlp() or "yt-dlp"


def get_ytdlp_version() -> str | None:
    """Return installed yt-dlp version string or None if unavailable."""
    exe = _find_ytdlp()
    if not exe:
        return None
    try:
        res = subprocess.run(
            [exe, "--version"],
            capture_output=True,
            text=True,
            check=False,
            timeout=5,
            creationflags=_win_creationflags(),
        )
        if res.returncode == 0 and res.stdout.strip():
            return res.stdout.strip().splitlines()[0]
    except Exception:
        pass
    return None


def search_youtube(query: str, limit: int = 5) -> list[SearchResult]:
    """Search YouTube via yt-dlp ytsearchN: using Node JS runtime."""
    cleaned = query.strip()
    if not cleaned:
        return []

    cmd = [
        _ytdlp_bin(),
        "--js-runtimes",
        "node",
        "--dump-json",
        "--flat-playlist",
        "--no-warnings",
        f"ytsearch{max(1, min(limit, 10))}:{cleaned}",
    ]
    try:
        res = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            check=False,
            timeout=30,
            creationflags=_win_creationflags(),
        )
    except subprocess.TimeoutExpired as exc:
        raise YtFetchError("NETWORK", "การค้นหา YouTube ใช้เวลานานเกินไป", str(exc)) from exc
    except FileNotFoundError as exc:
        raise YtFetchError("INTERNAL", "ไม่พบโปรแกรม yt-dlp ในระบบ", str(exc)) from exc

    if res.returncode != 0:
        code, msg = classify_ytdlp_error(res.stderr)
        raise YtFetchError(code, msg, res.stderr.strip())

    results: list[SearchResult] = []
    for line in res.stdout.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            data = json.loads(line)
        except json.JSONDecodeError:
            continue
        vid = str(data.get("id") or "")
        if len(vid) != 11:
            continue
        title = str(data.get("title") or vid)
        channel = str(data.get("channel") or data.get("uploader") or "YouTube")
        duration = int(data.get("duration") or 0)
        thumb = str(data.get("thumbnail") or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg")
        results.append(
            SearchResult(
                video_id=vid,
                title=title,
                channel=channel,
                duration_sec=max(0, duration),
                thumbnail_url=thumb,
                url=f"https://www.youtube.com/watch?v={vid}",
            )
        )
    return results


def fetch_metadata(url: str) -> dict[str, object]:
    """Fetch single-video metadata JSON for a validated public YouTube URL."""
    validated = validate_youtube_url(url)
    cmd = [
        _ytdlp_bin(),
        "--js-runtimes",
        "node",
        "--dump-single-json",
        "--no-playlist",
        "--no-warnings",
        validated.canonical_url,
    ]
    try:
        res = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            check=False,
            timeout=30,
            creationflags=_win_creationflags(),
        )
    except subprocess.TimeoutExpired as exc:
        raise YtFetchError("NETWORK", "การดึงข้อมูลวิดีโอใช้เวลานานเกินไป", str(exc)) from exc
    except FileNotFoundError as exc:
        raise YtFetchError("INTERNAL", "ไม่พบโปรแกรม yt-dlp ในระบบ", str(exc)) from exc

    if res.returncode != 0:
        code, msg = classify_ytdlp_error(res.stderr)
        raise YtFetchError(code, msg, res.stderr.strip())

    try:
        return json.loads(res.stdout)
    except json.JSONDecodeError as exc:
        raise YtFetchError("INTERNAL", "ข้อมูลวิดีโอจาก YouTube ไม่สมบูรณ์", str(exc)) from exc


def download_bestaudio(url: str, output_dir: Path) -> Path:
    """Download bestaudio natively via yt-dlp without mutating source streams."""
    validated = validate_youtube_url(url)
    output_dir.mkdir(parents=True, exist_ok=True)
    out_template = str(output_dir / f"{validated.video_id}.%(ext)s")

    cmd = [
        _ytdlp_bin(),
        "--js-runtimes",
        "node",
        "-f",
        "bestaudio/best",
        "--no-playlist",
        "--no-warnings",
        "-o",
        out_template,
        validated.canonical_url,
    ]
    try:
        res = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            check=False,
            timeout=300,
            creationflags=_win_creationflags(),
        )
    except subprocess.TimeoutExpired as exc:
        raise YtFetchError("NETWORK", "การดาวน์โหลดเสียงใช้เวลานานเกินไป", str(exc)) from exc
    except FileNotFoundError as exc:
        raise YtFetchError("INTERNAL", "ไม่พบโปรแกรม yt-dlp ในระบบ", str(exc)) from exc

    if res.returncode != 0:
        code, msg = classify_ytdlp_error(res.stderr)
        raise YtFetchError(code, msg, res.stderr.strip())

    matches = sorted(
        p for p in output_dir.glob(f"{validated.video_id}.*") if p.is_file() and p.suffix != ".part"
    )
    if not matches:
        raise YtFetchError("INTERNAL", "ไม่พบไฟล์เสียงหลังดาวน์โหลด")
    return matches[0]
