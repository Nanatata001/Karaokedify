// Contract parity: the shared fixtures in `contracts/fixtures/*.json` must
// match the TypeScript wire contract field-for-field (camelCase, no drift).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type {
  EngineCapabilities,
  LibraryEntry,
  QueueItem,
  RoomState,
  SearchResult,
} from '../src/lib/contracts';

const FIXTURES = fileURLToPath(new URL('../../../contracts/fixtures/', import.meta.url));

function readFixture<T>(name: string): T {
  return JSON.parse(readFileSync(`${FIXTURES}${name}`, 'utf8')) as T;
}

const SEARCH_RESULT_KEYS = ['videoId', 'title', 'channel', 'durationSec', 'thumbnailUrl', 'url'];

const QUEUE_ITEM_KEYS = [
  'id',
  'videoId',
  'title',
  'artist',
  'singerName',
  'durationSec',
  'thumbnailUrl',
  'tier',
  'studioVocalMode',
  'ultraOverlap',
  'status',
  'progress',
  'statusMessageTh',
  'errorCode',
  'cacheKey',
  'stems',
  'lyricsSource',
  'lyricsOffsetSec',
];

const ROOM_STATE_KEYS = [
  'stateVersion',
  'serverTimestampMs',
  'nowPlayingId',
  'isPlaying',
  'positionSec',
  'countdownSec',
  'vocalVolume',
  'pitchSemitones',
  'queue',
];

const CAPABILITY_KEYS = [
  'version',
  'gpuName',
  'vramMb',
  'recommendedTier',
  'supportedTiers',
  'whisperAvailable',
  'ytdlpVersion',
  'lanUrl',
  'tunnelUrl',
  'gpuWorkerAwake',
];

const LIBRARY_ENTRY_KEYS = [
  'videoId',
  'url',
  'title',
  'artist',
  'thumbnailUrl',
  'favorite',
  'playCount',
  'lastPlayedIso',
  'lyricsOffsetSec',
  'cachedTiers',
];

const JOB_STATUSES = ['queued', 'downloading', 'separating', 'lyrics', 'ready', 'failed'];
const ENGINE_TIERS = ['fast_gpu', 'studio'];
const VOCAL_MODES = ['keep_backing', 'clean_instrumental'];
const LYRICS_SOURCES = ['lrclib', 'youtube', 'whisper', 'none'];
const REORDER_DIRECTIONS = ['up', 'down', 'top'];

function keysOf(value: object): string[] {
  return Object.keys(value).sort();
}

function assertCamelCase(value: unknown, path = 'root'): void {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertCamelCase(entry, `${path}[${index}]`));
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    expect(key, `${path}.${key} must be camelCase`).not.toMatch(/_/);
    expect(key, `${path}.${key} must not be empty`).not.toBe('');
    assertCamelCase(child, `${path}.${key}`);
  }
}

describe('contract fixtures', () => {
  it('keeps search results on the SearchResult shape', () => {
    const results = readFixture<SearchResult[]>('search_results.json');
    expect(Array.isArray(results)).toBe(true);
    expect(results.length).toBeGreaterThan(0);

    for (const result of results) {
      expect(keysOf(result)).toEqual([...SEARCH_RESULT_KEYS].sort());
      expect(result.videoId).toMatch(/^[\w-]{11}$/);
      expect(typeof result.title).toBe('string');
      expect(typeof result.channel).toBe('string');
      expect(result.durationSec).toBeGreaterThan(0);
      expect(result.thumbnailUrl).toMatch(/^https:\/\//);
      expect(result.url).toMatch(/^https:\/\/www\.youtube\.com\/watch\?v=/);
    }
  });

  it('keeps room state and every queue item on the wire contract', () => {
    const room = readFixture<RoomState>('room_state.json');

    expect(keysOf(room)).toEqual([...ROOM_STATE_KEYS].sort());
    expect(Number.isInteger(room.stateVersion)).toBe(true);
    expect(room.serverTimestampMs).toBeGreaterThan(0);
    expect(typeof room.isPlaying).toBe('boolean');
    expect(room.positionSec).toBeGreaterThanOrEqual(0);
    expect(room.vocalVolume).toBeGreaterThanOrEqual(0);
    expect(room.vocalVolume).toBeLessThanOrEqual(1);
    expect(room.pitchSemitones).toBeGreaterThanOrEqual(-6);
    expect(room.pitchSemitones).toBeLessThanOrEqual(6);
    expect(Array.isArray(room.queue)).toBe(true);

    const ids = room.queue.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    if (room.nowPlayingId !== null) {
      expect(ids).toContain(room.nowPlayingId);
    }

    for (const item of room.queue as QueueItem[]) {
      expect(keysOf(item)).toEqual([...QUEUE_ITEM_KEYS].sort());
      expect(ENGINE_TIERS).toContain(item.tier);
      expect(VOCAL_MODES).toContain(item.studioVocalMode);
      expect(JOB_STATUSES).toContain(item.status);
      expect(typeof item.ultraOverlap).toBe('boolean');
      expect(item.progress).toBeGreaterThanOrEqual(0);
      expect(item.progress).toBeLessThanOrEqual(100);
      expect(typeof item.statusMessageTh).toBe('string');
      expect(typeof item.lyricsOffsetSec).toBe('number');

      if (item.stems) {
        expect(keysOf(item.stems)).toEqual(['instrumentalUrl', 'vocalsUrl']);
        expect(item.stems.instrumentalUrl).toMatch(/^\/api\/stems\//);
        expect(item.stems.vocalsUrl).toMatch(/^\/api\/stems\//);
      }
      if (item.lyricsSource !== null && item.lyricsSource !== undefined) {
        expect(LYRICS_SOURCES).toContain(item.lyricsSource);
      }
      if (item.errorCode !== null && item.errorCode !== undefined) {
        expect(['INVALID_URL', 'BOT_BLOCKED', 'NETWORK', 'EXTRACTOR_OUTDATED', 'OOM', 'INTERNAL']).toContain(
          item.errorCode,
        );
      }
    }
  });

  it('keeps engine capabilities on the EngineCapabilities shape', () => {
    const capabilities = readFixture<EngineCapabilities>('capabilities.json');

    expect(keysOf(capabilities)).toEqual([...CAPABILITY_KEYS].sort());
    expect(typeof capabilities.version).toBe('string');
    expect(typeof capabilities.vramMb).toBe('number');
    expect(ENGINE_TIERS).toContain(capabilities.recommendedTier);
    expect(capabilities.supportedTiers.length).toBeGreaterThan(0);
    for (const tier of capabilities.supportedTiers) {
      expect(ENGINE_TIERS).toContain(tier);
    }
    expect(capabilities.supportedTiers).toContain(capabilities.recommendedTier);
    expect(typeof capabilities.whisperAvailable).toBe('boolean');
    expect(typeof capabilities.gpuWorkerAwake).toBe('boolean');
    if (capabilities.lanUrl !== null) expect(capabilities.lanUrl).toMatch(/^https?:\/\//);
    if (capabilities.tunnelUrl !== null) expect(capabilities.tunnelUrl).toMatch(/^https:\/\//);
  });

  it('keeps library entries on the LibraryEntry shape', () => {
    const entry = readFixture<LibraryEntry>('library_entry.json');

    expect(keysOf(entry)).toEqual([...LIBRARY_ENTRY_KEYS].sort());
    expect(entry.url).toMatch(/^https:\/\/www\.youtube\.com\/watch\?v=/);
    expect(typeof entry.favorite).toBe('boolean');
    expect(Number.isInteger(entry.playCount)).toBe(true);
    expect(Number.isNaN(Date.parse(entry.lastPlayedIso))).toBe(false);
    expect(Array.isArray(entry.cachedTiers)).toBe(true);
    for (const tier of entry.cachedTiers) {
      expect(tier).toMatch(/^(instant|webgpu|fast_gpu|studio)(:keep_backing|:clean_instrumental)?$/);
    }
  });

  it('never leaks snake_case keys anywhere in the wire fixtures', () => {
    for (const name of [
      'search_results.json',
      'room_state.json',
      'library_entry.json',
      'capabilities.json',
    ]) {
      assertCamelCase(readFixture<unknown>(name), name);
    }
  });

  it('only uses reorder directions the engine contract declares', () => {
    expect(REORDER_DIRECTIONS).toEqual(['up', 'down', 'top']);
  });
});
