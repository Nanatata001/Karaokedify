import { describe, expect, it } from 'vitest';
import { computeDriftSec, DRIFT_THRESHOLD_SEC, needsResync, planSync } from '../src/lib/ytSync';

describe('ytSync drift detection', () => {
  it('reports positive drift when the video leads the audio', () => {
    expect(computeDriftSec(10, 9.5)).toBeCloseTo(0.5, 5);
    expect(computeDriftSec(9.5, 10)).toBeCloseTo(-0.5, 5);
    expect(computeDriftSec(4, 4)).toBe(0);
  });

  it('uses a 0.15 s threshold, strictly greater', () => {
    expect(DRIFT_THRESHOLD_SEC).toBe(0.15);
    expect(needsResync(0.15)).toBe(false);
    expect(needsResync(-0.15)).toBe(false);
    expect(needsResync(0.151)).toBe(true);
    expect(needsResync(-0.4)).toBe(true);
    expect(needsResync(Number.NaN)).toBe(false);
  });

  it('honours a custom threshold', () => {
    expect(needsResync(0.2, 0.25)).toBe(false);
    expect(needsResync(0.3, 0.25)).toBe(true);
  });
});

describe('planSync', () => {
  it('does nothing while the two clocks agree', () => {
    const action = planSync(12, 11.95);
    expect(action.type).toBe('ok');
    if (action.type === 'ok') expect(action.driftSec).toBeCloseTo(0.05, 5);
  });

  it('seeks the audio to the video by default', () => {
    const action = planSync(20, 19.4);
    expect(action.type).toBe('seek-audio');
    if (action.type === 'seek-audio') {
      expect(action.targetSec).toBe(20);
      expect(action.driftSec).toBeCloseTo(0.6, 5);
    }
  });

  it('seeks the video when audio is the preferred master', () => {
    const action = planSync(20, 19.4, { prefer: 'audio' });
    expect(action.type).toBe('seek-video');
    if (action.type === 'seek-video') {
      expect(action.targetSec).toBe(19.4);
    }
  });

  it('resyncs in both directions', () => {
    expect(planSync(19.4, 20).type).toBe('seek-audio');
    expect(planSync(19.4, 20, { prefer: 'audio' }).type).toBe('seek-video');
  });

  it('treats non-finite clocks as in sync instead of thrashing', () => {
    expect(planSync(Number.NaN, 5)).toEqual({ type: 'ok', driftSec: 0 });
    expect(planSync(5, Number.POSITIVE_INFINITY)).toEqual({ type: 'ok', driftSec: 0 });
  });
});
