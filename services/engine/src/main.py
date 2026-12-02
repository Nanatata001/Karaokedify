"""FastAPI entrypoint for Karaokedify Local GPU Engine."""

from __future__ import annotations

import asyncio
import hmac
import importlib.util
import time
from collections.abc import Callable
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict

from contracts.models import (
    EngineCapabilities,
    LibraryEntry,
    LyricsOffsetRequest,
    LyricsResponse,
    PingResponse,
    PlayerControlRequest,
    QueueItem,
    QueueReorderRequest,
    QueueSubmitRequest,
    RoomState,
    SearchResult,
    to_camel,
)
from src import __version__
from src.cache import StemCache
from src.config import EngineConfig, load_config
from src.library import LibraryStore
from src.lyrics import LyricsService
from src.room_state import RoomStateManager
from src.url_validator import UrlValidationError
from src.vram_profile import GpuProfile, detect_gpu_profile
from src.worker_manager import GpuWorkerError, GpuWorkerManager
from src.yt_fetcher import YtFetchError, get_ytdlp_version, search_youtube

_LOCALHOST_CLIENTS = frozenset({"127.0.0.1", "::1", "localhost", "testclient"})


class TunnelUrlRequest(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")
    tunnel_url: str | None = None


def _is_pin_valid(provided: str | None, expected: str) -> bool:
    if not provided or not expected:
        return False
    return hmac.compare_digest(provided.strip(), expected.strip())


def _is_whisper_installed() -> bool:
    return importlib.util.find_spec("faster_whisper") is not None


def create_app(
    *,
    config: EngineConfig | None = None,
    gpu_profile: GpuProfile | None = None,
    worker_manager: GpuWorkerManager | None = None,
    search_fn: Callable[[str], list[SearchResult]] | None = None,
    auto_prepare: bool = True,
) -> FastAPI:
    cfg = config or load_config()
    profile = gpu_profile or detect_gpu_profile()
    cache = StemCache(
        cfg.cache_dir,
        max_cache_gb=cfg.max_cache_gb,
        raw_ttl_sec=cfg.raw_ttl_sec,
    )
    library = LibraryStore(cfg.cache_dir / "library.json")
    lyrics_service = LyricsService()
    manager_gpu = worker_manager or GpuWorkerManager(idle_timeout_sec=cfg.gpu_idle_sec)
    room = RoomStateManager(
        cache=cache,
        library=library,
        lyrics_service=lyrics_service,
        worker_manager=manager_gpu,
        gpu_profile=profile,
        auto_prepare=auto_prepare,
    )
    ytdlp_ver = get_ytdlp_version()
    whisper_avail = _is_whisper_installed()
    do_search = search_fn or search_youtube

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        cache.cleanup_expired_raw()
        try:
            yield
        finally:
            await room.shutdown()

    app = FastAPI(title="Karaokedify Local Engine", version=__version__, lifespan=lifespan)
    app.state.config = cfg
    app.state.room = room
    app.state.cache = cache
    app.state.library = library
    app.state.lyrics_service = lyrics_service
    app.state.worker_manager = manager_gpu

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def pin_auth_middleware(request: Request, call_next):
        path = request.url.path
        if request.method == "OPTIONS":
            return await call_next(request)
        if not path.startswith("/api/"):
            return await call_next(request)
        if path in ("/api/ping", "/api/internal/tunnel-url"):
            return await call_next(request)

        provided = request.headers.get("X-Karaokedify-Pin") or request.query_params.get("pin")
        if not _is_pin_valid(provided, cfg.pin):
            return JSONResponse(
                status_code=401,
                content={"detail": "รหัส PIN ไม่ถูกต้อง กรุณาตรวจสอบรหัสจากหน้าจอทีวี"},
            )
        return await call_next(request)

    @app.get("/api/ping", response_model=PingResponse)
    async def ping() -> PingResponse:
        return PingResponse()

    @app.post("/api/internal/tunnel-url")
    async def set_tunnel_url(body: TunnelUrlRequest, request: Request) -> dict[str, Any]:
        client_host = request.client.host if request.client else ""
        if client_host not in _LOCALHOST_CLIENTS:
            raise HTTPException(status_code=403, detail="อนุญาตเฉพาะการเรียกจากเครื่องนี้เท่านั้น")
        cfg.set_tunnel_url(body.tunnel_url)
        return {"ok": True, "tunnelUrl": cfg.tunnel_url}

    @app.get("/api/capabilities", response_model=EngineCapabilities)
    async def capabilities() -> EngineCapabilities:
        return EngineCapabilities(
            version=__version__,
            gpu_name=profile.gpu_name,
            vram_mb=profile.vram_mb,
            recommended_tier=profile.recommended_tier,
            supported_tiers=list(profile.supported_tiers),
            whisper_available=whisper_avail,
            ytdlp_version=ytdlp_ver,
            lan_url=cfg.lan_url,
            tunnel_url=cfg.tunnel_url,
            gpu_worker_awake=manager_gpu.is_awake,
        )

    @app.get("/api/search", response_model=list[SearchResult])
    async def search(q: str = Query(default="", min_length=1, max_length=200)) -> list[SearchResult]:
        try:
            return await asyncio.to_thread(do_search, q)
        except YtFetchError as exc:
            raise HTTPException(
                status_code=502,
                detail={"errorCode": exc.error_code, "messageTh": exc.message_th},
            ) from exc

    @app.get("/api/queue", response_model=RoomState)
    @app.get("/api/room", response_model=RoomState)
    async def get_queue() -> RoomState:
        return room.snapshot()

    @app.post("/api/queue", response_model=QueueItem)
    async def submit_queue(req: QueueSubmitRequest) -> QueueItem:
        try:
            return await room.submit_song(req)
        except UrlValidationError as exc:
            raise HTTPException(
                status_code=400,
                detail={"errorCode": exc.error_code, "messageTh": exc.message_th},
            ) from exc

    @app.delete("/api/queue/{item_id}", response_model=RoomState)
    async def delete_queue_item(item_id: str) -> RoomState:
        return await room.remove_song(item_id)

    @app.post("/api/queue/reorder", response_model=RoomState)
    async def reorder_queue(req: QueueReorderRequest) -> RoomState:
        return await room.reorder_song(req)

    @app.post("/api/player/control", response_model=RoomState)
    @app.post("/api/player", response_model=RoomState)
    async def player_control(req: PlayerControlRequest) -> RoomState:
        return await room.apply_control(req)

    @app.get("/api/stems/{cache_key}/{stem}")
    async def get_stem(cache_key: str, stem: str) -> FileResponse:
        if stem not in ("instrumental", "vocals"):
            raise HTTPException(status_code=404, detail="ไม่พบแทร็กเสียงที่ร้องขอ")
        try:
            stem_path = cache.get_stem_file(cache_key, stem)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="รหัสแคชไม่ถูกต้อง") from exc
        if stem_path is None or not stem_path.is_file():
            raise HTTPException(status_code=404, detail="ไม่พบไฟล์เสียงในแคช")
        return FileResponse(path=stem_path, media_type="audio/ogg", filename=f"{stem}.opus")

    @app.get("/api/lyrics/{video_id}", response_model=LyricsResponse)
    async def get_lyrics(video_id: str) -> LyricsResponse:
        offset = library.get_lyrics_offset(video_id)
        cached = lyrics_service.get_cached(video_id, offset_sec=offset)
        if cached is not None:
            return cached
        item = room.find_by_video_id(video_id)
        entry = library.get_entry(video_id)
        title = item.title if item else (entry.title if entry else "")
        artist = item.artist if item else (entry.artist if entry else None)
        duration = item.duration_sec if item else None
        if not title:
            return LyricsResponse(video_id=video_id, source="none", offset_sec=offset, lines=[])
        return await lyrics_service.resolve_layer1(
            video_id,
            title=title,
            artist=artist,
            duration_sec=duration,
            offset_sec=offset,
        )

    @app.post("/api/lyrics/{video_id}/transcribe", response_model=LyricsResponse)
    async def transcribe_lyrics(video_id: str) -> LyricsResponse:
        item = room.find_by_video_id(video_id)
        vocals_path: Path | None = None
        if item and item.cache_key:
            vocals_path = cache.get_stem_file(item.cache_key, "vocals")
        if vocals_path is None:
            raise HTTPException(
                status_code=404,
                detail="ต้องแยกเสียงร้องของเพลงนี้ก่อนจึงจะถอดเนื้อเพลงด้วย Whisper ได้",
            )
        offset = library.get_lyrics_offset(video_id)
        try:
            device = "cuda" if profile.is_cuda else "cpu"
            return await lyrics_service.transcribe_layer2(
                video_id,
                vocals_path,
                manager_gpu,
                device=device,
                offset_sec=offset,
            )
        except GpuWorkerError as exc:
            raise HTTPException(
                status_code=500,
                detail={"errorCode": exc.error_code, "messageTh": "ถอดเนื้อเพลงด้วย Whisper ไม่สำเร็จ"},
            ) from exc

    @app.patch("/api/lyrics/{video_id}/offset", response_model=LyricsResponse)
    @app.put("/api/lyrics/{video_id}/offset", response_model=LyricsResponse)
    async def update_lyrics_offset(video_id: str, req: LyricsOffsetRequest) -> LyricsResponse:
        item = room.find_by_video_id(video_id)
        library.set_lyrics_offset(
            video_id,
            req.offset_sec,
            url=f"https://www.youtube.com/watch?v={video_id}",
            title=item.title if item else None,
        )
        await room.update_lyrics_offset(video_id, req.offset_sec)
        cached = lyrics_service.get_cached(video_id, offset_sec=req.offset_sec)
        if cached is not None:
            lyrics_service.put_cached(cached)
            return cached
        return LyricsResponse(video_id=video_id, source="none", offset_sec=req.offset_sec, lines=[])

    @app.get("/api/library", response_model=list[LibraryEntry])
    async def list_library(favorites: bool = Query(default=False)) -> list[LibraryEntry]:
        return library.list_entries(favorites_only=favorites)

    @app.post("/api/library/{video_id}/favorite", response_model=LibraryEntry)
    async def toggle_favorite(video_id: str) -> LibraryEntry:
        entry = library.toggle_favorite(video_id)
        if entry is None:
            raise HTTPException(status_code=404, detail="ไม่พบเพลงนี้ในคลังเพลง")
        return entry

    @app.websocket("/ws/room")
    async def ws_room(websocket: WebSocket) -> None:
        provided = websocket.query_params.get("pin") or websocket.headers.get("X-Karaokedify-Pin")
        if not _is_pin_valid(provided, cfg.pin):
            await websocket.close(code=4401)
            return

        await websocket.accept()
        await room.connect(websocket)
        try:
            while True:
                data = await websocket.receive_json()
                if isinstance(data, dict) and data.get("type") == "ping":
                    await websocket.send_json(
                        {"type": "pong", "serverTimestampMs": int(time.time() * 1000)}
                    )
        except WebSocketDisconnect:
            pass
        finally:
            room.disconnect(websocket)

    # LAN static fallback: serve built SPA from apps/web/dist when present
    dist_dir = cfg.web_dist_dir
    if dist_dir.is_dir():
        assets_dir = dist_dir / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="web-assets")

        index_html = dist_dir / "index.html"

        @app.get("/{full_path:path}", include_in_schema=False)
        async def spa_fallback(full_path: str):
            candidate = (dist_dir / full_path).resolve()
            if full_path and candidate.is_file() and str(candidate).startswith(str(dist_dir.resolve())):
                return FileResponse(candidate)
            if index_html.is_file():
                return FileResponse(index_html)
            raise HTTPException(status_code=404, detail="Not Found")

    return app


app = create_app()
