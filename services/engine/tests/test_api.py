"""FastAPI TestClient integration tests covering REST, PIN auth, and WebSocket room state."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from contracts.models import SearchResult
from src.config import EngineConfig
from src.main import create_app
from src.vram_profile import build_gpu_profile


def _make_client(tmp_path: Path) -> tuple[TestClient, dict[str, str]]:
    cfg = EngineConfig(
        host="127.0.0.1",
        port=8765,
        pin="123456",
        cache_dir=tmp_path / "cache",
        gpu_idle_sec=300,
        raw_ttl_sec=1800,
        lan_ip="192.168.1.50",
        web_dist_dir=tmp_path / "no_dist",
    )

    def fake_search(q: str) -> list[SearchResult]:
        return [
            SearchResult(
                video_id="dQw4w9WgXcQ",
                title=f"ผลค้นหา: {q}",
                channel="Demo Channel",
                duration_sec=210,
                thumbnail_url="https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
                url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            )
        ]

    app = create_app(
        config=cfg,
        gpu_profile=build_gpu_profile("NVIDIA GeForce RTX 3050", 8192),
        search_fn=fake_search,
        auto_prepare=False,
    )
    return TestClient(app), {"X-Karaokedify-Pin": "123456"}


def test_ping_open_and_pin_enforcement(tmp_path: Path) -> None:
    client, headers = _make_client(tmp_path)
    with client:
        r_ping = client.get("/api/ping")
        assert r_ping.status_code == 200
        assert r_ping.json() == {"ok": True, "service": "karaokedify-engine"}

        # Protected endpoint without PIN -> 401
        r_unauth = client.get("/api/capabilities")
        assert r_unauth.status_code == 401

        # Wrong PIN -> 401
        r_wrong = client.get("/api/capabilities", headers={"X-Karaokedify-Pin": "000000"})
        assert r_wrong.status_code == 401

        # Valid PIN -> 200 with camelCase fields
        r_ok = client.get("/api/capabilities", headers=headers)
        assert r_ok.status_code == 200
        body = r_ok.json()
        assert body["recommendedTier"] == "studio"
        assert body["vramMb"] == 8192
        assert body["lanUrl"] == "http://192.168.1.50:8765"
        assert body["gpuWorkerAwake"] is False


def test_internal_tunnel_url_and_search(tmp_path: Path) -> None:
    client, headers = _make_client(tmp_path)
    with client:
        r_tunnel = client.post(
            "/api/internal/tunnel-url",
            json={"tunnelUrl": "https://demo-karaokedify.trycloudflare.com"},
        )
        assert r_tunnel.status_code == 200
        assert r_tunnel.json()["tunnelUrl"] == "https://demo-karaokedify.trycloudflare.com"

        caps = client.get("/api/capabilities", headers=headers).json()
        assert caps["tunnelUrl"] == "https://demo-karaokedify.trycloudflare.com"

        r_search = client.get("/api/search", params={"q": "คาราโอเกะ"}, headers=headers)
        assert r_search.status_code == 200
        results = r_search.json()
        assert len(results) == 1
        assert results[0]["videoId"] == "dQw4w9WgXcQ"


def test_queue_reorder_control_lyrics_offset_and_library(tmp_path: Path) -> None:
    client, headers = _make_client(tmp_path)
    with client:
        # Invalid URL rejected with 400
        r_bad = client.post(
            "/api/queue",
            json={"url": "http://127.0.0.1/watch?v=dQw4w9WgXcQ", "tier": "studio"},
            headers=headers,
        )
        assert r_bad.status_code == 400

        # Submit 3 songs
        s1 = client.post(
            "/api/queue",
            json={"url": "https://youtu.be/aaaaaaaaaaa", "tier": "studio", "singerName": "บีม"},
            headers=headers,
        ).json()
        s2 = client.post(
            "/api/queue",
            json={"url": "https://youtu.be/bbbbbbbbbbb", "tier": "fast_gpu"},
            headers=headers,
        ).json()
        s3 = client.post(
            "/api/queue",
            json={"url": "https://youtu.be/ccccccccccc", "tier": "fast_gpu"},
            headers=headers,
        ).json()

        # Reorder s3 to top (below nowPlaying s1)
        r_re = client.post(
            "/api/queue/reorder",
            json={"id": s3["id"], "direction": "top"},
            headers=headers,
        )
        assert r_re.status_code == 200
        ids = [item["id"] for item in r_re.json()["queue"]]
        assert ids == [s1["id"], s3["id"], s2["id"]]

        # Player control
        r_ctrl = client.post(
            "/api/player/control",
            json={"action": "pitchSemitones", "value": -2},
            headers=headers,
        )
        assert r_ctrl.status_code == 200
        assert r_ctrl.json()["pitchSemitones"] == -2

        # Lyrics offset persists to library and queue item
        r_off = client.patch(
            "/api/lyrics/aaaaaaaaaaa/offset",
            json={"offsetSec": 1.5},
            headers=headers,
        )
        assert r_off.status_code == 200
        assert r_off.json()["offsetSec"] == 1.5

        r_lib = client.get("/api/library", headers=headers)
        assert r_lib.status_code == 200
        entries = r_lib.json()
        assert any(e["videoId"] == "aaaaaaaaaaa" and e["lyricsOffsetSec"] == 1.5 for e in entries)

        r_fav = client.post("/api/library/aaaaaaaaaaa/favorite", headers=headers)
        assert r_fav.status_code == 200
        assert r_fav.json()["favorite"] is True


def test_ws_room_monotonic_state_version_and_heartbeat(tmp_path: Path) -> None:
    client, headers = _make_client(tmp_path)
    with client:
        with client.websocket_connect("/ws/room?pin=123456") as ws:
            initial = ws.receive_json()
            v0 = initial["stateVersion"]
            assert isinstance(v0, int)
            assert initial["serverTimestampMs"] > 0

            # Heartbeat ping -> pong
            ws.send_json({"type": "ping"})
            pong = ws.receive_json()
            assert pong["type"] == "pong"
            assert pong["serverTimestampMs"] > 0

            # Mutate via REST -> WS receives monotonic stateVersion > v0
            client.post(
                "/api/queue",
                json={"url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "tier": "studio"},
                headers=headers,
            )
            update = ws.receive_json()
            assert update["stateVersion"] > v0
            assert len(update["queue"]) == 1
