// Room WebSocket: 20 s heartbeat, exponential backoff reconnect, and a
// monotonic `stateVersion` guard so out-of-order frames never roll the UI back.
import type { RoomState } from './contracts';

export const HEARTBEAT_MS = 20_000;
export const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_MAX_MS = 30_000;
export const BACKOFF_JITTER_MS = 250;

export type WsStatus = 'idle' | 'connecting' | 'open' | 'closed';

export interface WsLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
}

export type WsFactory = (url: string) => WsLike;

const OPEN = 1;

/** Only a strictly newer room snapshot may be applied. */
export function shouldAcceptState(lastVersion: number, incomingVersion: number): boolean {
  return Number.isFinite(incomingVersion) && incomingVersion > lastVersion;
}

/** Pure, deterministic exponential backoff (1 s, 2 s, 4 s … capped at 30 s). */
export function backoffDelay(
  attempt: number,
  baseMs = BACKOFF_BASE_MS,
  maxMs = BACKOFF_MAX_MS,
): number {
  const step = Math.max(0, Math.floor(attempt));
  return Math.min(baseMs * 2 ** step, maxMs);
}

/** Accepts either a bare RoomState frame or `{ type, payload }`. */
export function parseRoomStateMessage(raw: unknown): RoomState | null {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const envelope = parsed as { payload?: unknown; state?: unknown };
  const candidate = envelope.payload ?? envelope.state ?? parsed;
  if (!candidate || typeof candidate !== 'object') return null;

  const room = candidate as Partial<RoomState>;
  if (typeof room.stateVersion !== 'number') return null;
  if (!Array.isArray(room.queue)) return null;
  if (typeof room.nowPlayingId !== 'string' && room.nowPlayingId !== null) return null;
  return candidate as RoomState;
}

export interface RoomSocketOptions {
  url: string;
  onState: (state: RoomState) => void;
  onStatus?: (status: WsStatus) => void;
  heartbeatMs?: number;
  /** Start at 0 and let the client double per failed attempt. */
  initialAttempt?: number;
  createSocket?: WsFactory;
  setTimeoutFn?: (handler: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (handle: ReturnType<typeof setTimeout>) => void;
  setIntervalFn?: (handler: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearIntervalFn?: (handle: ReturnType<typeof setInterval>) => void;
  now?: () => number;
}

function defaultSocketFactory(url: string): WsLike {
  return new WebSocket(url) as unknown as WsLike;
}

export class RoomSocket {
  private socket: WsLike | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt: number;
  private lastVersion = -1;
  private disposed = false;
  private status: WsStatus = 'idle';

  constructor(private readonly options: RoomSocketOptions) {
    this.attempt = Math.max(0, options.initialAttempt ?? 0);
  }

  get lastStateVersion(): number {
    return this.lastVersion;
  }

  get currentStatus(): WsStatus {
    return this.status;
  }

  connect(): void {
    if (this.disposed || !this.options.url) return;
    this.clearRetry();
    this.setStatus('connecting');

    let socket: WsLike;
    try {
      socket = (this.options.createSocket ?? defaultSocketFactory)(this.options.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      if (this.disposed) return;
      this.attempt = 0;
      this.setStatus('open');
      this.startHeartbeat();
    };

    socket.onmessage = (event) => {
      const state = parseRoomStateMessage(event?.data);
      if (!state) return; // pong / unknown frame
      if (!shouldAcceptState(this.lastVersion, state.stateVersion)) return;
      this.lastVersion = state.stateVersion;
      this.options.onState(state);
    };

    socket.onerror = () => {
      /* onclose always follows; reconnect is handled there */
    };

    socket.onclose = () => {
      if (this.disposed) return;
      this.stopHeartbeat();
      this.setStatus('closed');
      this.scheduleReconnect();
    };
  }

  /** Drop the connection but stay usable via `connect()`. */
  disconnect(): void {
    this.stopHeartbeat();
    this.clearRetry();
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onopen = null;
      socket.onclose = null;
      socket.onerror = null;
      socket.onmessage = null;
      try {
        socket.close();
      } catch {
        /* already closed */
      }
    }
    this.setStatus('closed');
  }

  dispose(): void {
    this.disposed = true;
    this.disconnect();
    this.setStatus('idle');
  }

  private setStatus(status: WsStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.options.onStatus?.(status);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    const setIntervalFn =
      this.options.setIntervalFn ??
      ((handler: () => void, ms: number) => setInterval(handler, ms));
    const ms = this.options.heartbeatMs ?? HEARTBEAT_MS;
    this.heartbeat = setIntervalFn(() => this.send({ type: 'ping', ts: this.now() }), ms);
  }

  private stopHeartbeat(): void {
    if (this.heartbeat === null) return;
    const clearIntervalFn =
      this.options.clearIntervalFn ??
      ((handle: ReturnType<typeof setInterval>) => clearInterval(handle));
    clearIntervalFn(this.heartbeat);
    this.heartbeat = null;
  }

  private scheduleReconnect(): void {
    if (this.disposed) return;
    this.clearRetry();
    const delay = backoffDelay(this.attempt) + Math.floor(Math.random() * BACKOFF_JITTER_MS);
    this.attempt += 1;
    const setTimeoutFn =
      this.options.setTimeoutFn ??
      ((handler: () => void, ms: number) => setTimeout(handler, ms));
    this.retryTimer = setTimeoutFn(() => {
      this.retryTimer = null;
      this.connect();
    }, delay);
  }

  private clearRetry(): void {
    if (this.retryTimer === null) return;
    const clearTimeoutFn =
      this.options.clearTimeoutFn ??
      ((handle: ReturnType<typeof setTimeout>) => clearTimeout(handle));
    clearTimeoutFn(this.retryTimer);
    this.retryTimer = null;
  }

  private send(payload: unknown): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== OPEN) return;
    try {
      socket.send(JSON.stringify(payload));
    } catch {
      /* socket died mid-send; onclose will reconnect */
    }
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }
}
