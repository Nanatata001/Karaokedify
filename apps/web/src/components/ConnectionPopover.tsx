import { useEffect, useState, type FormEvent } from 'react';
import type { EngineCapabilities } from '../lib/contracts';
import {
  resolvePin,
  resolveTunnelUrl,
  type EngineEndpoint,
  type EngineMode,
} from '../lib/engineClient';
import { saveConnectionSettings } from '../lib/roomStore';
import { MODE_LABEL_TH } from '../lib/th';
import type { WsStatus } from '../lib/wsClient';
import { IconCheck, IconClose, IconRefresh } from './Icons';

export interface ConnectionPopoverProps {
  endpoint: EngineEndpoint | null;
  socketStatus: WsStatus;
  capabilities?: EngineCapabilities | null;
}

const SOCKET_LABEL: Record<WsStatus, string> = {
  idle: 'พร้อมเชื่อมต่อ',
  connecting: 'กำลังเชื่อม…',
  open: 'ซิงก์สด',
  closed: 'ขาดการเชื่อมต่อ',
};

// Short pill labels so the status never wraps into a tall block on narrow screens.
const MODE_SHORT_TH: Record<EngineMode, string> = {
  lan: 'LAN',
  localhost: 'เครื่องนี้',
  tunnel: 'อุโมงค์',
  offline: 'ออฟไลน์',
};

export function ConnectionPopover({ endpoint, socketStatus, capabilities }: ConnectionPopoverProps) {
  const mode: EngineMode = endpoint?.mode ?? 'offline';
  const live = mode !== 'offline';
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState(() => resolveTunnelUrl() ?? '');
  const [pin, setPin] = useState(() => resolvePin());
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setConnecting(true);
    try {
      await saveConnectionSettings(url, pin);
      setOpen(false);
    } finally {
      setConnecting(false);
    }
  };

  return (
    <div className="popover-anchor">
      <button
        type="button"
        className={`status-pill${live ? ' status-pill--live' : ' status-pill--offline'}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`สถานะการเชื่อมต่อ: ${MODE_LABEL_TH[mode]}`}
        title={`${MODE_LABEL_TH[mode]} — แตะเพื่อตั้งค่าลิงก์เอนจินและรหัส PIN`}
      >
        <span className="status-pill__led" aria-hidden="true" />
        <span className="status-pill__label">{MODE_SHORT_TH[mode]}</span>
        {live && capabilities?.gpuName && (
          <span className="status-pill__meta">{capabilities.gpuName.replace(/^NVIDIA\s+(GeForce\s+)?/i, '')}</span>
        )}
        {!live && <span className="status-pill__meta">WebGPU</span>}
      </button>

      {open && (
        <>
          <button
            type="button"
            className="popover-scrim"
            aria-label="ปิดหน้าต่างการเชื่อมต่อ"
            onClick={() => setOpen(false)}
          />
          <div className="popover popover--right" role="dialog" aria-label="เชื่อมต่อเอนจินในเครื่อง">
            <div className="popover__head">
              <div>
                <h3 className="popover__title">การเชื่อมต่อเอนจิน</h3>
                <p className="popover__sub">
                  {live
                    ? `${endpoint?.baseUrl} (${SOCKET_LABEL[socketStatus]})`
                    : 'กำลังใช้โหมดไร้เซิร์ฟเวอร์ — วางไฟล์เพลงเล่นได้ทันที หรือเชื่อมคอมที่บ้าน'}
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="ปิด"
                onClick={() => setOpen(false)}
              >
                <IconClose size={16} />
              </button>
            </div>

            {capabilities && live && (
              <dl className="spec-list">
                <div>
                  <dt>การ์ดจอ</dt>
                  <dd>{capabilities.gpuName ?? 'CPU'} ({capabilities.vramMb} MB)</dd>
                </div>
                <div>
                  <dt>สถานะ GPU</dt>
                  <dd>{capabilities.gpuWorkerAwake ? 'กำลังทำงาน' : 'พักเครื่อง (0 MB VRAM)'}</dd>
                </div>
                {capabilities.ytdlpVersion && (
                  <div>
                    <dt>yt-dlp</dt>
                    <dd className="tabular">{capabilities.ytdlpVersion}</dd>
                  </div>
                )}
              </dl>
            )}

            <form className="popover__form" onSubmit={(e) => void submit(e)}>
              <label className="field">
                <span className="field__label">ลิงก์เอนจิน / Cloudflare Tunnel (เว้นว่างได้ถ้าใช้เครื่องเดียวกัน)</span>
                <input
                  className="input"
                  type="url"
                  inputMode="url"
                  placeholder="https://xxxx.trycloudflare.com"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                />
              </label>

              <label className="field">
                <span className="field__label">รหัสห้อง (PIN 6 หลัก)</span>
                <input
                  className="input input--mono"
                  type="text"
                  inputMode="numeric"
                  maxLength={12}
                  placeholder="เช่น 123456"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                />
              </label>

              <div className="popover__actions">
                <button type="submit" className="btn btn--accent" disabled={connecting}>
                  {connecting ? <IconRefresh size={16} className="spin" /> : <IconCheck size={16} />}
                  {connecting ? 'กำลังเชื่อมต่อ…' : 'บันทึกและเชื่อมต่อ'}
                </button>
              </div>
            </form>
          </div>
        </>
      )}
    </div>
  );
}
