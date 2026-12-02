"""Karaokedify Shared Contract — Pydantic v2 Models (Wave 0 Locked).

Wire format is strictly camelCase JSON to match contracts/types.ts.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


def to_camel(snake: str) -> str:
    parts = snake.split("_")
    return parts[0] + "".join(word.capitalize() for word in parts[1:])


class CamelModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
    )


QualityTier = Literal["instant", "webgpu", "fast_gpu", "studio"]
EngineQualityTier = Literal["fast_gpu", "studio"]
StudioVocalMode = Literal["keep_backing", "clean_instrumental"]
JobStatus = Literal["queued", "downloading", "separating", "lyrics", "ready", "failed"]
ErrorCode = Literal[
    "INVALID_URL",
    "BOT_BLOCKED",
    "NETWORK",
    "EXTRACTOR_OUTDATED",
    "OOM",
    "INTERNAL",
]
LyricsSource = Literal["lrclib", "youtube", "whisper", "none"]
ReorderDirection = Literal["up", "down", "top"]
PlayerAction = Literal["play", "pause", "seek", "next", "vocalVolume", "pitchSemitones"]


class PingResponse(CamelModel):
    ok: Literal[True] = True
    service: Literal["karaokedify-engine"] = "karaokedify-engine"


class EngineCapabilities(CamelModel):
    version: str
    gpu_name: str | None = None
    vram_mb: int = Field(ge=0)
    recommended_tier: EngineQualityTier
    supported_tiers: list[EngineQualityTier]
    whisper_available: bool = False
    ytdlp_version: str | None = None
    lan_url: str | None = None
    tunnel_url: str | None = None
    gpu_worker_awake: bool = False


class SearchResult(CamelModel):
    video_id: str
    title: str
    channel: str
    duration_sec: int = Field(ge=0)
    thumbnail_url: str
    url: str


class QueueSubmitRequest(CamelModel):
    url: str
    tier: EngineQualityTier = "fast_gpu"
    studio_vocal_mode: StudioVocalMode = "keep_backing"
    ultra_overlap: bool = False
    singer_name: str | None = None


class QueueReorderRequest(CamelModel):
    id: str
    direction: ReorderDirection


class StemUrls(CamelModel):
    instrumental_url: str
    vocals_url: str


class LyricWord(CamelModel):
    start: float = Field(ge=0.0)
    end: float = Field(ge=0.0)
    text: str


class LyricLine(CamelModel):
    start: float = Field(ge=0.0)
    end: float | None = Field(default=None, ge=0.0)
    text: str
    words: list[LyricWord] | None = None


class LyricsResponse(CamelModel):
    video_id: str
    source: LyricsSource
    offset_sec: float = Field(default=0.0, ge=-30.0, le=30.0)
    lines: list[LyricLine] = Field(default_factory=list)


class LyricsOffsetRequest(CamelModel):
    offset_sec: float = Field(ge=-30.0, le=30.0)


class QueueItem(CamelModel):
    id: str
    video_id: str
    title: str
    artist: str | None = None
    singer_name: str | None = None
    duration_sec: int = Field(ge=0)
    thumbnail_url: str | None = None
    tier: EngineQualityTier
    studio_vocal_mode: StudioVocalMode = "keep_backing"
    ultra_overlap: bool = False
    status: JobStatus
    progress: float = Field(ge=0.0, le=100.0)
    status_message_th: str
    error_code: ErrorCode | None = None
    cache_key: str | None = None
    stems: StemUrls | None = None
    lyrics_source: LyricsSource | None = None
    lyrics_offset_sec: float = Field(default=0.0, ge=-30.0, le=30.0)


class RoomState(CamelModel):
    state_version: int = Field(ge=0)
    server_timestamp_ms: int = Field(ge=0)
    now_playing_id: str | None = None
    is_playing: bool = False
    position_sec: float = Field(default=0.0, ge=0.0)
    countdown_sec: int = Field(default=0, ge=0, le=10)
    vocal_volume: float = Field(default=0.0, ge=0.0, le=1.0)
    pitch_semitones: int = Field(default=0, ge=-6, le=6)
    queue: list[QueueItem] = Field(default_factory=list)


class PlayerControlRequest(CamelModel):
    action: PlayerAction
    value: float | None = None


class LibraryEntry(CamelModel):
    video_id: str
    url: str
    title: str
    artist: str | None = None
    thumbnail_url: str | None = None
    favorite: bool = False
    play_count: int = Field(default=0, ge=0)
    last_played_iso: str
    lyrics_offset_sec: float = Field(default=0.0, ge=-30.0, le=30.0)
    cached_tiers: list[str] = Field(default_factory=list)
