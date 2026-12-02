import type { LyricLine } from '../lib/contracts';
import { clampOffset, findLineIndex, findWordIndex, lineProgress, LYRICS_OFFSET_LIMIT_SEC } from '../lib/lrcParser';

export interface LyricsDisplayProps {
  lines: LyricLine[];
  positionSec: number;
  offsetSec: number;
  variant?: 'studio' | 'tv';
  onOffsetChange?: (next: number) => void;
  emptyHint?: string;
}

const OFFSET_STEP_SEC = 0.1;

export function LyricsDisplay({
  lines,
  positionSec,
  offsetSec,
  variant = 'studio',
  onOffsetChange,
  emptyHint = 'ยังไม่มีเนื้อเพลงสำหรับเพลงนี้',
}: LyricsDisplayProps) {
  // Positive offset = lyrics appear later, so we look "back" in time.
  const adjusted = positionSec - offsetSec;
  const index = findLineIndex(lines, adjusted);
  const current = index >= 0 ? lines[index] : undefined;
  const next = index + 1 < lines.length ? lines[index + 1] : undefined;
  const activeWord = findWordIndex(current, adjusted);
  const progress = lineProgress(current, adjusted);

  const nudge = (delta: number) => {
    if (!onOffsetChange) return;
    onOffsetChange(clampOffset(Number((offsetSec + delta).toFixed(2))));
  };

  return (
    <section className={`lyrics lyrics--${variant}`} aria-live="off" aria-label="เนื้อเพลง">
      {current ? (
        <>
          <p className="lyrics__line lyrics__line--current">
            {current.words?.length
              ? current.words.map((word, wordIndex) => (
                  <span
                    key={`${word.start}-${wordIndex}`}
                    className={`lyrics__word${
                      wordIndex <= activeWord ? ' lyrics__word--sung' : ''
                    }${wordIndex === activeWord ? ' lyrics__word--active' : ''}`}
                  >
                    {word.text}
                  </span>
                ))
              : current.text}
          </p>
          <div className="lyrics__progress" aria-hidden="true">
            <span style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
          <p className="lyrics__line lyrics__line--next">{next?.text ?? ''}</p>
        </>
      ) : (
        <p className="lyrics__line lyrics__line--next">{emptyHint}</p>
      )}

      {onOffsetChange && (
        <div className="lyrics__offset">
          <span className="field__label">เลื่อนเนื้อเพลง</span>
          <div className="lyrics__offset-controls">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => nudge(-OFFSET_STEP_SEC)}>
              −0.1 วิ
            </button>
            <output className="lyrics__offset-value">
              {offsetSec > 0 ? '+' : ''}
              {offsetSec.toFixed(1)} วิ
            </output>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => nudge(OFFSET_STEP_SEC)}>
              +0.1 วิ
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => onOffsetChange(0)}>
              รีเซ็ต
            </button>
          </div>
          <span className="field__hint">ปรับได้ ±{LYRICS_OFFSET_LIMIT_SEC.toFixed(1)} วินาที</span>
        </div>
      )}
    </section>
  );
}
