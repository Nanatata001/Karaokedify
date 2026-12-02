"""Clipora-style strict YouTube URL validator with SSRF protection."""

from __future__ import annotations

import ipaddress
import re
from dataclasses import dataclass
from urllib.parse import parse_qs, urlparse

from contracts.models import ErrorCode

ALLOWED_YOUTUBE_HOSTS = frozenset(
    {
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "music.youtube.com",
        "youtu.be",
        "www.youtu.be",
    }
)

VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")


class UrlValidationError(ValueError):
    """Raised when a URL fails HTTPS, host allowlist, SSRF, or video ID checks."""

    def __init__(self, message_th: str, error_code: ErrorCode = "INVALID_URL") -> None:
        super().__init__(message_th)
        self.message_th = message_th
        self.error_code: ErrorCode = error_code


@dataclass(frozen=True)
class ValidatedYouTubeUrl:
    video_id: str
    canonical_url: str


def _is_ip_literal(hostname: str) -> bool:
    cleaned = hostname.strip("[]")
    try:
        ipaddress.ip_address(cleaned)
        return True
    except ValueError:
        return False


def _extract_video_id(host: str, path: str, query: str) -> str | None:
    segments = [seg for seg in path.split("/") if seg]

    if host in ("youtu.be", "www.youtu.be"):
        return segments[0] if segments else None

    if segments and segments[0] == "watch":
        v_list = parse_qs(query).get("v")
        return v_list[0] if v_list else None

    if len(segments) >= 2 and segments[0] in ("shorts", "embed", "live", "v"):
        return segments[1]

    v_list = parse_qs(query).get("v")
    if v_list:
        return v_list[0]

    return None


def validate_youtube_url(raw: str) -> ValidatedYouTubeUrl:
    """Validate a public YouTube HTTPS URL and return its canonical form."""
    if not isinstance(raw, str) or not raw.strip():
        raise UrlValidationError("กรุณาระบุลิงก์ YouTube ที่ถูกต้อง")

    text = raw.strip()
    if len(text) > 2048:
        raise UrlValidationError("ลิงก์ YouTube ยาวเกินไป")

    parsed = urlparse(text)
    if parsed.scheme.lower() != "https":
        raise UrlValidationError("รองรับเฉพาะลิงก์ HTTPS ของ YouTube เท่านั้น")

    if parsed.username or parsed.password:
        raise UrlValidationError("ไม่อนุญาตให้มีข้อมูลยืนยันตัวตนในลิงก์")

    host = (parsed.hostname or "").lower().rstrip(".")
    if not host:
        raise UrlValidationError("ไม่พบชื่อโฮสต์ในลิงก์ YouTube")

    if _is_ip_literal(host) or host in ("localhost", "ip6-localhost"):
        raise UrlValidationError("ไม่อนุญาตให้ใช้หมายเลข IP หรือที่อยู่ภายในเครื่อง")

    if host not in ALLOWED_YOUTUBE_HOSTS:
        raise UrlValidationError("รองรับเฉพาะลิงก์จาก YouTube เท่านั้น")

    video_id = _extract_video_id(host, parsed.path or "", parsed.query or "")
    if not video_id or not VIDEO_ID_RE.match(video_id):
        raise UrlValidationError("ไม่พบรหัสวิดีโอ YouTube ที่ถูกต้อง (ต้องยาว 11 ตัวอักษร)")

    return ValidatedYouTubeUrl(
        video_id=video_id,
        canonical_url=f"https://www.youtube.com/watch?v={video_id}",
    )
