// Karaokedify extension bridge — HttpApi with a hard 500ms deadline plus a
// Composite fallback chain: localhost engine -> tunnel engine -> Cloudflare Pages.
// Kept free of `chrome.*` so it stays unit-testable.

import type {
  EngineQualityTier,
  PingResponse,
  QueueItem,
  QueueSubmitRequest,
  StudioVocalMode,
} from '../../../contracts/types';

export const DEFAULT_ENGINE_URL = 'http://localhost:8765';
export const DEFAULT_WEB_APP_URL = 'https://karaokedify.pages.dev';
export const REQUEST_TIMEOUT_MS = 500;
export const PIN_HEADER = 'X-Karaokedify-Pin';

export interface BridgeConfig {
  engineUrl: string;
  tunnelUrl: string;
  webAppUrl: string;
  pin: string;
}

export const DEFAULT_CONFIG: BridgeConfig = {
  engineUrl: DEFAULT_ENGINE_URL,
  tunnelUrl: '',
  webAppUrl: DEFAULT_WEB_APP_URL,
  pin: '',
};

export type BridgeErrorCode = 'TIMEOUT' | 'NETWORK' | 'HTTP' | 'BAD_RESPONSE';

export class BridgeError extends Error {
  readonly code: BridgeErrorCode;
  readonly status?: number;

  constructor(code: BridgeErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'BridgeError';
    this.code = code;
    this.status = status;
  }
}

export type BridgeTransport = 'local' | 'tunnel' | 'web';

export interface EnqueuePayload {
  url: string;
  tier: EngineQualityTier;
  studioVocalMode?: StudioVocalMode;
  singerName?: string;
}

export interface EnqueueOutcome {
  transport: BridgeTransport;
  queueItem?: QueueItem;
  webUrl?: string;
}

export interface PingOutcome {
  transport: Exclude<BridgeTransport, 'web'>;
  latencyMs: number;
  response: PingResponse;
}

/**
 * Accept only http(s) targets, and http only for loopback (the local engine).
 * Anything else (LAN IPs, credentials in the URL, exotic schemes) is rejected.
 */
export function normalizeBaseUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  if (parsed.protocol === 'http:' && !isLoopback) return null;

  const path = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${path}`;
}

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);

const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

function readVideoId(candidate: string | null | undefined): string | null {
  if (!candidate) return null;
  return VIDEO_ID_PATTERN.test(candidate) ? candidate : null;
}

/** Extract a YouTube video id from watch / youtu.be / shorts / live links. */
export function parseYouTubeVideoId(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const host = parsed.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) return null;

  if (host === 'youtu.be') return readVideoId(parsed.pathname.split('/')[1]);

  if (parsed.pathname === '/watch') return readVideoId(parsed.searchParams.get('v'));

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments[0] === 'shorts' || segments[0] === 'live' || segments[0] === 'embed') {
    return readVideoId(segments[1]);
  }

  return null;
}

export function toCanonicalYouTubeUrl(raw: string): string | null {
  const videoId = parseYouTubeVideoId(raw);
  return videoId ? `https://www.youtube.com/watch?v=${videoId}` : null;
}

interface RequestOptions {
  method: 'GET' | 'POST';
  body?: unknown;
}

async function requestJson<T>(
  fetchImpl: typeof fetch,
  url: string,
  options: RequestOptions,
  pin: string,
  timeoutMs: number,
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (pin) headers[PIN_HEADER] = pin;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: options.method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'omit',
      });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new BridgeError('TIMEOUT', `Engine did not answer within ${timeoutMs}ms`);
      }
      throw new BridgeError('NETWORK', error instanceof Error ? error.message : 'network error');
    }

    if (!response.ok) {
      throw new BridgeError('HTTP', `Engine returned HTTP ${response.status}`, response.status);
    }

    try {
      return (await response.json()) as T;
    } catch {
      throw new BridgeError('BAD_RESPONSE', 'Engine returned invalid JSON');
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Thin typed client for one engine origin. Every call is bounded by `timeoutMs`. */
export class HttpApi {
  private readonly baseUrl: string;
  private readonly pin: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(baseUrl: string, pin = '', fetchImpl: typeof fetch = fetch, timeoutMs = REQUEST_TIMEOUT_MS) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.pin = pin;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  ping(): Promise<PingResponse> {
    return requestJson<PingResponse>(this.fetchImpl, `${this.baseUrl}/api/ping`, { method: 'GET' }, this.pin, this.timeoutMs);
  }

  enqueue(payload: EnqueuePayload): Promise<QueueItem> {
    const body: QueueSubmitRequest = {
      url: payload.url,
      tier: payload.tier,
      studioVocalMode: payload.studioVocalMode,
      singerName: payload.singerName,
    };
    return requestJson<QueueItem>(this.fetchImpl, `${this.baseUrl}/api/queue`, { method: 'POST', body }, this.pin, this.timeoutMs);
  }
}

export function buildWebAppUrl(webAppUrl: string, videoUrl: string): string {
  const base = normalizeBaseUrl(webAppUrl) ?? DEFAULT_WEB_APP_URL;
  return `${base}/?url=${encodeURIComponent(videoUrl)}`;
}

export interface CompositeDeps {
  loadConfig: () => Promise<BridgeConfig>;
  openWebApp: (url: string) => void | Promise<void>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface EngineCandidate {
  transport: Exclude<BridgeTransport, 'web'>;
  baseUrl: string;
}

/**
 * Try the local engine first, then the configured tunnel. When both are
 * unreachable, hand the song to the Cloudflare Pages app instead of failing.
 */
export function createCompositeBridge(deps: CompositeDeps) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? REQUEST_TIMEOUT_MS;

  const candidates = (config: BridgeConfig): EngineCandidate[] => [
    { transport: 'local', baseUrl: config.engineUrl },
    { transport: 'tunnel', baseUrl: config.tunnelUrl },
  ];

  return {
    async enqueue(payload: EnqueuePayload): Promise<EnqueueOutcome> {
      const config = await deps.loadConfig();

      for (const candidate of candidates(config)) {
        const baseUrl = normalizeBaseUrl(candidate.baseUrl);
        if (!baseUrl) continue;
        try {
          const queueItem = await new HttpApi(baseUrl, config.pin, fetchImpl, timeoutMs).enqueue(payload);
          return { transport: candidate.transport, queueItem };
        } catch {
          // Fall through to the next transport.
        }
      }

      const webUrl = buildWebAppUrl(config.webAppUrl, payload.url);
      await deps.openWebApp(webUrl);
      return { transport: 'web', webUrl };
    },

    async ping(): Promise<PingOutcome> {
      const config = await deps.loadConfig();
      const failures: string[] = [];

      for (const candidate of candidates(config)) {
        const baseUrl = normalizeBaseUrl(candidate.baseUrl);
        if (!baseUrl) continue;
        const startedAt = Date.now();
        try {
          const response = await new HttpApi(baseUrl, config.pin, fetchImpl, timeoutMs).ping();
          return { transport: candidate.transport, latencyMs: Date.now() - startedAt, response };
        } catch (error) {
          failures.push(`${candidate.transport}: ${error instanceof Error ? error.message : 'failed'}`);
        }
      }

      throw new BridgeError('NETWORK', failures.join(' | ') || 'No engine URL configured');
    },
  };
}

export type CompositeBridge = ReturnType<typeof createCompositeBridge>;

/** Thai user-facing text for a bridge failure (code/identifiers stay English). */
export function toThaiBridgeMessage(error: unknown): string {
  if (error instanceof BridgeError) {
    switch (error.code) {
      case 'TIMEOUT':
        return 'Engine ไม่ตอบสนองภายใน 0.5 วินาที — กรุณาเปิด Karaokedify Engine บนเครื่องนี้';
      case 'NETWORK':
        return 'เชื่อมต่อ Engine ไม่ได้ — ตรวจสอบว่าเปิด Engine หรือ Tunnel URL ไว้แล้ว';
      case 'HTTP':
        return error.status === 401 || error.status === 403
          ? 'PIN ไม่ถูกต้อง — กรุณาตรวจสอบ PIN ในหน้าตั้งค่า'
          : `Engine ตอบกลับผิดพลาด (HTTP ${error.status ?? 0})`;
      case 'BAD_RESPONSE':
        return 'Engine ตอบกลับข้อมูลไม่ถูกต้อง';
    }
  }
  return 'เกิดข้อผิดพลาดที่ไม่คาดคิด';
}
