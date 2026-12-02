# Agent 2 Brief — `apps/web/` (React + Vite + TS — Cloudflare Pages $0 & LAN)

## Files Owned
- Everything inside `apps/web/` ONLY.
- **DO NOT TOUCH:** `AGENTS.md`, `contracts/*`, `scripts/*`, `services/engine/*`, `apps/extension/*`.

## Read First
- `d:\Karaokedify\AGENTS.md`
- `d:\Karaokedify\contracts\types.ts`
- `d:\Karaokedify\contracts\fixtures\*.json`

## Required Architecture & Features
1. **Cloudflare Pages Ready:** `public/_headers` MUST set `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless` (allows WebGPU + SharedArrayBuffer AND YouTube IFrame simultaneously!). Every file in `dist/` MUST be `<= 25 MiB`.
2. **Strict Code-Splitting for Mobile `/remote`:** Lazy-load `/studio`, `/tv`, `/remote` via `React.lazy`. **`/remote` MUST NOT import `audio/*` or `onnxruntime-web`** (mobile RAM `< 25 MB`).
3. **AB DM-Style `src/lib/engineClient.ts`:** 4-step Composite discovery (`same-origin LAN /api/ping` 500ms -> `http://localhost:8765/api/ping` 500ms -> saved/query `Tunnel URL` 1500ms -> graceful **Zero-Server WebGPU/Instant** mode). Sends `X-Karaokedify-Pin` header.
4. **`src/lib/wsClient.ts`, `lrcParser.ts`, `ytSync.ts`:** WebSocket heartbeat (20s) + exponential backoff + ignore `stateVersion <= lastVersion`; pure LRC + Thai word-timestamp parser with `offsetSec`; pure YouTube IFrame <-> AudioContext drift-correction (`>0.15s` resync).
5. **Audio Engine (`src/audio/`):**
   - `stemPlayer.ts`: Dual-stem Web Audio mixer (Vocal 0–100%) + **explicit `AudioBuffer` disposal on track switch**.
   - `pitchWorklet.ts`: Tempo-preserving pitch shift (`±6 semitones`) applied identically to both stems so MV sync never drifts.
   - `dspWorklet.ts`: Tier 1 Instant band-limited center-channel cancel (keeps bass `<150Hz`, 0s).
   - `webgpuWorker.ts`: Tier 2 Zero-Server WebGPU (`onnxruntime-web` `['webgpu', 'wasm']` + 21-block HTDemucs IndexedDB cache + **`session.release()` immediately after separation**).
   - `micMixer.ts`: Optional Live Mic (off by default, raw constraints, feedback-capped `DelayNode <= 0.45` + reverb + Thai headphone/latency warning).
6. **Thai-First KTV UI (`Sarabun` font, `line-height: 1.75`, dark vibrant KTV theme):**
   - `/studio`: In-app YouTube search + URL/file drop, 4-tier `QualityPicker` (`instant`/`webgpu`/`fast_gpu`/`studio` + `keep_backing`/`clean_instrumental` + `ultraOverlap`), Vocal/Pitch/Lyrics Offset (`±0.5s`) controls, `LibraryDrawer`, `MicPanel`, `QrConnect`.
   - `/tv`: Fullscreen MV (muted YouTube IFrame + Cover/Visualizer fallback with **auto-pause when MV visible or `document.hidden`**), big Thai synced lyrics, "Up Next" banner, 3-2-1 countdown, Wake Lock API, corner QR.
   - `/remote`: Mobile-first QR remote (`?engine=...&pin=...`), YouTube search, singer name, queue reorder up/down, vocal/pitch/offset controls.

## Verification Gate (Must Pass)
- `npm test` (including `contractParity.test.ts`, `lrcParser.test.ts`, `ytSync.test.ts`, `engineClient.test.ts`)
- `npm run build` (must succeed cleanly and verify no output asset exceeds 25 MiB).
