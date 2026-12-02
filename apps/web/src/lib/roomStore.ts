// A ~120-line observable room store (no Redux). `useSyncExternalStore` keeps
// React subscriptions cheap and every page reads the same snapshot.
import { useSyncExternalStore } from 'react';
import type {
  EngineCapabilities,
  LibraryEntry,
  LyricsResponse,
  PlayerAction,
  QueueItem,
  QueueSubmitRequest,
  ReorderDirection,
  RoomState,
  SearchResult,
} from './contracts';
import {
  describeEngineError,
  discoverEngine,
  EngineClient,
  type EngineEndpoint,
  PIN_STORAGE_KEY,
  resolvePin,
  resolveTunnelUrl,
  TUNNEL_STORAGE_KEY,
} from './engineClient';
import { NOTICE_TH } from './th';
import { RoomSocket, type WsStatus } from './wsClient';

export const EMPTY_ROOM: RoomState = {
  stateVersion: 0,
  serverTimestampMs: 0,
  nowPlayingId: null,
  isPlaying: false,
  positionSec: 0,
  countdownSec: 0,
  vocalVolume: 0.15,
  pitchSemitones: 0,
  queue: [],
};

export interface RoomSnapshot {
  ready: boolean;
  endpoint: EngineEndpoint | null;
  capabilities: EngineCapabilities | null;
  socketStatus: WsStatus;
  room: RoomState;
  library: LibraryEntry[];
  lyricsByVideo: Record<string, LyricsResponse>;
  searchResults: SearchResult[];
  notice: string | null;
  busy: boolean;
}

let snapshot: RoomSnapshot = {
  ready: false,
  endpoint: null,
  capabilities: null,
  socketStatus: 'idle',
  room: EMPTY_ROOM,
  library: [],
  lyricsByVideo: {},
  searchResults: [],
  notice: NOTICE_TH.connecting,
  busy: false,
};

const listeners = new Set<() => void>();
let client: EngineClient | null = null;
let socket: RoomSocket | null = null;
let bootstrapping: Promise<void> | null = null;
const lyricsInflight = new Set<string>();

function emit(patch: Partial<RoomSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): RoomSnapshot {
  return snapshot;
}

export function useRoom(): RoomSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function currentItem(room: RoomState = snapshot.room): QueueItem | null {
  if (!room.nowPlayingId) return null;
  return room.queue.find((item) => item.id === room.nowPlayingId) ?? null;
}

export function nextItem(room: RoomState = snapshot.room): QueueItem | null {
  const index = room.queue.findIndex((item) => item.id === room.nowPlayingId);
  return index >= 0 ? room.queue[index + 1] ?? null : room.queue[0] ?? null;
}

function requireClient(): EngineClient {
  if (!client?.live) throw new Error(NOTICE_TH.needEngine);
  return client;
}

function connectSocket(): void {
  socket?.dispose();
  socket = null;
  if (!client?.live) return;
  socket = new RoomSocket({
    url: client.wsUrl,
    onState: (room) => emit({ room }),
    onStatus: (socketStatus) => emit({ socketStatus }),
  });
  socket.connect();
}

async function loadCapabilities(): Promise<void> {
  if (!client?.live) return;
  try {
    emit({ capabilities: await client.capabilities() });
  } catch {
    /* capabilities are advisory only */
  }
}

export async function refreshRoom(): Promise<void> {
  if (!client?.live) return;
  try {
    emit({ room: await client.roomState() });
  } catch {
    /* the socket will push state when it reconnects */
  }
}

export async function refreshLibrary(): Promise<void> {
  if (!client?.live) return;
  try {
    emit({ library: await client.library() });
  } catch {
    /* library is a convenience drawer */
  }
}

/** Idempotent composite discovery + socket bring-up. */
export function bootstrapRoom(): Promise<void> {
  if (bootstrapping) return bootstrapping;
  bootstrapping = (async () => {
    emit({ notice: NOTICE_TH.connecting });
    const endpoint = await discoverEngine({ tunnelUrl: resolveTunnelUrl() });
    client = endpoint.baseUrl ? new EngineClient(endpoint.baseUrl, resolvePin()) : null;
    emit({
      ready: true,
      endpoint,
      notice: null,
    });
    if (!client) return;
    connectSocket();
    await Promise.all([loadCapabilities(), refreshRoom(), refreshLibrary()]);
  })()
    .catch((error) => {
      emit({ ready: true, notice: describeEngineError(error) });
    })
    .finally(() => {
      bootstrapping = null;
    });
  return bootstrapping;
}

export function retryConnection(): Promise<void> {
  socket?.dispose();
  socket = null;
  client = null;
  return bootstrapRoom();
}

export function saveConnectionSettings(tunnelUrl: string, pin: string): Promise<void> {
  try {
    const cleanUrl = tunnelUrl.trim();
    const cleanPin = pin.trim();
    if (cleanUrl) globalThis.localStorage?.setItem(TUNNEL_STORAGE_KEY, cleanUrl);
    else globalThis.localStorage?.removeItem(TUNNEL_STORAGE_KEY);
    if (cleanPin) globalThis.localStorage?.setItem(PIN_STORAGE_KEY, cleanPin);
    else globalThis.localStorage?.removeItem(PIN_STORAGE_KEY);
  } catch {
    /* ignore restricted storage */
  }
  return retryConnection();
}

export function setNotice(notice: string | null): void {
  emit({ notice });
}

export async function searchSongs(query: string): Promise<void> {
  if (!query.trim()) {
    emit({ searchResults: [] });
    return;
  }
  try {
    const results = await requireClient().search(query);
    emit({ searchResults: results, notice: results.length === 0 ? NOTICE_TH.noResults : null });
  } catch (error) {
    emit({ searchResults: [], notice: describeEngineError(error) });
  }
}

export function clearSearchResults(): void {
  emit({ searchResults: [] });
}

export async function enqueueSong(request: QueueSubmitRequest): Promise<boolean> {
  emit({ busy: true });
  try {
    await requireClient().submit(request);
    await refreshRoom();
    emit({ notice: null, busy: false });
    return true;
  } catch (error) {
    emit({ notice: describeEngineError(error), busy: false });
    return false;
  }
}

export async function reorderQueue(id: string, direction: ReorderDirection): Promise<void> {
  try {
    await requireClient().reorder({ id, direction });
    await refreshRoom();
  } catch (error) {
    emit({ notice: describeEngineError(error) });
  }
}

export async function controlPlayer(action: PlayerAction, value?: number): Promise<void> {
  try {
    await requireClient().control({ action, ...(value === undefined ? {} : { value }) });
  } catch (error) {
    emit({ notice: describeEngineError(error) });
  }
}

/** Optimistic local echo so sliders feel instant, then persist via the engine. */
export function setVocalVolume(value: number): void {
  emit({ room: { ...snapshot.room, vocalVolume: value } });
  void controlPlayer('vocalVolume', value);
}

export function setPitchSemitones(value: number): void {
  emit({ room: { ...snapshot.room, pitchSemitones: value } });
  void controlPlayer('pitchSemitones', value);
}

export async function saveLyricsOffset(videoId: string, offsetSec: number): Promise<void> {
  const cached = snapshot.lyricsByVideo[videoId];
  if (cached) {
    emit({ lyricsByVideo: { ...snapshot.lyricsByVideo, [videoId]: { ...cached, offsetSec } } });
  }
  const item = snapshot.room.queue.find((entry) => entry.videoId === videoId);
  if (item) {
    emit({
      room: {
        ...snapshot.room,
        queue: snapshot.room.queue.map((entry) =>
          entry.id === item.id ? { ...entry, lyricsOffsetSec: offsetSec } : entry,
        ),
      },
    });
  }
  try {
    await requireClient().setLyricsOffset(videoId, offsetSec);
  } catch {
    /* offline: the local offset still applies for this session */
  }
}

export async function ensureLyrics(videoId: string): Promise<void> {
  if (!videoId || snapshot.lyricsByVideo[videoId] || lyricsInflight.has(videoId)) return;
  if (!client?.live) return;
  lyricsInflight.add(videoId);
  try {
    const lyrics = await client.lyrics(videoId);
    emit({ lyricsByVideo: { ...snapshot.lyricsByVideo, [videoId]: lyrics } });
  } catch {
    /* no lyrics is a valid outcome — the TV falls back to the cover art */
  } finally {
    lyricsInflight.delete(videoId);
  }
}

/** Test seam: reset module state between unit tests. */
export function __resetRoomStoreForTests(): void {
  socket?.dispose();
  socket = null;
  client = null;
  bootstrapping = null;
  lyricsInflight.clear();
  snapshot = {
    ready: false,
    endpoint: null,
    capabilities: null,
    socketStatus: 'idle',
    room: EMPTY_ROOM,
    library: [],
    lyricsByVideo: {},
    searchResults: [],
    notice: NOTICE_TH.connecting,
    busy: false,
  };
}
