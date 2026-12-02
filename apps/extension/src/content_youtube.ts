// Content script for YouTube + YouTube Music watch pages. Injects a compact
// Thai control bar inside a shadow root so YouTube CSS can never restyle it.

import type { EnqueueResponse, LiveStateResponse, LiveToggleResponse } from './messages';

const HOST_ID = 'karaokedify-youtube-bar';
const LIVE_LABEL_ON = '⏹️ หยุด Live DSP';
const LIVE_LABEL_OFF = '🎤 ร้องเลย (Live DSP)';
const QUEUE_LABEL = '📺 ส่งเข้าคิว Karaokedify';

const STYLE = `
  :host { all: initial; }
  .bar {
    position: fixed; left: 16px; bottom: 16px; z-index: 2147483647;
    display: flex; gap: 8px; align-items: center;
    padding: 8px; border-radius: 999px;
    background: rgba(17, 24, 39, 0.92);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    font-family: 'Sarabun', 'Noto Sans Thai', 'Leelawadee UI', system-ui, sans-serif;
    line-height: 1.75;
  }
  button {
    all: unset; cursor: pointer; box-sizing: border-box;
    padding: 6px 14px; border-radius: 999px;
    font-size: 13px; font-weight: 600; line-height: 1.75;
    color: #f9fafb; background: rgba(255, 255, 255, 0.12);
    border: 1px solid rgba(255, 255, 255, 0.16);
    transition: background 120ms ease, transform 120ms ease;
    white-space: nowrap;
  }
  button:hover { background: rgba(255, 255, 255, 0.22); }
  button:active { transform: scale(0.97); }
  button:focus-visible { outline: 2px solid #34d399; outline-offset: 2px; }
  button.primary { background: #16a34a; border-color: #16a34a; }
  button.primary:hover { background: #15803d; }
  button[disabled] { opacity: 0.6; cursor: progress; }
  .toast {
    position: fixed; left: 16px; bottom: 68px; z-index: 2147483647;
    max-width: 320px; padding: 10px 14px; border-radius: 12px;
    background: rgba(17, 24, 39, 0.96); color: #f9fafb;
    font-family: 'Sarabun', 'Noto Sans Thai', 'Leelawadee UI', system-ui, sans-serif;
    font-size: 13px; line-height: 1.75;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  }
`;

function isWatchPage(): boolean {
  return location.pathname === '/watch' || location.pathname.startsWith('/watch/');
}

function parseVideoId(): string | null {
  try {
    const parsed = new URL(location.href);
    const candidate =
      parsed.pathname === '/watch'
        ? parsed.searchParams.get('v')
        : parsed.pathname.split('/').filter(Boolean)[1];
    return candidate && /^[A-Za-z0-9_-]{11}$/.test(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

function send<T>(message: unknown): Promise<T | undefined> {
  return chrome.runtime.sendMessage(message) as Promise<T | undefined>;
}

function showToast(root: ShadowRoot, text: string): void {
  root.querySelector('.toast')?.remove();
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');
  toast.textContent = text;
  root.appendChild(toast);
  window.setTimeout(() => toast.remove(), 4000);
}

function createBar(): void {
  if (window.top !== window.self || !isWatchPage() || !parseVideoId()) return;
  if (document.getElementById(HOST_ID)) return;

  const host = document.createElement('div');
  host.id = HOST_ID;
  const root = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = STYLE;

  const bar = document.createElement('div');
  bar.className = 'bar';

  const liveButton = document.createElement('button');
  liveButton.className = 'primary';
  liveButton.type = 'button';
  liveButton.textContent = LIVE_LABEL_OFF;

  const queueButton = document.createElement('button');
  queueButton.type = 'button';
  queueButton.textContent = QUEUE_LABEL;

  bar.append(liveButton, queueButton);
  root.append(style, bar);
  document.documentElement.appendChild(host);

  const syncLiveLabel = (active: boolean) => {
    liveButton.textContent = active ? LIVE_LABEL_ON : LIVE_LABEL_OFF;
  };

  const withBusy = async (button: HTMLButtonElement, action: () => Promise<void>) => {
    button.disabled = true;
    try {
      await action();
    } catch {
      showToast(root, 'การเชื่อมต่อกับส่วนขยายขาดหาย — กรุณารีเฟรชหน้านี้');
    } finally {
      button.disabled = false;
    }
  };

  liveButton.addEventListener('click', () => {
    void withBusy(liveButton, async () => {
      const response = await send<LiveToggleResponse>({ type: 'karaokedify:live-toggle' });
      if (!response) {
        showToast(root, 'ไม่ได้รับการตอบกลับจากส่วนขยาย');
        return;
      }
      if (!response.ok) {
        showToast(root, response.error ?? 'เริ่ม Live DSP ไม่สำเร็จ');
        return;
      }
      syncLiveLabel(Boolean(response.active));
      showToast(
        root,
        response.active
          ? 'เปิด Live DSP แล้ว — ตัดเสียงร้องกลางออกจากแท็บนี้'
          : 'ปิด Live DSP แล้ว — กลับมาเล่นเสียงปกติ',
      );
    });
  });

  queueButton.addEventListener('click', () => {
    void withBusy(queueButton, async () => {
      const videoId = parseVideoId();
      if (!videoId) {
        showToast(root, 'ไม่พบรหัสวิดีโอในหน้านี้');
        return;
      }
      const response = await send<EnqueueResponse>({
        type: 'karaokedify:enqueue',
        url: `https://www.youtube.com/watch?v=${videoId}`,
      });
      if (!response?.ok) {
        showToast(root, response?.error ?? 'ส่งเข้าคิวไม่สำเร็จ');
        return;
      }
      showToast(
        root,
        response.transport === 'web'
          ? 'เปิดเว็บ Karaokedify ให้แล้ว — เลือกโหมดแล้วเริ่มร้องได้เลย'
          : 'ส่งเข้าคิว Karaokedify แล้ว 🎶',
      );
    });
  });

  void send<LiveStateResponse>({ type: 'karaokedify:live-state' })
    .then((state) => syncLiveLabel(Boolean(state?.active)))
    .catch(() => undefined);
}

function syncBar(): void {
  const existing = document.getElementById(HOST_ID);
  if (!isWatchPage() || !parseVideoId()) {
    existing?.remove();
    return;
  }
  if (!existing) createBar();
}

syncBar();
document.addEventListener('yt-navigate-finish', syncBar);
window.setInterval(syncBar, 1200);
