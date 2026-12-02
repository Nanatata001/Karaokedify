# Karaokedify

คาราโอเกะ YouTube แยกเสียงร้องด้วย AI แบบ Local-first ค่าเซิร์ฟเวอร์ \$0

รวมส่วนขยาย Brave/Chrome MV3, เว็บแอป KTV (`/studio`, `/tv`, `/remote`) ที่รองรับ PWA บน Cloudflare Pages ฟรี และเอนจิน Python GPU ในเครื่องสำหรับแยกเสียงร้องและซิงก์เนื้อเพลงภาษาไทย

---

## โครงสร้างโปรเจกต์

| โฟลเดอร์ | หน้าที่ | เทคโนโลยี |
| :--- | :--- | :--- |
| `contracts/` | สัญญาข้อมูล JSON (camelCase) และ fixture เทสต์ข้ามภาษา | TypeScript, Pydantic v2 |
| `services/engine/` | เอนจิน GPU ในเครื่อง, ค้นหา/ดึงเสียง `yt-dlp`, เนื้อเพลง `LRCLIB` และ Whisper | Python 3.11, FastAPI |
| `apps/web/` | หน้าควบคุม `/studio`, จอทีวี `/tv`, รีโมท QR `/remote`, โหมด WebGPU และ PWA | React, Vite, TypeScript |
| `apps/extension/` | ตัดเสียงร้องสด `<15ms` บนแท็บ YouTube และส่งเพลงเข้าคิวในคลิกเดียว | Chromium MV3 |
| `scripts/` | สคริปต์ติดตั้ง, ตรวจระบบ, เปิดใช้งานบน LAN และ Cloudflare Tunnel | PowerShell, Python |

### ระดับคุณภาพที่เลือกได้ในเว็บแอป

- `instant` — ตัดเสียงร้องทันทีด้วย Web Audio DSP (`0 วิ`, `\$0`)
- `webgpu` — แยกเสียงด้วย `HTDemucs` บน WebGPU ในเบราว์เซอร์ แคชลง IndexedDB (`\$0`)
- `fast_gpu` — แยกเสียงด้วย `HTDemucs` (`shifts=0`) บน GPU ในเครื่อง (ค่าเริ่มต้นสำหรับ VRAM 4 GB)
- `studio` — แยกเสียงระดับสตูดิโอด้วย FP16 `Mel-Band RoFormer Karaoke` (เก็บเสียงประสาน) หรือ `BS-RoFormer` (ตัดเกลี้ยง) สำหรับ VRAM 8 GB ขึ้นไป

---

## เริ่มใช้งาน (Windows)

```powershell
# 1. ติดตั้ง Python .venv (yt-dlp, audio-separator, Whisper) และ npm packages
.\scripts\setup.ps1 -WithWhisper

# 2. ตรวจสอบการ์ดจอ/VRAM, ffmpeg, node, yt-dlp และ contract parity
.\services\engine\.venv\Scripts\python.exe .\scripts\doctor.py

# 3. เปิดเอนจินในเครื่อง (เสิร์ฟหน้าเว็บ apps/web/dist บน LAN อัตโนมัติ)
.\scripts\start.ps1

# 4. (ทางเลือก) เปิดลิงก์ HTTPS ผ่าน Cloudflare Free Tunnel พร้อมอัปเดต QR บนจอ /tv
.\scripts\start_tunnel.ps1
```

### ติดตั้งส่วนขยายบน Brave / Chrome

1. เปิด `brave://extensions` (หรือ `chrome://extensions`)
2. เปิด **Developer mode** แล้วกด **Load unpacked**
3. เลือกโฟลเดอร์ `apps/extension/dist` (หรือดาวน์โหลด `karaokedify-extension-vX.Y.Z.zip` จากหน้า Releases)

---

## Deploy เว็บอัตโนมัติบน Cloudflare Pages (\$0)

เชื่อม repo นี้ใน **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**:

| การตั้งค่า | ค่าที่ใส่ |
| :--- | :--- |
| Root directory | `apps/web` |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Environment variable | `NODE_VERSION = 20` |

ตั้งค่า `COOP/COEP credentialless` (สำหรับ WebGPU + YouTube IFrame), SPA `_redirects` และ PWA ไว้ครบแล้ว

---

## การออกเวอร์ชันอัตโนมัติ

ทุกครั้งที่ push ขึ้น `main` ระบบ GitHub Actions จะรัน CI, อัปเกรดเลขเวอร์ชันตาม [Conventional Commits](https://www.conventionalcommits.org/) (`fix:` patch, `feat:` minor, `!:` major), สร้าง tag `vX.Y.Z` และออก GitHub Release พร้อมไฟล์ ZIP ของส่วนขยาย (commit ของบอทมี `[skip ci]` เพื่อไม่ให้ Cloudflare Pages บิลด์ซ้ำ)

## สัญญาอนุญาต

[MIT](LICENSE)
