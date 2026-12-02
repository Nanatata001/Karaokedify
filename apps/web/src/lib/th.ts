// Thai user-facing copy. Code, comments and identifiers stay English;
// everything the singer reads is Thai (AGENTS.md §2).
import type { EngineQualityTier, ErrorCode, JobStatus, QualityTier, StudioVocalMode } from './contracts';

export const APP_NAME = 'Karaokedify';

export const TIER_LABEL_TH: Record<QualityTier, string> = {
  instant: 'ทันที (ตัดเสียงกลาง)',
  webgpu: 'WebGPU ในเครื่อง',
  fast_gpu: 'เร็ว (GPU)',
  studio: 'สตูดิโอ (คุณภาพสูงสุด)',
};

export const TIER_HINT_TH: Record<QualityTier, string> = {
  instant: 'เริ่มได้เลยใน 0 วินาที ไม่ต้องใช้ GPU',
  webgpu: 'แยกเสียงด้วย WebGPU บนเบราว์เซอร์ ไม่อัปโหลดไฟล์',
  fast_gpu: 'ใช้ GPU ของเครื่องเอนจิน ประมาณ 1–3 นาทีต่อเพลง',
  studio: 'HTDemucs คุณภาพสูงสุด ใช้เวลานานขึ้นแต่แยกเสียงสะอาดที่สุด',
};

export const ENGINE_TIER_LABEL_TH: Record<EngineQualityTier, string> = {
  fast_gpu: 'เร็ว (GPU)',
  studio: 'สตูดิโอ',
};

export const VOCAL_MODE_LABEL_TH: Record<StudioVocalMode, string> = {
  keep_backing: 'เก็บเสียงร้องประสาน',
  clean_instrumental: 'ตัดเสียงร้องออกหมด',
};

export const STATUS_LABEL_TH: Record<JobStatus, string> = {
  queued: 'อยู่ในคิว',
  downloading: 'กำลังดาวน์โหลด',
  separating: 'กำลังแยกเสียง',
  lyrics: 'กำลังทำเนื้อเพลง',
  ready: 'พร้อมร้องแล้ว',
  failed: 'ผิดพลาด',
};

export const ERROR_LABEL_TH: Record<ErrorCode, string> = {
  INVALID_URL: 'ลิงก์ YouTube ไม่ถูกต้อง กรุณาใช้ลิงก์สาธารณะแบบ HTTPS',
  BOT_BLOCKED: 'YouTube บล็อกการดาวน์โหลดชั่วคราว กรุณาลองใหม่ภายหลัง',
  NETWORK: 'การเชื่อมต่อเครือข่ายขัดข้อง กรุณาตรวจสอบอินเทอร์เน็ต',
  EXTRACTOR_OUTDATED: 'ตัวดาวน์โหลดล้าสมัย กรุณาอัปเดตเอนจิน',
  OOM: 'หน่วยความจำ GPU ไม่พอ ลองใช้ระดับคุณภาพที่ต่ำลง',
  INTERNAL: 'เกิดข้อผิดพลาดภายในเอนจิน กรุณาลองใหม่',
};

export const MODE_LABEL_TH = {
  lan: 'LAN (วงเดียวกัน)',
  localhost: 'เครื่องนี้ (localhost)',
  tunnel: 'อุโมงค์ระยะไกล',
  offline: 'ออฟไลน์ — ใช้ WebGPU ในเครื่อง',
} as const;

export const NOTICE_TH = {
  connecting: 'กำลังค้นหาเอนจิน…',
  offline: 'ไม่พบเอนจิน — ใช้งานโหมดออฟไลน์ (WebGPU/ตัดเสียงกลางในเครื่อง)',
  noPin: 'ยังไม่ได้ตั้งรหัส PIN ของเอนจิน',
  emptyQueue: 'ยังไม่มีเพลงในคิว กดค้นหาเพลงเพื่อเริ่มร้อง',
  searching: 'กำลังค้นหา…',
  noResults: 'ไม่พบผลการค้นหา ลองพิมพ์ชื่อเพลงหรือศิลปินใหม่',
  micWarn:
    'เปิดไมโครโฟนสดแล้ว — กรุณาใส่หูฟังเพื่อป้องกันเสียงหวีด (feedback) ระบบจำกัดดีเลย์ไม่เกิน 0.45 วินาที',
  needEngine: 'ต้องเชื่อมต่อเอนจินก่อนจึงจะทำรายการนี้ได้',
  addFailed: 'เพิ่มเพลงไม่สำเร็จ กรุณาลองใหม่',
  nowPlaying: 'กำลังเล่น',
  upNext: 'เพลงถัดไป',
  countdown: 'เตรียมร้อง',
  wakeLockDenied: 'เบราว์เซอร์ไม่อนุญาตให้ปิดหน้าจออัตโนมัติ',
  mvVisible: 'กำลังแสดงมิวสิกวิดีโอ — หยุดภาพเคลื่อนไหวชั่วคราว',
} as const;
