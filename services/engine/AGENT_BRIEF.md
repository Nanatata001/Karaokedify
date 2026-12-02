# Agent 1 Brief — `services/engine/` (Python 3.11 FastAPI + Idle GPU Worker)

## Files Owned
- Everything inside `services/engine/` ONLY.
- **DO NOT TOUCH:** `AGENTS.md`, `contracts/*`, `scripts/*`, `apps/web/*`, `apps/extension/*`.

## Read First
- `d:\Karaokedify\AGENTS.md`
- `d:\Karaokedify\contracts\models.py`
- `d:\Karaokedify\contracts\fixtures\*.json`

## Required Modules (`services/engine/src/`)
1. `config.py`: Load `.env`, auto-generate 6-digit `KARAOKEDIFY_PIN` on first boot (persist to `.env` or runtime config), detect LAN IP (`socket`), store `tunnel_url` (updated via localhost-only `POST /api/internal/tunnel-url`).
2. `vram_profile.py`: Auto-detect VRAM (`torch.cuda` / `nvidia-smi` / CPU fallback). `>=7500 MB` -> `recommendedTier="studio"`, `keep_backing` uses `mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt`, `clean_instrumental` uses `model_bs_roformer_ep_317_sdr_12.9755.ckpt`, `fp16=True`, `overlap=4` (or `8` if `ultraOverlap`), `segment_size=128`, `batch_size=1`. `3500..7499 MB` (T400 4GB) -> `recommendedTier="fast_gpu"` (`htdemucs`, `shifts=0`, `overlap=0.25`), allows `studio` with `segment_size=64`. `<3500 MB` -> CPU fallback.
3. `url_validator.py`: Clipora-style `validate_youtube_url(raw)` -> HTTPS only, allowlisted YouTube hosts, extract 11-char `video_id`, SSRF `ipaddress` guard, Thai error messages.
4. `queue_logic.py`: Pure immutable functions (`enqueue_item`, `remove_item`, `reorder_item`, `select_next_to_prepare` enforcing **Lookahead = 1**!).
5. `cache.py`: SHA-256 stem cache (`instrumental.opus` 128k, `vocals.opus` 96k via `ffmpeg` subprocess list + `CREATE_NO_WINDOW`), atomic temp->final write, 30-min `raw_tmp/` TTL dedupe, LRU size cap (`MAX_CACHE_GB`).
6. `library.py`: Atomic `library.json` store (`favorite`, `playCount`, `lastPlayedIso`, `lyricsOffsetSec`, `cachedTiers`).
7. `yt_fetcher.py` & `ytdlp_updater.py`: `yt-dlp --js-runtimes node` (`ytsearch5:` search + `bestaudio` download), Clipora Thai error classification (`BOT_BLOCKED`, `EXTRACTOR_OUTDATED`, `NETWORK`), HTTPS + SHA2-256SUMS version check.
8. `gpu_worker.py` & `worker_manager.py`: Isolated JSON-lines subprocess for `python-audio-separator` and on-demand `faster-whisper` (`large-v3-turbo`, `int8_float16`, `vad_filter=True`, `word_timestamps=True`) with 1-job `asyncio.Lock` and **5-min idle auto-exit (`GPU_IDLE_SEC=300`)** so idle VRAM = 0 MB!
9. `lyrics.py`: Layer 1 (`LRCLIB` + YT captions, 0s) -> Layer 2 (on-demand Whisper via `worker_manager` on isolated `vocals.opus`).
10. `room_state.py` & `main.py`: FastAPI REST + `/ws/room` (monotonic `stateVersion`, `serverTimestampMs`, heartbeat `ping`/`pong`), PIN middleware (`hmac.compare_digest`), CORS, and **LAN static fallback** mounting `apps/web/dist` at `/` when present.

## Verification Gate (Must Pass)
- `python -m compileall -q src tests`
- `pytest -v` (must include `test_contract_parity.py`, `test_url_validator.py`, `test_queue_logic.py`, `test_vram_profile.py`, `test_cache_and_library.py`, `test_worker_manager.py`, `test_api.py`).
