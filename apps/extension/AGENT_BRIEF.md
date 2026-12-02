# Agent 3 Brief — `apps/extension/` (Brave / Chrome MV3 Companion Extension)

## Files Owned
- Everything inside `apps/extension/` ONLY.
- **DO NOT TOUCH:** `AGENTS.md`, `contracts/*`, `scripts/*`, `services/engine/*`, `apps/web/*`.

## Read First
- `d:\Karaokedify\AGENTS.md`
- `d:\Karaokedify\contracts\types.ts`

## Required Architecture & Features
1. **Minimal MV3 `manifest.json`:** Permissions strictly `activeTab`, `tabCapture`, `offscreen`, `storage`, `contextMenus`; `host_permissions` limited to `http://localhost/*`, `http://127.0.0.1/*`, `*://*.youtube.com/*`, `*://music.youtube.com/*`. Compatible with **Brave Browser** and Chrome/Edge.
2. **AB DM-Style `src/bridge.ts`:**
   - `HttpApi` with 500ms `AbortController` timeout + `X-Karaokedify-Pin` header (`ping()`, `enqueue(url, tier, studioVocalMode, singerName)`).
   - `CompositeBridge` fallback chain: `http://localhost:8765` -> configured `Tunnel URL` -> open Cloudflare Pages web app (`?url=...`).
3. **Mode 1 — Live On-Page DSP (`<15ms`, `src/background.ts` + `src/offscreen.ts`):**
   - Service worker calls `chrome.tabCapture.getMediaStreamId({ targetTabId })` (NEVER pass `consumerTabId` alongside `targetTabId`!) and forwards `streamId` to `offscreen.html`.
   - `offscreen.ts` opens `getUserMedia({ audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } } })`, processes via band-limited center-cancel Web Audio graph, and **ALWAYS routes output to `audioContext.destination`** (avoids `googlevideo.com` CORS zeroes and silent tab!).
4. **Mode 2 — YouTube / YT Music Integration (`src/content_youtube.ts` + `src/popup.tsx`):**
   - Inject compact Thai button bar on YouTube/YT Music watch pages: **"🎤 ร้องเลย (Live DSP)"** and **"📺 ส่งเข้าคิว Karaokedify"**.
   - Context menu on any YouTube link: **"ส่งเข้าคิว Karaokedify"**.
   - Clean Thai popup UI to configure Engine URL, PIN, default tier (`fast_gpu`/`studio`), and toggle Live DSP on active tab.

## Verification Gate (Must Pass)
- `npm test` (including `bridge.test.ts` testing 500ms timeout, PIN header, and fallback chain)
- `npm run build` (must emit loadable MV3 bundle in `dist/` with valid `manifest.json`).
