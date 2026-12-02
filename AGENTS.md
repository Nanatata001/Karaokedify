# Karaokedify — Multi-Agent Guidelines (Ponytail + Clipora Discipline)

Karaokedify is a **local-first, zero-server-cost ($0) AI YouTube Karaoke** platform combining a Brave/Chrome MV3 Extension, a Cloudflare Pages SPA (`/studio`, `/tv`, `/remote`), and a Python Local GPU Engine.

## 1. Strict Folder Ownership (Multi-Agent Isolation)

| Agent | Files Owned | Do Not Touch | Required Verification Gate |
| :--- | :--- | :--- | :--- |
| **Agent 0 (Lead)** | `AGENTS.md`, `README.md`, `.env.example`, `.gitignore`, `contracts/*`, `scripts/*` | `services/engine/src/*`, `apps/web/src/*`, `apps/extension/src/*` | `python scripts/doctor.py --check-contracts` |
| **Agent 1 (Engine)** | `services/engine/*` | `contracts/*`, `apps/web/*`, `apps/extension/*` | `pytest -v` (incl. `test_contract_parity.py`) |
| **Agent 2 (Web)** | `apps/web/*` | `contracts/*`, `services/engine/*`, `apps/extension/*` | `npm test && npm run build` (every asset `<= 25 MiB`) |
| **Agent 3 (Extension)** | `apps/extension/*` | `contracts/*`, `services/engine/*`, `apps/web/*` | `npm test && npm run build` |

If an API/WebSocket field must change, update `contracts/` and `contracts/fixtures/*.json` first so both Python and TypeScript stay in lockstep.

## 2. Ponytail (Zero-Bloat) & Non-Negotiable Conventions

- **Smallest complete solution:** No Rust/Tauri, Docker, pnpm/Turborepo, SQLite/Postgres, Redux, user accounts/OAuth, Dual-Audio (`setSinkId`), Pitch Scoring, MP4/CDG export, or custom ad-blocker code (Brave Shields handles YouTube ads natively).
- **Language:** Code, comments, identifiers, configs = **English**. User-facing UI copy and error messages = **Thai** (use `Sarabun` font, `line-height >= 1.75` for Thai tone marks).
- **JSON wire format:** Always **camelCase** (`alias_generator=to_camel`, `populate_by_name=True` in Pydantic).
- **Subprocess safety (Python):** Always pass argument lists (`subprocess.run([...])`), NEVER `shell=True`. Pass `CREATE_NO_WINDOW` on Windows. Always pass `--js-runtimes node` to `yt-dlp`.
- **Security & Legal:** Public YouTube URLs only. Validate with `url_validator.py` (HTTPS + allowlisted YouTube hosts + `ipaddress` SSRF block). Never scrape browser cookies or bypass DRM. Protect all engine APIs (except `/api/ping`) with `X-Karaokedify-Pin` (`hmac.compare_digest`).
- **Atomic writes:** Never mutate source media. Write outputs to temp paths and `os.replace` atomically on success.

## 3. Resource Optimization Rules (Zero-Quality-Loss)

1. **GPU Idle Subprocess:** Run PyTorch/CUDA/Whisper in isolated `gpu_worker.py` with `GPU_IDLE_SEC=300` auto-exit (idle RAM `~50 MB`, idle VRAM `0 MB`).
2. **RoFormer & Demucs defaults:** `use_autocast=True` (FP16), `mdxc_params.overlap=4` (optional `8` when `ultraOverlap=True`), `batch_size=1`, `htdemucs` `shifts=0`.
3. **Whisper:** `large-v3-turbo`, `compute_type="int8_float16"`, `vad_filter=True`, `word_timestamps=True`, on-demand only on isolated vocal stem.
4. **Audio Cache:** Encode stems to Opus `128k` (`instrumental.opus`) / `96k` (`vocals.opus`) (~6 MB/song). Keep raw YouTube download in `raw_tmp/` for 30 min TTL for mode upgrades without re-downloading.
5. **Queue Lookahead = 1:** Pre-process only the current song + 1 next queued song.
6. **Browser Hygiene:** Dispose old `AudioBuffer` on track change; call `session.release()` after WebGPU separation; `/remote` must NEVER import `audio/*` or `onnxruntime-web`; pause Canvas visualizer when YouTube MV is visible or `document.hidden === true`.
7. **Extension Latency Rule:** Live on-page YouTube mode (`tabCapture` + Offscreen) uses `<15ms` DSP only (always passthrough to `audioContext.destination`); AI Studio/WebGPU uses queue handoff via `bridge.ts`.

## 4. Never Commit

- `.env`, `.venv/`, `node_modules/`, `dist/`, `cache/`, `__pycache__/`, `*.wav`, `*.opus`, `*.mp3`, `*.mp4`, logs, PINs, or tunnel tokens.
