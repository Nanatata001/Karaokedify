// AB-DM style composite engine discovery for a $0, local-first deployment.
//
//   1. LAN        — same-origin `/api/ping`        (500 ms budget)
//   2. Localhost  — http://localhost:8765/api/ping (500 ms budget)
//   3. Tunnel     — saved / `?engine=` tunnel URL  (1500 ms budget)
//   4. Offline    — Zero-Server WebGPU / Instant mode (no engine at all)
//
// Every request past `/api/ping` carries the shared PIN header and is compared
// server-side with `hmac.compare_digest`. The PIN never lands in a URL we log.
import type {
  EngineCapabilities,
  LibraryEntry,
  LyricsResponse,
  PingResponse,
  PlayerControlRequest,
  QueueItem,
  QueueReorderRequest,
  QueueSubmitRequest,
  RoomState,
  SearchResult,
} from './contracts';

export type EngineMode = 'lan' | 'localhost' | 'tunnel' | 'offline';

export interface EngineEndpoint {
  mode: EngineMode;
  /** Empty string in offline mode. */
  baseUrl: string;
}

export const PIN_HEADER = 'X-Karaokedify-Pin';
export const PING_PATH = '/api/ping';
export const LOCAL_ENGINE_URL = 'http://localhost:8765';
export const PIN_STORAGE_KEY = 'karaokedify.pin';
export const TUNNEL_STORAGE_KEY = 'karaokedify.tunnelUrl';

/** Discovery budgets in milliseconds (contract: 500 / 500 / 1500). */
export const DISCOVERY_TIMEOUTS = {
  sameOriginMs: 500,
  localhostMs: 500,
  tunnelMs: 1500,
} as const;

export const ENGINE_PATHS = {
  ping: PING_PATH,
  capabilities: '/api/capabilities',
  search: '/api/search',
  queue: '/api/queue',
  queueReorder: '/api/queue/reorder',
  room: '/api/room',
  player: '/api/player',
  library: '/api/library',
  lyrics: (videoId: string) => `/api/lyrics/${encodeURIComponent(videoId)}`,
  lyricsOffset: (videoId: string) => `/api/lyrics/${encodeURIComponent(videoId)}/offset`,
  wsRoom: '/ws/room',
} as const;

export class EngineUnavailableError extends Error {
  constructor(message = 'engine is not connected') {
    super(message);
    this.name = 'EngineUnavailableError';
  }
}

export class EngineHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`engine responded ${status}`);
    this.name = 'EngineHttpError';
  }
}

/** Thai, singer-facing message for any engine failure. */
export function describeEngineError(error: unknown): string {
  if (error instanceof EngineUnavailableError) {
    return 'ยังไม่ได้เชื่อมต่อเอนจิน — ตรวจสอบว่ารันเอนจินในเครื่องหรือ LAN แล้ว';
  }
  if (error instanceof EngineHttpError) {
    if (error.status === 401 || error.status === 403) return 'รหัส PIN ไม่ถูกต้อง กรุณาสแกน QR ใหม่';
    if (error.status === 404) return 'ไม่พบข้อมูลที่ขอจากเอนจิน';
    if (error.status === 429) return 'เรียกใช้บ่อยเกินไป กรุณารอสักครู่';
    return `เอนจินตอบกลับผิดพลาด (รหัส ${error.status})`;
  }
  if (error instanceof Error && error.name === 'AbortError') return 'เอนจินตอบสนองช้าเกินไป กรุณาลองใหม่';
  return 'เชื่อมต่อเอนจินไม่สำเร็จ กรุณาลองใหม่';
}

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

export function joinUrl(baseUrl: string, path: string): string {
  if (!baseUrl) return path;
  return `${trimBase(baseUrl)}${path.startsWith('/') ? path : `/${path}`}`;
}

/** Returns a usable http(s) base URL or null for empty / unsupported values. */
export function normalizeBase(value: string | null | undefined): string | null {
  const raw = (value ?? '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return trimBase(url.origin + url.pathname.replace(/\/+$/, ''));
  } catch {
    return null;
  }
}

/** `http(s)://host` -> `ws(s)://host` for the room socket. */
export function toWsUrl(baseUrl: string, path: string = ENGINE_PATHS.wsRoom, pin = ''): string {
  if (!baseUrl) return '';
  const url = new URL(joinUrl(baseUrl, path));
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  if (pin) url.searchParams.set('pin', pin);
  return url.toString();
}

function readStorage(key: string): string {
  try {
    return globalThis.localStorage?.getItem(key)?.trim() ?? '';
  } catch {
    return '';
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (value) globalThis.localStorage?.setItem(key, value);
    else globalThis.localStorage?.removeItem(key);
  } catch {
    /* private mode / disabled storage — the URL query still works */
  }
}

export function currentSearch(): string {
  return typeof globalThis.location?.search === 'string' ? globalThis.location.search : '';
}

/** `?pin=` wins and is remembered; otherwise fall back to storage / build env. */
export function resolvePin(search: string = currentSearch()): string {
  const fromQuery = (new URLSearchParams(search).get('pin') ?? '').trim();
  if (fromQuery) {
    writeStorage(PIN_STORAGE_KEY, fromQuery);
    return fromQuery;
  }
  return readStorage(PIN_STORAGE_KEY) || (import.meta.env?.VITE_ENGINE_PIN ?? '').trim();
}

/** `?engine=` (remote QR handoff) wins and is remembered; else storage / build env. */
export function resolveTunnelUrl(search: string = currentSearch()): string | null {
  const fromQuery = normalizeBase(new URLSearchParams(search).get('engine'));
  if (fromQuery) {
    writeStorage(TUNNEL_STORAGE_KEY, fromQuery);
    return fromQuery;
  }
  return normalizeBase(readStorage(TUNNEL_STORAGE_KEY) || import.meta.env?.VITE_ENGINE_TUNNEL_URL);
}

/** Single authenticated ping with a hard timeout. Never throws. */
export async function pingEngine(
  baseUrl: string,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (!baseUrl) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
  try {
    const response = await fetchImpl(joinUrl(baseUrl, ENGINE_PATHS.ping), {
      method: 'GET',
      signal: controller.signal,
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
    });
    if (!response.ok) return false;
    const body = (await response.json()) as Partial<PingResponse> | null;
    return body?.ok === true && body?.service === 'karaokedify-engine';
  } catch {
    // Static hosts answer /api/ping with index.html: JSON parsing throws here.
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export interface DiscoverOptions {
  /** Defaults to `location.origin`. */
  sameOriginBase?: string;
  localhostBase?: string;
  tunnelUrl?: string | null;
  fetchImpl?: typeof fetch;
  timeouts?: Partial<Record<keyof typeof DISCOVERY_TIMEOUTS, number>>;
  onStep?: (mode: EngineMode, ok: boolean) => void;
}

/**
 * Walks the 4-step composite until one candidate answers, then gives up into
 * offline mode. Order is fixed so LAN always wins over the tunnel.
 */
export async function discoverEngine(options: DiscoverOptions = {}): Promise<EngineEndpoint> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeouts = { ...DISCOVERY_TIMEOUTS, ...options.timeouts };
  const sameOrigin = normalizeBase(
    options.sameOriginBase ??
      (typeof globalThis.location?.origin === 'string' ? globalThis.location.origin : ''),
  );
  const localhostBase = normalizeBase(options.localhostBase ?? LOCAL_ENGINE_URL);
  const tunnelUrl = normalizeBase(options.tunnelUrl);

  const candidates: Array<{ mode: EngineMode; baseUrl: string; timeoutMs: number }> = [];
  if (sameOrigin) {
    candidates.push({ mode: 'lan', baseUrl: sameOrigin, timeoutMs: timeouts.sameOriginMs });
  }
  if (localhostBase && localhostBase !== sameOrigin) {
    candidates.push({ mode: 'localhost', baseUrl: localhostBase, timeoutMs: timeouts.localhostMs });
  }
  if (tunnelUrl && tunnelUrl !== sameOrigin && tunnelUrl !== localhostBase) {
    candidates.push({ mode: 'tunnel', baseUrl: tunnelUrl, timeoutMs: timeouts.tunnelMs });
  }

  for (const candidate of candidates) {
    const ok = await pingEngine(candidate.baseUrl, candidate.timeoutMs, fetchImpl);
    options.onStep?.(candidate.mode, ok);
    if (ok) return { mode: candidate.mode, baseUrl: candidate.baseUrl };
  }

  options.onStep?.('offline', true);
  return { mode: 'offline', baseUrl: '' };
}

/** Thin REST client. One instance per resolved endpoint. */
export class EngineClient {
  readonly baseUrl: string;
  readonly pin: string;
  private readonly fetchImpl: typeof fetch;

  constructor(baseUrl: string, pin = '', fetchImpl: typeof fetch = fetch) {
    this.baseUrl = trimBase(baseUrl);
    this.pin = pin;
    this.fetchImpl = fetchImpl;
  }

  get live(): boolean {
    return this.baseUrl.length > 0;
  }

  get wsUrl(): string {
    return toWsUrl(this.baseUrl, ENGINE_PATHS.wsRoom, this.pin);
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (!this.live) throw new EngineUnavailableError();
    const headers = new Headers(init.headers);
    if (this.pin) headers.set(PIN_HEADER, this.pin);
    if (init.body !== undefined) headers.set('Content-Type', 'application/json');

    const response = await this.fetchImpl(joinUrl(this.baseUrl, path), {
      ...init,
      headers,
      credentials: 'omit',
      cache: 'no-store',
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new EngineHttpError(response.status, body);
    }
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  ping(): Promise<PingResponse> {
    return this.request<PingResponse>(ENGINE_PATHS.ping);
  }

  capabilities(): Promise<EngineCapabilities> {
    return this.request<EngineCapabilities>(ENGINE_PATHS.capabilities);
  }

  async search(query: string, limit = 12): Promise<SearchResult[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const params = new URLSearchParams({ q: trimmed, limit: String(limit) });
    return this.request<SearchResult[]>(`${ENGINE_PATHS.search}?${params.toString()}`);
  }

  submit(request: QueueSubmitRequest): Promise<QueueItem> {
    return this.request<QueueItem>(ENGINE_PATHS.queue, {
      method: 'POST',
      body: JSON.stringify(request),
    });
  }

  reorder(request: QueueReorderRequest): Promise<void> {
    return this.request<void>(ENGINE_PATHS.queueReorder, {
      method: 'POST',
      body: JSON.stringify(request),
    });
  }

  roomState(): Promise<RoomState> {
    return this.request<RoomState>(ENGINE_PATHS.room);
  }

  lyrics(videoId: string): Promise<LyricsResponse> {
    return this.request<LyricsResponse>(ENGINE_PATHS.lyrics(videoId));
  }

  setLyricsOffset(videoId: string, offsetSec: number): Promise<void> {
    return this.request<void>(ENGINE_PATHS.lyricsOffset(videoId), {
      method: 'PUT',
      body: JSON.stringify({ offsetSec }),
    });
  }

  control(request: PlayerControlRequest): Promise<void> {
    return this.request<void>(ENGINE_PATHS.player, {
      method: 'POST',
      body: JSON.stringify(request),
    });
  }

  library(): Promise<LibraryEntry[]> {
    return this.request<LibraryEntry[]>(ENGINE_PATHS.library);
  }
}
