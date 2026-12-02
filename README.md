# Karaokedify

Local-first, zero-server-cost AI YouTube Karaoke.

Combines a Brave/Chrome MV3 extension, a static KTV web app (`/studio`, `/tv`, `/remote`) hosted free on Cloudflare Pages, and a local Python GPU engine for vocal separation and synced lyrics.

---

## Architecture

| Folder | Role | Stack |
| :--- | :--- | :--- |
| `contracts/` | Shared camelCase wire schema & JSON parity fixtures | TypeScript, Pydantic v2 |
| `services/engine/` | Local GPU vocal separation, `yt-dlp` search/audio, LRCLIB & on-demand Whisper | Python 3.11, FastAPI |
| `apps/web/` | Studio mixer, fullscreen `/tv`, mobile QR `/remote`, browser WebGPU mode | React, Vite, TypeScript |
| `apps/extension/` | Live `<15ms` tab-audio DSP & one-click YouTube queue handoff | Chromium MV3 |
| `scripts/` | Setup, environment doctor, LAN start, Cloudflare Tunnel & deploy helpers | PowerShell, Python |

### Quality Tiers

- `instant` — Client-side band-limited Web Audio DSP (`0s`, `$0`).
- `webgpu` — Client-side `HTDemucs` via `onnxruntime-web` + IndexedDB cache (`$0`).
- `fast_gpu` — Local GPU `HTDemucs` (`shifts=0`), default for 4 GB VRAM GPUs.
- `studio` — Local GPU FP16 `Mel-Band RoFormer Karaoke` (keeps backing vocals) or `BS-RoFormer` (clean instrumental), default for 8 GB+ VRAM GPUs.

---

## Quick Start (Windows)

```powershell
# 1. Install Python .venv (yt-dlp, audio-separator, optional Whisper) and npm packages
.\scripts\setup.ps1 -WithWhisper

# 2. Check GPU/VRAM, ffmpeg, node, yt-dlp, and contract parity
.\services\engine\.venv\Scripts\python.exe .\scripts\doctor.py

# 3. Start local engine (also serves apps/web/dist on LAN to avoid mobile mixed-content)
.\scripts\start.ps1

# 4. Optional: expose over HTTPS via Cloudflare Free Tunnel (auto-updates /tv QR code)
.\scripts\start_tunnel.ps1
```

### Browser Extension (Brave / Chrome)

1. Open `brave://extensions` (or `chrome://extensions`).
2. Enable **Developer mode** and click **Load unpacked**.
3. Select `apps/extension/dist` (or download `karaokedify-extension-vX.Y.Z.zip` from Releases).

---

## Cloudflare Pages Auto-Deploy ($0)

Connect this GitHub repository in **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**:

| Setting | Value |
| :--- | :--- |
| Root directory | `apps/web` |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Environment variable | `NODE_VERSION = 20` |

`apps/web/public/_headers` (`COOP: same-origin`, `COEP: credentialless`) and `apps/web/public/_redirects` (`/* /index.html 200`) are preconfigured for WebGPU and SPA routing.

---

## Versioning & Releases

Pushes to `main` automatically run CI, bump the version from [Conventional Commits](https://www.conventionalcommits.org/) (`fix:` patch, `feat:` minor, `!:` major), tag `vX.Y.Z`, and publish a GitHub Release with the built extension archive. Release commits include `[skip ci]` so Cloudflare Pages does not run a duplicate deploy.

## License

[MIT](LICENSE)
