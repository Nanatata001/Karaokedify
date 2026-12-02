// YouTube IFrame <-> Web Audio drift correction.
// The muted MV is the visual master; the audio graph follows it. Any drift
// above 0.15 s triggers one hard resync instead of a slow rate nudge.

export const DRIFT_THRESHOLD_SEC = 0.15;

export type SyncTarget = 'video' | 'audio';

export type SyncAction =
  | { type: 'ok'; driftSec: number }
  | { type: 'seek-audio'; targetSec: number; driftSec: number }
  | { type: 'seek-video'; targetSec: number; driftSec: number };

/** Positive when the video leads the audio. */
export function computeDriftSec(videoSec: number, audioSec: number): number {
  return videoSec - audioSec;
}

/** Strictly greater than the threshold (0.15 s by default). */
export function needsResync(driftSec: number, thresholdSec = DRIFT_THRESHOLD_SEC): boolean {
  if (!Number.isFinite(driftSec)) return false;
  return Math.abs(driftSec) > thresholdSec;
}

export interface PlanSyncOptions {
  thresholdSec?: number;
  /** Which clock wins when the two disagree. Default: the video (MV) wins. */
  prefer?: SyncTarget;
}

/**
 * Decides what to do for one tick. `prefer: 'video'` seeks the audio graph to
 * the MV position (default); `prefer: 'audio'` seeks the MV instead.
 */
export function planSync(
  videoSec: number,
  audioSec: number,
  options: PlanSyncOptions = {},
): SyncAction {
  const thresholdSec = options.thresholdSec ?? DRIFT_THRESHOLD_SEC;
  const prefer = options.prefer ?? 'video';

  if (!Number.isFinite(videoSec) || !Number.isFinite(audioSec)) {
    return { type: 'ok', driftSec: 0 };
  }

  const driftSec = computeDriftSec(videoSec, audioSec);
  if (!needsResync(driftSec, thresholdSec)) return { type: 'ok', driftSec };

  if (prefer === 'audio') {
    return { type: 'seek-video', targetSec: audioSec, driftSec };
  }
  return { type: 'seek-audio', targetSec: videoSec, driftSec };
}
