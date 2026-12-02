"""Two-layer lyrics service: Layer 1 (LRCLIB + YouTube captions) -> Layer 2 (Whisper)."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import httpx

from contracts.models import LyricLine, LyricWord, LyricsResponse
from src.worker_manager import GpuWorkerManager

_BRACKET_NOISE_RE = re.compile(
    r"[\(\[\{【「][^)\]}】」]*(?:official|mv|m/v|music\s*video|lyric|audio|live|hd|4k|ver\.?|version|visualizer|karaoke)[^)\]}】」]*[\)\]\}】」]",
    re.IGNORECASE,
)
_LRC_LINE_RE = re.compile(r"^((?:\[\d{1,2}:\d{2}(?:\.\d{1,3})?\])+)(.*)$")
_LRC_TAG_RE = re.compile(r"\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]")


def clean_song_title(raw_title: str) -> tuple[str, str | None]:
    """Strip Official MV / 4K / Lyric noise and split 'Artist - Title' when present."""
    cleaned = _BRACKET_NOISE_RE.sub("", raw_title or "")
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip(" -|")
    if " - " in cleaned:
        artist, title = cleaned.split(" - ", 1)
        return title.strip(), artist.strip() or None
    return cleaned.strip(), None


def parse_lrc(lrc_text: str) -> list[LyricLine]:
    """Parse LRC synced timestamps into sorted LyricLine entries."""
    entries: list[tuple[float, str]] = []
    for raw_line in (lrc_text or "").splitlines():
        match = _LRC_LINE_RE.match(raw_line.strip())
        if not match:
            continue
        tags_str, text = match.group(1), match.group(2).strip()
        if not text:
            continue
        for mm, ss, frac in _LRC_TAG_RE.findall(tags_str):
            minutes = int(mm)
            seconds = int(ss)
            ms = int(frac.ljust(3, "0")[:3]) if frac else 0
            start = round(minutes * 60 + seconds + ms / 1000.0, 3)
            entries.append((start, text))

    entries.sort(key=lambda pair: pair[0])
    lines: list[LyricLine] = []
    for idx, (start, text) in enumerate(entries):
        end = entries[idx + 1][0] if idx + 1 < len(entries) else None
        lines.append(LyricLine(start=start, end=end, text=text))
    return lines


async def fetch_lrclib_lyrics(
    title: str,
    artist: str | None = None,
    duration_sec: int | None = None,
    *,
    client: httpx.AsyncClient | None = None,
) -> list[LyricLine]:
    """Query LRCLIB public API for synced LRC lyrics."""
    track, parsed_artist = clean_song_title(title)
    use_artist = artist or parsed_artist
    if not track:
        return []

    owns_client = client is None
    http = client or httpx.AsyncClient(timeout=8.0)
    try:
        params: dict[str, Any] = {"track_name": track}
        if use_artist:
            params["artist_name"] = use_artist
        if duration_sec and duration_sec > 0:
            params["duration"] = int(duration_sec)

        resp = await http.get("https://lrclib.net/api/search", params=params)
        if resp.status_code != 200:
            return []
        payload = resp.json()
        if not isinstance(payload, list):
            return []

        for item in payload:
            synced = item.get("syncedLyrics")
            if isinstance(synced, str) and synced.strip():
                parsed = parse_lrc(synced)
                if parsed:
                    return parsed
        return []
    except Exception:
        return []
    finally:
        if owns_client:
            await http.aclose()


class LyricsService:
    """Caches lyrics responses and orchestrates Layer 1 (LRCLIB) + Layer 2 (Whisper)."""

    def __init__(self) -> None:
        self._cache: dict[str, LyricsResponse] = {}

    def get_cached(self, video_id: str, offset_sec: float = 0.0) -> LyricsResponse | None:
        cached = self._cache.get(video_id)
        if cached is None:
            return None
        return cached.model_copy(update={"offset_sec": offset_sec})

    def put_cached(self, response: LyricsResponse) -> None:
        self._cache[response.video_id] = response

    async def resolve_layer1(
        self,
        video_id: str,
        *,
        title: str = "",
        artist: str | None = None,
        duration_sec: int | None = None,
        offset_sec: float = 0.0,
        client: httpx.AsyncClient | None = None,
    ) -> LyricsResponse:
        existing = self.get_cached(video_id, offset_sec=offset_sec)
        if existing is not None and existing.source != "none":
            return existing

        lines = await fetch_lrclib_lyrics(
            title=title,
            artist=artist,
            duration_sec=duration_sec,
            client=client,
        )
        if lines:
            resp = LyricsResponse(
                video_id=video_id,
                source="lrclib",
                offset_sec=offset_sec,
                lines=lines,
            )
            self._cache[video_id] = resp
            return resp

        empty = LyricsResponse(
            video_id=video_id,
            source="none",
            offset_sec=offset_sec,
            lines=[],
        )
        self._cache[video_id] = empty
        return empty

    async def transcribe_layer2(
        self,
        video_id: str,
        vocals_path: Path,
        worker_manager: GpuWorkerManager,
        *,
        device: str = "cuda",
        offset_sec: float = 0.0,
    ) -> LyricsResponse:
        raw_lines = await worker_manager.transcribe(vocals_path, device=device)
        lines: list[LyricLine] = []
        for item in raw_lines:
            raw_words = item.get("words")
            words = (
                [
                    LyricWord(
                        start=float(w["start"]),
                        end=float(w["end"]),
                        text=str(w["text"]),
                    )
                    for w in raw_words
                ]
                if raw_words
                else None
            )
            lines.append(
                LyricLine(
                    start=float(item["start"]),
                    end=float(item["end"]) if item.get("end") is not None else None,
                    text=str(item["text"]),
                    words=words,
                )
            )
        resp = LyricsResponse(
            video_id=video_id,
            source="whisper" if lines else "none",
            offset_sec=offset_sec,
            lines=lines,
        )
        self._cache[video_id] = resp
        return resp
