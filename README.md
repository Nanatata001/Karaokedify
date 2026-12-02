# Karaokedify

Local-first, zero-server-cost ($0) AI YouTube Karaoke — combining a **Brave/Chrome MV3 Extension**, a **Cloudflare Pages Web App** (`/studio`, `/tv`, `/remote`), and a **Python Local GPU Engine** (`Mel-Band RoFormer Karaoke` / `BS-RoFormer` / `HTDemucs` + `LRCLIB` / `faster-whisper`).

## 1. Deploy Web App ฟรี ($0) ขึ้น Cloudflare Pages (เลือกได้ 2 วิธี)

### วิธี A — 1-Click ผ่าน Wrangler CLI (เร็วสุด ~30 วิ)
```powershell
cd d:\Karaokedify
# ล็อกอิน Cloudflare ครั้งแรก (เปิดหน้าเว็บกด Allow)
npx.cmd --yes wrangler login

# Build + ตรวจไฟล์ <= 25 MiB + Deploy ขึ้น Cloudflare Pages ทันที!
.\scripts\deploy_cloudflare.ps1
```

### วิธี B — เชื่อมผ่าน Cloudflare Dashboard (Git Auto-Deploy)
1. Push โฟลเดอร์ `d:\Karaokedify` ขึ้น GitHub repo ของคุณ
2. เข้า **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**
3. ตั้งค่า Build ดังนี้:
   - **Root directory:** `apps/web`
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
4. กด **Save and Deploy** (`public/_headers` และ `public/_redirects` ตั้งค่า `COOP/COEP credentialless` + SPA routing ไว้ให้ครบแล้ว!)

---

## 2. รัน Local GPU Engine ที่เครื่องบ้าน (T400 4GB / RTX 3050 8GB)

```powershell
# 1. ลง AI/GPU packages เต็มชุด (yt-dlp, python-audio-separator + optional Whisper)
.\scripts\setup.ps1 -WithWhisper -SkipNpm

# 2. ตรวจสภาพแวดล้อม (GPU/VRAM, ffmpeg, node, yt-dlp, contracts)
.\services\engine\.venv\Scripts\python.exe .\scripts\doctor.py

# 3. เปิด Engine (auto-serve apps/web/dist บน LAN แก้ Mixed Content มือถือ)
.\scripts\start.ps1

# 4. (ทางเลือก) เปิด Cloudflare Free Tunnel เพื่อให้เว็บ Cloudflare Pages / มือถือนอกบ้านเรียก GPU บ้านได้
.\scripts\start_tunnel.ps1
```

## 3. โหลด Brave / Chrome Extension
1. เปิด `brave://extensions` (หรือ `chrome://extensions`)
2. เปิด **Developer mode** → กด **Load unpacked** → เลือก `d:\Karaokedify\apps\extension\dist`

## Architecture (4 Independent Folders)
- `contracts/` — Single Source of Truth (`types.ts`, `models.py`, `fixtures/*.json`)
- `services/engine/` — Python 3.11 FastAPI + Isolated Idle-Exit GPU Worker + `yt-dlp`
- `apps/web/` — React + Vite + TS (Cloudflare Pages `$0`, WebGPU + KTV `/tv` + QR `/remote`)
- `apps/extension/` — Brave/Chrome MV3 Extension (`tabCapture` Live DSP + 1-click Queue Bridge)
