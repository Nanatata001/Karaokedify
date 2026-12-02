// Re-export of the shared wire contract (`contracts/types.ts`).
// Type-only: nothing from the contract folder is bundled at runtime, so the
// Python engine and this SPA stay in lockstep from one source of truth.
export type {
  EngineCapabilities,
  EngineQualityTier,
  ErrorCode,
  JobStatus,
  LibraryEntry,
  LyricLine,
  LyricWord,
  LyricsOffsetRequest,
  LyricsResponse,
  LyricsSource,
  PingResponse,
  PlayerAction,
  PlayerControlRequest,
  QualityTier,
  QueueItem,
  QueueReorderRequest,
  QueueSubmitRequest,
  ReorderDirection,
  RoomState,
  SearchResult,
  StemUrls,
  StudioVocalMode,
} from '../../../../contracts/types';
