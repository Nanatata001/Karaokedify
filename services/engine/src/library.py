"""Atomic JSON library store for favorites, history, cached tiers, and lyrics offsets."""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path

from contracts.models import LibraryEntry


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class LibraryStore:
    """Persists LibraryEntry records atomically to library.json."""

    def __init__(self, path: Path) -> None:
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._entries: dict[str, LibraryEntry] = {}
        self._load()

    def _load(self) -> None:
        if not self.path.is_file():
            self._entries = {}
            return
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            self._entries = {}
            return
        loaded: dict[str, LibraryEntry] = {}
        if isinstance(raw, list):
            for item in raw:
                try:
                    entry = LibraryEntry.model_validate(item)
                    loaded[entry.video_id] = entry
                except Exception:
                    continue
        self._entries = loaded

    def _save(self) -> None:
        payload = [entry.model_dump(by_alias=True) for entry in self.list_entries()]
        tmp_path = self.path.with_suffix(".tmp")
        tmp_path.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        os.replace(tmp_path, self.path)

    def list_entries(self, *, favorites_only: bool = False) -> list[LibraryEntry]:
        items = list(self._entries.values())
        if favorites_only:
            items = [e for e in items if e.favorite]
        items.sort(key=lambda e: e.last_played_iso, reverse=True)
        return items

    def get_entry(self, video_id: str) -> LibraryEntry | None:
        return self._entries.get(video_id)

    def upsert_played(
        self,
        *,
        video_id: str,
        url: str,
        title: str,
        artist: str | None = None,
        thumbnail_url: str | None = None,
        cached_tier: str | None = None,
    ) -> LibraryEntry:
        existing = self._entries.get(video_id)
        if existing is None:
            tiers = [cached_tier] if cached_tier else []
            entry = LibraryEntry(
                video_id=video_id,
                url=url,
                title=title,
                artist=artist,
                thumbnail_url=thumbnail_url,
                favorite=False,
                play_count=1,
                last_played_iso=_utc_now_iso(),
                lyrics_offset_sec=0.0,
                cached_tiers=tiers,
            )
        else:
            tiers = list(existing.cached_tiers)
            if cached_tier and cached_tier not in tiers:
                tiers.append(cached_tier)
            entry = existing.model_copy(
                update={
                    "url": url or existing.url,
                    "title": title or existing.title,
                    "artist": artist if artist is not None else existing.artist,
                    "thumbnail_url": thumbnail_url if thumbnail_url is not None else existing.thumbnail_url,
                    "play_count": existing.play_count + 1,
                    "last_played_iso": _utc_now_iso(),
                    "cached_tiers": tiers,
                }
            )
        self._entries[video_id] = entry
        self._save()
        return entry

    def toggle_favorite(self, video_id: str) -> LibraryEntry | None:
        existing = self._entries.get(video_id)
        if existing is None:
            return None
        updated = existing.model_copy(update={"favorite": not existing.favorite})
        self._entries[video_id] = updated
        self._save()
        return updated

    def set_lyrics_offset(
        self,
        video_id: str,
        offset_sec: float,
        *,
        url: str | None = None,
        title: str | None = None,
    ) -> LibraryEntry:
        clamped = max(-30.0, min(30.0, float(offset_sec)))
        existing = self._entries.get(video_id)
        if existing is None:
            entry = LibraryEntry(
                video_id=video_id,
                url=url or f"https://www.youtube.com/watch?v={video_id}",
                title=title or video_id,
                favorite=False,
                play_count=0,
                last_played_iso=_utc_now_iso(),
                lyrics_offset_sec=clamped,
                cached_tiers=[],
            )
        else:
            entry = existing.model_copy(update={"lyrics_offset_sec": clamped})
        self._entries[video_id] = entry
        self._save()
        return entry

    def get_lyrics_offset(self, video_id: str) -> float:
        existing = self._entries.get(video_id)
        return existing.lyrics_offset_sec if existing is not None else 0.0
