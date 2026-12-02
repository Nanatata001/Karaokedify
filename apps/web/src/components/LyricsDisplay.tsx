import type { LyricLine } from '../lib/contracts';
import { clampOffset, findLineIndex, findWordIndex, lineProgress } from '../lib/lrcParser';

export interface LyricsDisplayProps {
  lines: LyricLine[];
  positionSec: number;
  offsetSec: number;
  variant?: 'studio' | 'tv';
  onOffsetChange?: (next: number) => void;
  emptyHint?: string;
}

export function LyricsDisplay({
  lines,
  positionSec,
  offsetSec,
  variant = 'studio',
  onOffsetChange,
  emptyHint = 'ยังไม่มีเนื้อเพลงซิงก์สำหรับเพลงนี้',
}: LyricsDisplayProps) {
  const adjusted = positionSec - offsetSec;
  const index = findLineIndex(lines, adjusted);
  const prev = index > 0 ? lines[index - 1] : undefined;
  const current = index >= 0 ? lines[index] : undefined;
  const next = index + 1 < lines.length ? lines[index + 1] : undefined;
  const after = index + 2 < lines.length ? lines[index + 2] : undefined;
  const activeWord = findWordIndex(current, adjusted);
  const progress = lineProgress(current, adjusted);

  const nudge = (delta: number) => {
    if (!onOffsetChange) return;
    onOffsetChange(clampOffset(Number((offsetSec + delta).toFixed(2))));
  };

  return (
    <section className={`lyrics lyrics--${variant}`} aria-live="off" aria-label="เนื้อเพลง">
      <div className="lyrics__stack">
        {current ? (
          <>
            {prev && <p className="lyrics__line lyrics__line--prev">{prev.text}</p>}

            <p className="lyrics__line lyrics__line--current">
              {current.words?.length
                ? current.words.map((word, wordIndex) => (
                    <span
                      key={`${word.start}-${wordIndex}`}
                      className={`lyrics__word${
                        wordIndex < activeWord ? ' lyrics__word--sung' : ''
                      }${wordIndex === activeWord ? ' lyrics__word--active' : ''}`}
                    >
                      {word.text}
                    </span>
                  ))
                : current.text}
            </p>

            {variant === 'studio' && (
              <div className="lyrics__bar" aria-hidden="true">
                <span style={{ width: `${Math.round(progress * 100)}%` }} />
              </div>
            )}

            {next && <p className="lyrics__line lyrics__line--next">{next.text}</p>}
            {after && <p className="lyrics__line lyrics__line--after">{after.text}</p>}
          </>
        ) : (
          <p className="lyrics__line lyrics__line--next">{emptyHint}</p>
        )}
      </div>

      {onOffsetChange && (
        <div className="lyrics__toolbar">
          <span className="lyrics__toolbar-label">เลื่อนเวลาเนื้อเพลง</span>
          <div className="lyrics__offset-group">
            <button type="button" className="btn btn--ghost btn--sm tabular" onClick={() => nudge(-1)}>
              −1 วิ
            </button>
            <button type="button" className="btn btn--ghost btn--sm tabular" onClick={() => nudge(-0.1)}>
              −0.1
            </button>
            <output className="lyrics__offset-val">
              {offsetSec > 0 ? '+' : ''}
              {offsetSec.toFixed(1)} วิ
            </output>
            <button type="button" className="btn btn--ghost btn--sm tabular" onClick={() => nudge(0.1)}>
              +0.1
            </button>
            <button type="button" className="btn btn--ghost btn--sm tabular" onClick={() => nudge(1)}>
              +1 วิ
            </button>
            {offsetSec !== 0 && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => onOffsetChange(0)}>
                รีเซ็ต
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
