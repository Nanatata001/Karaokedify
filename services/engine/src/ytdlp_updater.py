"""Clipora-style HTTPS + SHA2-256SUMS yt-dlp version check helper."""

from __future__ import annotations

import hashlib
import hmac
from dataclasses import dataclass
from urllib.parse import urlparse

import httpx

YTDLP_LATEST_RELEASE_API = "https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest"


@dataclass(frozen=True)
class YtDlpReleaseInfo:
    tag_name: str
    sha256sums_url: str | None
    release_url: str | None


def ensure_https_url(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme.lower() != "https" or not parsed.netloc:
        raise ValueError("Only HTTPS URLs are permitted for updater checks")
    return url


def parse_sha256_sums(sums_text: str) -> dict[str, str]:
    """Parse standard GNU SHA2-256SUMS lines into {filename: lowercase_hex}."""
    mapping: dict[str, str] = {}
    for line in sums_text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        parts = stripped.split(None, 1)
        if len(parts) != 2:
            continue
        digest, fname = parts[0].lower(), parts[1].lstrip("*").strip()
        if len(digest) == 64 and all(c in "0123456789abcdef" for c in digest):
            mapping[fname] = digest
    return mapping


def verify_sha256_sums(sums_text: str, filename: str, actual_bytes: bytes) -> bool:
    """Verify binary payload bytes against a SHA2-256SUMS manifest."""
    expected = parse_sha256_sums(sums_text).get(filename)
    if not expected:
        return False
    actual = hashlib.sha256(actual_bytes).hexdigest().lower()
    return hmac.compare_digest(actual, expected)


async def check_latest_ytdlp_release(
    client: httpx.AsyncClient | None = None,
) -> YtDlpReleaseInfo:
    """Query GitHub releases API over HTTPS for the latest yt-dlp tag and SHA2-256SUMS."""
    url = ensure_https_url(YTDLP_LATEST_RELEASE_API)
    owns_client = client is None
    http = client or httpx.AsyncClient(timeout=10.0, follow_redirects=True)
    try:
        resp = await http.get(url, headers={"Accept": "application/vnd.github+json"})
        resp.raise_for_status()
        data = resp.json()
        tag = str(data.get("tag_name") or "")
        sums_url: str | None = None
        for asset in data.get("assets") or []:
            if asset.get("name") == "SHA2-256SUMS" and asset.get("browser_download_url"):
                sums_url = ensure_https_url(str(asset["browser_download_url"]))
                break
        html_url = data.get("html_url")
        return YtDlpReleaseInfo(
            tag_name=tag,
            sha256sums_url=sums_url,
            release_url=ensure_https_url(str(html_url)) if html_url else None,
        )
    finally:
        if owns_client:
            await http.aclose()
