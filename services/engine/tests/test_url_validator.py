"""Unit tests for strict Clipora-style YouTube URL validator."""

from __future__ import annotations

import pytest

from src.url_validator import UrlValidationError, validate_youtube_url


@pytest.mark.parametrize(
    ("raw", "expected_id"),
    [
        ("https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"),
        ("https://youtu.be/dQw4w9WgXcQ?t=42", "dQw4w9WgXcQ"),
        ("https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RD123", "dQw4w9WgXcQ"),
        ("https://m.youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ"),
        ("https://youtube.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ"),
        ("https://www.youtube.com/live/dQw4w9WgXcQ", "dQw4w9WgXcQ"),
    ],
)
def test_valid_youtube_urls(raw: str, expected_id: str) -> None:
    res = validate_youtube_url(raw)
    assert res.video_id == expected_id
    assert res.canonical_url == f"https://www.youtube.com/watch?v={expected_id}"


@pytest.mark.parametrize(
    "bad_url",
    [
        "",
        "   ",
        "http://www.youtube.com/watch?v=dQw4w9WgXcQ",
        "file:///etc/passwd",
        "javascript:alert(1)",
        "https://127.0.0.1/watch?v=dQw4w9WgXcQ",
        "https://192.168.1.10/watch?v=dQw4w9WgXcQ",
        "https://[::1]/watch?v=dQw4w9WgXcQ",
        "https://localhost/watch?v=dQw4w9WgXcQ",
        "https://evil.example.com/watch?v=dQw4w9WgXcQ",
        "https://www.youtube.com/watch?v=short",
        "https://www.youtube.com/watch?v=invalid$chars",
        "https://user:pass@www.youtube.com/watch?v=dQw4w9WgXcQ",
    ],
)
def test_invalid_youtube_urls_rejected_with_thai_message(bad_url: str) -> None:
    with pytest.raises(UrlValidationError) as exc_info:
        validate_youtube_url(bad_url)
    assert exc_info.value.error_code == "INVALID_URL"
    assert any("\u0e00" <= ch <= "\u0e7f" for ch in exc_info.value.message_th)
