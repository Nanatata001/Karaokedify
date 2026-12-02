// MV3 service worker: owns tabCapture stream ids, the offscreen document and
// the YouTube link context menu. Live DSP starts with a user gesture (popup or
// content-script button) so `chrome.tabCapture` is allowed.

import { createCompositeBridge, parseYouTubeVideoId, toCanonicalYouTubeUrl, toThaiBridgeMessage } from './bridge';
import { loadSettings } from './config';
import type {
  EnqueueResponse,
  ExtensionRequest,
  LiveStateResponse,
  LiveToggleResponse,
  OffscreenResponse,
  PingTestResponse,
} from './messages';

const OFFSCREEN_URL = 'offscreen.html';
const OFFSCREEN_START = 'karaokedify:offscreen-start';
const OFFSCREEN_STOP = 'karaokedify:offscreen-stop';
const LIVE_TAB_KEY = 'karaokedify:liveTabId';
const MENU_ID = 'karaokedify-enqueue';
const YOUTUBE_PATTERNS = ['*://*.youtube.com/*', '*://music.youtube.com/*'];

const bridge = createCompositeBridge({
  loadConfig: loadSettings,
  openWebApp: (url) => {
    void chrome.tabs.create({ url, active: true });
  },
});

async function getLiveTabId(): Promise<number | null> {
  try {
    const stored = await chrome.storage.session.get(LIVE_TAB_KEY);
    const value = stored[LIVE_TAB_KEY];
    return typeof value === 'number' ? value : null;
  } catch {
    return null;
  }
}

async function setLiveTabId(tabId: number | null): Promise<void> {
  try {
    if (tabId === null) await chrome.storage.session.remove(LIVE_TAB_KEY);
    else await chrome.storage.session.set({ [LIVE_TAB_KEY]: tabId });
  } catch {
    // storage.session is best-effort; live state also lives in the offscreen doc.
  }
}

async function setBadge(tabId: number | null, text: string): Promise<void> {
  if (tabId === null) return;
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#16a34a' });
    await chrome.action.setBadgeText({ tabId, text });
  } catch {
    // Tab may have been closed meanwhile.
  }
}

async function ensureOffscreenDocument(): Promise<void> {
  const hasDocument = await chrome.offscreen.hasDocument().catch(() => false);
  if (hasDocument) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: [chrome.offscreen.Reason.USER_MEDIA],
    justification: 'Live karaoke DSP: capture tab audio and cancel the center vocal channel in real time.',
  });
}

/** `targetTabId` only — passing `consumerTabId` as well makes Chrome throw. */
function getTabStreamId(targetTabId: number): Promise<string> {
  return new Promise((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId }, (streamId) => {
      const lastError = chrome.runtime.lastError;
      if (lastError || !streamId) {
        reject(new Error(lastError?.message ?? 'tab-capture-unavailable'));
        return;
      }
      resolve(streamId);
    });
  });
}

async function sendToOffscreen(message: ExtensionRequest): Promise<OffscreenResponse> {
  // The offscreen document resolves before its script registers listeners, so retry briefly.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const response = (await chrome.runtime.sendMessage(message)) as OffscreenResponse | undefined;
      if (response) return response;
    } catch {
      // No receiver yet — wait for the offscreen script to boot.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return { ok: false, error: 'offscreen-document-unreachable' };
}

async function startLiveDsp(tabId: number): Promise<void> {
  await ensureOffscreenDocument();
  const streamId = await getTabStreamId(tabId);
  const response = await sendToOffscreen({ type: OFFSCREEN_START, target: 'offscreen', streamId });
  if (!response.ok) throw new Error(response.error ?? 'offscreen-start-failed');
  await setLiveTabId(tabId);
  await setBadge(tabId, 'REC');
}

async function stopLiveDsp(): Promise<void> {
  const tabId = await getLiveTabId();
  if (await chrome.offscreen.hasDocument().catch(() => false)) {
    await sendToOffscreen({ type: OFFSCREEN_STOP, target: 'offscreen' }).catch(() => undefined);
  }
  await setLiveTabId(null);
  await setBadge(tabId, '');
}

async function toggleLiveDsp(tabId: number | undefined): Promise<LiveToggleResponse> {
  if (typeof tabId !== 'number') {
    return { ok: false, error: 'ไม่พบแท็บที่กำลังใช้งาน' };
  }

  try {
    const current = await getLiveTabId();
    if (current === tabId) {
      await stopLiveDsp();
      return { ok: true, active: false };
    }
    if (current !== null) await stopLiveDsp();
    await startLiveDsp(tabId);
    return { ok: true, active: true };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown';
    return {
      ok: false,
      error:
        reason.includes('activeTab') || reason.includes('permission') || reason.includes('NotAllowed')
          ? 'เบราว์เซอร์ไม่อนุญาตให้จับเสียงแท็บนี้ — กรุณาเปิดแท็บ YouTube แล้วลองใหม่'
          : 'เริ่ม Live DSP ไม่สำเร็จ — กรุณารีเฟรชแท็บ YouTube แล้วลองใหม่',
    };
  }
}

async function enqueueUrl(url: string): Promise<EnqueueResponse> {
  const canonical = toCanonicalYouTubeUrl(url);
  if (!canonical) {
    return { ok: false, error: 'ลิงก์นี้ไม่ใช่ลิงก์ YouTube ที่รองรับ' };
  }

  try {
    const settings = await loadSettings();
    const outcome = await bridge.enqueue({ url: canonical, tier: settings.tier });
    return { ok: true, transport: outcome.transport };
  } catch (error) {
    return { ok: false, error: toThaiBridgeMessage(error) };
  }
}

function registerContextMenu(): void {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: 'ส่งเข้าคิว Karaokedify',
      contexts: ['link'],
      documentUrlPatterns: YOUTUBE_PATTERNS,
    });
  });
}

chrome.runtime.onInstalled.addListener(registerContextMenu);
chrome.runtime.onStartup.addListener(registerContextMenu);

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || !info.linkUrl) return;
  if (!parseYouTubeVideoId(info.linkUrl)) return;
  void (async () => {
    const result = await enqueueUrl(info.linkUrl as string);
    await setBadge(tab?.id ?? null, result.ok ? '✓' : '!');
    setTimeout(() => void setBadge(tab?.id ?? null, ''), 4000);
  })();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void (async () => {
    if ((await getLiveTabId()) !== tabId) return;
    await stopLiveDsp();
  })();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const request = message as ExtensionRequest | undefined;
  if (!request || typeof request !== 'object') return;
  // Offscreen-document traffic is addressed explicitly and must not loop back here.
  if ((request as { target?: string }).target === 'offscreen') return;

  switch (request.type) {
    case 'karaokedify:enqueue':
      void enqueueUrl(request.url).then(sendResponse);
      return true;

    case 'karaokedify:live-toggle':
      void toggleLiveDsp(request.tabId ?? sender.tab?.id).then(sendResponse);
      return true;

    case 'karaokedify:live-stop':
      void stopLiveDsp().then(() => sendResponse({ ok: true, active: false } satisfies LiveToggleResponse));
      return true;

    case 'karaokedify:live-state':
      void (async () => {
        const tabId = await getLiveTabId();
        sendResponse({ ok: true, active: tabId !== null, tabId } satisfies LiveStateResponse);
      })();
      return true;

    case 'karaokedify:ping':
      void bridge
        .ping()
        .then((outcome) =>
          sendResponse({
            ok: true,
            transport: outcome.transport,
            latencyMs: outcome.latencyMs,
          } satisfies PingTestResponse),
        )
        .catch((error) =>
          sendResponse({ ok: false, error: toThaiBridgeMessage(error) } satisfies PingTestResponse),
        );
      return true;

    default:
      return;
  }
});
