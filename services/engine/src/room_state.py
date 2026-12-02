"""Authoritative RoomState manager, WebSocket broadcaster, and Lookahead=1 scheduler."""

from __future__ import annotations

import asyncio
import tempfile
import time
import uuid
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

from fastapi import WebSocket

from contracts.models import (
    ErrorCode,
    PlayerControlRequest,
    QueueItem,
    QueueReorderRequest,
    QueueSubmitRequest,
    RoomState,
    StemUrls,
)
from src.cache import StemCache, compute_cache_key
from src.library import LibraryStore
from src.lyrics import LyricsService, clean_song_title
from src.queue_logic import (
    enqueue_item,
    find_duplicate,
    remove_item,
    reorder_item,
    select_next_to_prepare,
)
from src.url_validator import validate_youtube_url
from src.vram_profile import GpuProfile, resolve_separation_params
from src.worker_manager import GpuWorkerError, GpuWorkerManager
from src.yt_fetcher import YtFetchError, download_bestaudio, fetch_metadata

PrepareCallback = Callable[[QueueItem], Awaitable[None]]


def _now_ms() -> int:
    return int(time.time() * 1000)


class RoomStateManager:
    """Owns RoomState with monotonic stateVersion, WS clients, and Lookahead=1 jobs."""

    def __init__(
        self,
        *,
        cache: StemCache,
        library: LibraryStore,
        lyrics_service: LyricsService,
        worker_manager: GpuWorkerManager,
        gpu_profile: GpuProfile,
        auto_prepare: bool = True,
        prepare_override: PrepareCallback | None = None,
    ) -> None:
        self.cache = cache
        self.library = library
        self.lyrics_service = lyrics_service
        self.worker_manager = worker_manager
        self.gpu_profile = gpu_profile
        self.auto_prepare = auto_prepare
        self._prepare_override = prepare_override

        self._state = RoomState(
            state_version=0,
            server_timestamp_ms=_now_ms(),
            now_playing_id=None,
            is_playing=False,
            position_sec=0.0,
            countdown_sec=0,
            vocal_volume=0.0,
            pitch_semitones=0,
            queue=[],
        )
        self._clients: set[WebSocket] = set()
        self._bg_task: asyncio.Task[None] | None = None

    def snapshot(self) -> RoomState:
        return self._state.model_copy(update={"server_timestamp_ms": _now_ms()})

    def _commit(self, **updates: Any) -> RoomState:
        self._state = self._state.model_copy(
            update={
                **updates,
                "state_version": self._state.state_version + 1,
                "server_timestamp_ms": _now_ms(),
            }
        )
        return self._state

    async def connect(self, ws: WebSocket) -> None:
        self._clients.add(ws)
        await ws.send_json(self.snapshot().model_dump(by_alias=True))

    def disconnect(self, ws: WebSocket) -> None:
        self._clients.discard(ws)

    async def broadcast(self) -> None:
        if not self._clients:
            return
        payload = self.snapshot().model_dump(by_alias=True)
        dead: list[WebSocket] = []
        for ws in list(self._clients):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self._clients.discard(ws)

    def find_item(self, item_id: str) -> QueueItem | None:
        return next((item for item in self._state.queue if item.id == item_id), None)

    def find_by_video_id(self, video_id: str) -> QueueItem | None:
        return next((item for item in self._state.queue if item.video_id == video_id), None)

    async def submit_song(
        self,
        req: QueueSubmitRequest,
        *,
        title: str | None = None,
        artist: str | None = None,
        duration_sec: int = 0,
        thumbnail_url: str | None = None,
    ) -> QueueItem:
        validated = validate_youtube_url(req.url)
        existing = find_duplicate(
            self._state.queue,
            validated.video_id,
            tier=req.tier,
            studio_vocal_mode=req.studio_vocal_mode,
        )
        if existing is not None:
            return existing

        cache_key = compute_cache_key(
            validated.video_id,
            req.tier,
            req.studio_vocal_mode,
            req.ultra_overlap,
        )
        cached = self.cache.get_stems(cache_key)
        saved_offset = self.library.get_lyrics_offset(validated.video_id)
        item_id = f"job-{uuid.uuid4().hex[:8]}"

        if cached is not None:
            status = "ready"
            progress = 100.0
            status_msg = "พร้อมร้องแล้ว"
            stems: StemUrls | None = StemUrls(
                instrumental_url=f"/api/stems/{cache_key}/instrumental",
                vocals_url=f"/api/stems/{cache_key}/vocals",
            )
        else:
            status = "queued"
            progress = 0.0
            status_msg = "รอคิวเตรียมเพลง"
            stems = None

        item = QueueItem(
            id=item_id,
            video_id=validated.video_id,
            title=title or f"YouTube ({validated.video_id})",
            artist=artist,
            singer_name=req.singer_name,
            duration_sec=max(0, duration_sec),
            thumbnail_url=thumbnail_url or f"https://i.ytimg.com/vi/{validated.video_id}/hqdefault.jpg",
            tier=req.tier,
            studio_vocal_mode=req.studio_vocal_mode,
            ultra_overlap=req.ultra_overlap,
            status=status,
            progress=progress,
            status_message_th=status_msg,
            error_code=None,
            cache_key=cache_key,
            stems=stems,
            lyrics_source=None,
            lyrics_offset_sec=saved_offset,
        )

        new_queue = enqueue_item(self._state.queue, item)
        now_playing = self._state.now_playing_id or item.id
        self._commit(queue=new_queue, now_playing_id=now_playing)
        await self.broadcast()
        self._schedule_lookahead()
        return item

    async def remove_song(self, item_id: str) -> RoomState:
        new_queue, removed = remove_item(self._state.queue, item_id)
        if removed is None:
            return self.snapshot()

        now_playing = self._state.now_playing_id
        is_playing = self._state.is_playing
        position = self._state.position_sec
        if now_playing == item_id:
            now_playing = new_queue[0].id if new_queue else None
            is_playing = False
            position = 0.0

        state = self._commit(
            queue=new_queue,
            now_playing_id=now_playing,
            is_playing=is_playing,
            position_sec=position,
        )
        await self.broadcast()
        self._schedule_lookahead()
        return state

    async def reorder_song(self, req: QueueReorderRequest) -> RoomState:
        new_queue = reorder_item(
            self._state.queue,
            req.id,
            req.direction,
            now_playing_id=self._state.now_playing_id,
        )
        if new_queue == self._state.queue:
            return self.snapshot()
        state = self._commit(queue=new_queue)
        await self.broadcast()
        self._schedule_lookahead()
        return state

    async def apply_control(self, req: PlayerControlRequest) -> RoomState:
        action = req.action
        updates: dict[str, Any] = {}

        if action == "play":
            updates["is_playing"] = True
        elif action == "pause":
            updates["is_playing"] = False
        elif action == "seek":
            updates["position_sec"] = max(0.0, float(req.value or 0.0))
        elif action == "vocalVolume":
            updates["vocal_volume"] = max(0.0, min(1.0, float(req.value or 0.0)))
        elif action == "pitchSemitones":
            updates["pitch_semitones"] = max(-6, min(6, int(round(req.value or 0.0))))
        elif action == "next":
            queue = list(self._state.queue)
            if self._state.now_playing_id:
                queue, _ = remove_item(queue, self._state.now_playing_id)
            updates["queue"] = queue
            updates["now_playing_id"] = queue[0].id if queue else None
            updates["position_sec"] = 0.0
            updates["is_playing"] = bool(queue)

        state = self._commit(**updates)
        await self.broadcast()
        if action == "next":
            self._schedule_lookahead()
        return state

    async def update_lyrics_offset(self, video_id: str, offset_sec: float) -> RoomState:
        changed = False
        updated_queue: list[QueueItem] = []
        for item in self._state.queue:
            if item.video_id == video_id:
                updated_queue.append(item.model_copy(update={"lyrics_offset_sec": offset_sec}))
                changed = True
            else:
                updated_queue.append(item)
        if not changed:
            return self.snapshot()
        state = self._commit(queue=updated_queue)
        await self.broadcast()
        return state

    async def _update_item(self, item_id: str, **fields: Any) -> QueueItem | None:
        updated_item: QueueItem | None = None
        new_queue: list[QueueItem] = []
        for item in self._state.queue:
            if item.id == item_id:
                updated_item = item.model_copy(update=fields)
                new_queue.append(updated_item)
            else:
                new_queue.append(item)
        if updated_item is None:
            return None
        self._commit(queue=new_queue)
        await self.broadcast()
        return updated_item

    def _schedule_lookahead(self) -> None:
        if not self.auto_prepare:
            return
        if self._bg_task is not None and not self._bg_task.done():
            return
        next_item = select_next_to_prepare(self._state.queue, self._state.now_playing_id)
        if next_item is None:
            return
        self._bg_task = asyncio.create_task(self._run_prepare_loop())

    async def _run_prepare_loop(self) -> None:
        while True:
            item = select_next_to_prepare(self._state.queue, self._state.now_playing_id)
            if item is None:
                return
            if self._prepare_override is not None:
                await self._prepare_override(item)
            else:
                await self._prepare_item(item)

    async def _prepare_item(self, item: QueueItem) -> None:
        url = f"https://www.youtube.com/watch?v={item.video_id}"
        cache_key = item.cache_key or compute_cache_key(
            item.video_id, item.tier, item.studio_vocal_mode, item.ultra_overlap
        )
        try:
            await self._update_item(
                item.id,
                status="downloading",
                progress=10.0,
                status_message_th="กำลังดาวน์โหลดเสียงจาก YouTube...",
            )

            raw_audio = self.cache.get_raw_audio(item.video_id)
            title = item.title
            artist = item.artist
            duration_sec = item.duration_sec
            thumbnail_url = item.thumbnail_url

            if title.startswith("YouTube ("):
                meta = await asyncio.to_thread(fetch_metadata, url)
                raw_title = str(meta.get("title") or title)
                clean_title, parsed_artist = clean_song_title(raw_title)
                title = clean_title or raw_title
                artist = artist or parsed_artist or (str(meta.get("uploader")) if meta.get("uploader") else None)
                duration_sec = int(meta.get("duration") or duration_sec or 0)
                if meta.get("thumbnail"):
                    thumbnail_url = str(meta["thumbnail"])
                await self._update_item(
                    item.id,
                    title=title,
                    artist=artist,
                    duration_sec=duration_sec,
                    thumbnail_url=thumbnail_url,
                    progress=25.0,
                )

            if raw_audio is None:
                with tempfile.TemporaryDirectory(prefix="karaokedify_dl_") as tmp_dir:
                    downloaded = await asyncio.to_thread(download_bestaudio, url, Path(tmp_dir))
                    raw_audio = self.cache.store_raw_audio(item.video_id, downloaded)

            await self._update_item(
                item.id,
                status="separating",
                progress=45.0,
                status_message_th="กำลังแยกเสียงร้องด้วย AI...",
            )

            params = resolve_separation_params(
                self.gpu_profile,
                item.tier,
                item.studio_vocal_mode,
                item.ultra_overlap,
            )
            with tempfile.TemporaryDirectory(prefix="karaokedify_sep_") as sep_dir:
                inst_wav, voc_wav = await self.worker_manager.separate(
                    raw_audio,
                    Path(sep_dir),
                    params,
                )
                await asyncio.to_thread(
                    self.cache.store_stems,
                    cache_key,
                    inst_wav,
                    voc_wav,
                    convert_opus=True,
                    metadata={
                        "videoId": item.video_id,
                        "tier": item.tier,
                        "studioVocalMode": item.studio_vocal_mode,
                    },
                )

            await self._update_item(
                item.id,
                status="lyrics",
                progress=85.0,
                status_message_th="กำลังค้นหาเนื้อเพลง...",
            )

            saved_offset = self.library.get_lyrics_offset(item.video_id)
            lyrics_resp = await self.lyrics_service.resolve_layer1(
                item.video_id,
                title=title,
                artist=artist,
                duration_sec=duration_sec,
                offset_sec=saved_offset,
            )

            tier_label = (
                f"{item.tier}:{item.studio_vocal_mode}" if item.tier == "studio" else item.tier
            )
            self.library.upsert_played(
                video_id=item.video_id,
                url=url,
                title=title,
                artist=artist,
                thumbnail_url=thumbnail_url,
                cached_tier=tier_label,
            )

            await self._update_item(
                item.id,
                status="ready",
                progress=100.0,
                status_message_th="พร้อมร้องแล้ว",
                error_code=None,
                cache_key=cache_key,
                stems=StemUrls(
                    instrumental_url=f"/api/stems/{cache_key}/instrumental",
                    vocals_url=f"/api/stems/{cache_key}/vocals",
                ),
                lyrics_source=lyrics_resp.source,
                lyrics_offset_sec=saved_offset,
            )
        except YtFetchError as exc:
            await self._mark_failed(item.id, exc.error_code, exc.message_th)
        except GpuWorkerError as exc:
            msg = (
                "หน่วยความจำการ์ดจอไม่เพียงพอ กรุณาลองโหมด fast_gpu"
                if exc.error_code == "OOM"
                else "แยกเสียงร้องไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
            )
            await self._mark_failed(item.id, exc.error_code, msg)
        except Exception:
            await self._mark_failed(item.id, "INTERNAL", "เกิดข้อผิดพลาดในการเตรียมเพลง")

    async def _mark_failed(self, item_id: str, error_code: ErrorCode, message_th: str) -> None:
        await self._update_item(
            item_id,
            status="failed",
            error_code=error_code,
            status_message_th=message_th,
        )

    async def shutdown(self) -> None:
        if self._bg_task is not None and not self._bg_task.done():
            self._bg_task.cancel()
            try:
                await self._bg_task
            except asyncio.CancelledError:
                pass
        await self.worker_manager.shutdown()
