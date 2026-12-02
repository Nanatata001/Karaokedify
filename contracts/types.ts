// Karaokedify Shared Contract — Single Source of Truth (Wave 0 Locked)
// Wire format: camelCase JSON across REST and WebSocket.

export type QualityTier = 'instant' | 'webgpu' | 'fast_gpu' | 'studio';
export type EngineQualityTier = 'fast_gpu' | 'studio';
export type StudioVocalMode = 'keep_backing' | 'clean_instrumental';
export type JobStatus = 'queued' | 'downloading' | 'separating' | 'lyrics' | 'ready' | 'failed';
export type ErrorCode =
  | 'INVALID_URL'
  | 'BOT_BLOCKED'
  | 'NETWORK'
  | 'EXTRACTOR_OUTDATED'
  | 'OOM'
  | 'INTERNAL';
export type LyricsSource = 'lrclib' | 'youtube' | 'whisper' | 'none';
export type ReorderDirection = 'up' | 'down' | 'top';
export type PlayerAction = 'play' | 'pause' | 'seek' | 'next' | 'vocalVolume' | 'pitchSemitones';

export interface PingResponse {
  ok: true;
  service: 'karaokedify-engine';
}

export interface EngineCapabilities {
  version: string;
  gpuName: string | null;
  vramMb: number;
  recommendedTier: EngineQualityTier;
  supportedTiers: EngineQualityTier[];
  whisperAvailable: boolean;
  ytdlpVersion: string | null;
  lanUrl: string | null;
  tunnelUrl: string | null;
  gpuWorkerAwake: boolean;
}

export interface SearchResult {
  videoId: string;
  title: string;
  channel: string;
  durationSec: number;
  thumbnailUrl: string;
  url: string;
}

export interface QueueSubmitRequest {
  url: string;
  tier: EngineQualityTier;
  studioVocalMode?: StudioVocalMode;
  ultraOverlap?: boolean;
  singerName?: string;
}

export interface QueueReorderRequest {
  id: string;
  direction: ReorderDirection;
}

export interface StemUrls {
  instrumentalUrl: string;
  vocalsUrl: string;
}

export interface LyricWord {
  start: number;
  end: number;
  text: string;
}

export interface LyricLine {
  start: number;
  end?: number | null;
  text: string;
  words?: LyricWord[];
}

export interface LyricsResponse {
  videoId: string;
  source: LyricsSource;
  offsetSec: number;
  lines: LyricLine[];
}

export interface LyricsOffsetRequest {
  offsetSec: number;
}

export interface QueueItem {
  id: string;
  videoId: string;
  title: string;
  artist?: string | null;
  singerName?: string | null;
  durationSec: number;
  thumbnailUrl?: string | null;
  tier: EngineQualityTier;
  studioVocalMode: StudioVocalMode;
  ultraOverlap: boolean;
  status: JobStatus;
  progress: number;
  statusMessageTh: string;
  errorCode?: ErrorCode | null;
  cacheKey?: string | null;
  stems?: StemUrls | null;
  lyricsSource?: LyricsSource | null;
  lyricsOffsetSec: number;
}

export interface RoomState {
  stateVersion: number;
  serverTimestampMs: number;
  nowPlayingId: string | null;
  isPlaying: boolean;
  positionSec: number;
  countdownSec: number;
  vocalVolume: number;
  pitchSemitones: number;
  queue: QueueItem[];
}

export interface PlayerControlRequest {
  action: PlayerAction;
  value?: number;
}

export interface LibraryEntry {
  videoId: string;
  url: string;
  title: string;
  artist?: string | null;
  thumbnailUrl?: string | null;
  favorite: boolean;
  playCount: number;
  lastPlayedIso: string;
  lyricsOffsetSec: number;
  cachedTiers: string[];
}
