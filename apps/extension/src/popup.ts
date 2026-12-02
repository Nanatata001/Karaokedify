// Popup: configure engine endpoints / PIN / tier and toggle Live DSP on the
// active tab. All copy is Thai; identifiers stay English.

import { DEFAULT_SETTINGS, loadSettings, saveSettings, type ExtensionSettings } from './config';
import { createCompositeBridge, normalizeBaseUrl, toThaiBridgeMessage } from './bridge';
import type { EngineQualityTier } from '../../../contracts/types';
import type { LiveStateResponse, LiveToggleResponse } from './messages';

const bridge = createCompositeBridge({
  loadConfig: loadSettings,
  openWebApp: (url) => {
    void chrome.tabs.create({ url, active: true });
  },
});

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing element #${id}`);
  return node as T;
}

const engineUrlInput = el<HTMLInputElement>('engineUrl');
const tunnelUrlInput = el<HTMLInputElement>('tunnelUrl');
const pinInput = el<HTMLInputElement>('pin');
const tierSelect = el<HTMLSelectElement>('tier');
const webAppUrlInput = el<HTMLInputElement>('webAppUrl');
const saveButton = el<HTMLButtonElement>('save');
const pingButton = el<HTMLButtonElement>('ping');
const liveButton = el<HTMLButtonElement>('live');
const statusLine = el<HTMLParagraphElement>('status');

function showStatus(text: string, state: 'idle' | 'ok' | 'error' = 'idle'): void {
  statusLine.textContent = text;
  statusLine.dataset.state = state;
}

function fillForm(settings: ExtensionSettings): void {
  engineUrlInput.value = settings.engineUrl;
  tunnelUrlInput.value = settings.tunnelUrl;
  pinInput.value = settings.pin;
  tierSelect.value = settings.tier;
  webAppUrlInput.value = settings.webAppUrl === DEFAULT_SETTINGS.webAppUrl ? '' : settings.webAppUrl;
}

/** Validate + persist the form. Returns null (and shows a Thai error) if invalid. */
async function persist(): Promise<ExtensionSettings | null> {
  const engineUrl = normalizeBaseUrl(engineUrlInput.value);
  if (!engineUrl) {
    showStatus('Engine URL ไม่ถูกต้อง — ใช้ http://localhost:8765 หรือ URL แบบ https', 'error');
    return null;
  }

  const tunnelRaw = tunnelUrlInput.value.trim();
  const tunnelUrl = tunnelRaw ? normalizeBaseUrl(tunnelRaw) : '';
  if (tunnelRaw && !tunnelUrl) {
    showStatus('Tunnel URL ไม่ถูกต้อง — ต้องเป็น URL แบบ https', 'error');
    return null;
  }

  const webAppRaw = webAppUrlInput.value.trim();
  const webAppUrl = webAppRaw ? normalizeBaseUrl(webAppRaw) : '';
  if (webAppRaw && !webAppUrl) {
    showStatus('Cloudflare Pages URL ไม่ถูกต้อง — ต้องเป็น URL แบบ https', 'error');
    return null;
  }

  return saveSettings({
    engineUrl,
    tunnelUrl: tunnelUrl ?? '',
    webAppUrl: webAppUrl ?? DEFAULT_SETTINGS.webAppUrl,
    pin: pinInput.value.trim(),
    tier: tierSelect.value as EngineQualityTier,
  });
}

async function testConnection(): Promise<void> {
  pingButton.disabled = true;
  showStatus('กำลังทดสอบการเชื่อมต่อ…');
  try {
    const response = await bridge.ping();
    const where = response.transport === 'local' ? 'Engine ในเครื่อง' : 'Tunnel';
    showStatus(`เชื่อมต่อ${where}ได้ (${response.latencyMs} ms)`, 'ok');
  } catch (error) {
    showStatus(toThaiBridgeMessage(error), 'error');
  } finally {
    pingButton.disabled = false;
  }
}

async function activeTab(): Promise<chrome.tabs.Tab | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ?? null;
}

function setLiveButton(active: boolean): void {
  liveButton.textContent = active ? 'หยุด Live DSP' : 'เปิด Live DSP';
  liveButton.classList.toggle('primary', !active);
}

async function syncLiveState(): Promise<void> {
  const tab = await activeTab();
  const state = (await chrome.runtime.sendMessage({ type: 'karaokedify:live-state' })) as
    | LiveStateResponse
    | undefined;
  setLiveButton(Boolean(state?.active && state.tabId === tab?.id));
}

async function toggleLive(): Promise<void> {
  const tab = await activeTab();
  if (!tab?.id) {
    showStatus('ไม่พบแท็บที่กำลังใช้งาน', 'error');
    return;
  }
  if (!/^https?:\/\/([a-z0-9-]+\.)*youtube\.com\//i.test(tab.url ?? '')) {
    showStatus('กรุณาเปิดหน้า YouTube หรือ YouTube Music ก่อนใช้ Live DSP', 'error');
    return;
  }

  liveButton.disabled = true;
  try {
    const response = (await chrome.runtime.sendMessage({
      type: 'karaokedify:live-toggle',
      tabId: tab.id,
    })) as LiveToggleResponse | undefined;

    if (!response?.ok) {
      showStatus(response?.error ?? 'สลับ Live DSP ไม่สำเร็จ', 'error');
      return;
    }
    setLiveButton(Boolean(response.active));
    showStatus(
      response.active
        ? 'เปิด Live DSP แล้ว — เสียงจากแท็บจะถูกตัดเสียงร้อง'
        : 'ปิด Live DSP แล้ว — กลับมาเล่นเสียงปกติ',
      'ok',
    );
  } catch {
    showStatus('เชื่อมต่อกับส่วนขยายไม่สำเร็จ — กรุณารีเฟรชแท็บ YouTube', 'error');
  } finally {
    liveButton.disabled = false;
  }
}

saveButton.addEventListener('click', () => {
  void (async () => {
    const saved = await persist();
    if (saved) showStatus('บันทึกการตั้งค่าแล้ว', 'ok');
  })();
});

pingButton.addEventListener('click', () => {
  void (async () => {
    const saved = await persist();
    if (!saved) return;
    await testConnection();
  })();
});

liveButton.addEventListener('click', () => {
  void toggleLive();
});

void (async () => {
  const settings = await loadSettings();
  fillForm(settings);
  await syncLiveState().catch(() => undefined);
})();
