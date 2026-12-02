import { useEffect, useState } from 'react';

/**
 * Samples a playback clock for lyric highlighting. 100 ms is plenty for text
 * and costs far less than a 60 fps rAF loop.
 */
export function usePlaybackClock(
  getPosition: () => number,
  active: boolean,
  intervalMs = 100,
): number {
  const [position, setPosition] = useState(0);

  useEffect(() => {
    setPosition(getPosition());
    if (!active) return;
    const id = setInterval(() => setPosition(getPosition()), intervalMs);
    return () => clearInterval(id);
  }, [active, getPosition, intervalMs]);

  return position;
}
