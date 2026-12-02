// LRC parser: standard LRC, enhanced (word-level) LRC, Thai text, and a
// user offset. Times are seconds (float). Nothing here touches the DOM.
import type { LyricLine, LyricWord } from './contracts';

/** Fallback display duration for the last line when the file declares no end. */
export const LINE_GAP_FALLBACK_SEC = 4;
/** The UI slider is clamped to ±0.5 s (AGENT_BRIEF §6). */
export const LYRICS_OFFSET_LIMIT_SEC = 0.5;
/** Used when the final word of a line has no following timestamp. */
const LAST_WORD_MIN_SEC = 0.2;
const LAST_WORD_PER_CHAR_SEC = 0.09;

const TIMESTAMP_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TIMESTAMP_RE = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
const META_RE = /^\[([a-zA-Z#]+):(.*)\]$/;

export interface LrcParseResult {
  lines: LyricLine[];
  /** `[ar:]`, `[ti:]`, `[by:]` … kept verbatim for the UI. */
  meta: Record<string, string>;
  /** Offset declared inside the file (`[offset:500]` is milliseconds). */
  fileOffsetSec: number;
  /** Offset the caller passed in, after clamping. */
  appliedOffsetSec: number;
}

function toSeconds(minutes: string, seconds: string, fraction?: string): number {
  const base = Number(minutes) * 60 + Number(seconds);
  if (!fraction) return base;
  return base + Number(fraction) / 10 ** fraction.length;
}

/** Positive offset shows lyrics later; negative shows them earlier. */
export function clampOffset(offsetSec: number, limit = LYRICS_OFFSET_LIMIT_SEC): number {
  if (!Number.isFinite(offsetSec)) return 0;
  return Math.min(limit, Math.max(-limit, offsetSec));
}

function parseWords(text: string, lineStart: number): LyricWord[] | undefined {
  const marks: Array<{ time: number; index: number; length: number }> = [];
  WORD_TIMESTAMP_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WORD_TIMESTAMP_RE.exec(text)) !== null) {
    marks.push({
      time: toSeconds(match[1], match[2], match[3]),
      index: match.index,
      length: match[0].length,
    });
  }
  if (marks.length === 0) return undefined;

  const words: LyricWord[] = [];
  const head = text.slice(0, marks[0].index).trim();
  if (head) words.push({ start: lineStart, end: marks[0].time, text: head });

  for (let i = 0; i < marks.length; i += 1) {
    const from = marks[i].index + marks[i].length;
    const to = i + 1 < marks.length ? marks[i + 1].index : text.length;
    const chunk = text.slice(from, to);
    if (!chunk.trim()) continue;
    const start = marks[i].time;
    const end =
      i + 1 < marks.length
        ? marks[i + 1].time
        : start + Math.max(LAST_WORD_MIN_SEC, chunk.trim().length * LAST_WORD_PER_CHAR_SEC);
    words.push({ start, end: Math.max(end, start), text: chunk });
  }

  return words.length > 0 ? words : undefined;
}

function stripWordTags(text: string): string {
  return text.replace(WORD_TIMESTAMP_RE, '').replace(/\s+/g, ' ').trim();
}

/**
 * Parses an LRC document.
 *
 * Supports `[mm:ss.xx]`, `[mm:ss]`, multiple timestamps per line, enhanced
 * word timestamps (`<mm:ss.xx>`), metadata tags, and a `[offset:ms]` header.
 */
export function parseLrc(raw: string, offsetSec = 0): LrcParseResult {
  const meta: Record<string, string> = {};
  const appliedOffsetSec = clampOffset(offsetSec);
  let fileOffsetSec = 0;
  const staged: Array<{ start: number; text: string; words?: LyricWord[] }> = [];

  const source = (raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

  for (const rawLine of source.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    const metaMatch = META_RE.exec(line);
    if (metaMatch) {
      const key = metaMatch[1].toLowerCase();
      const value = metaMatch[2].trim();
      if (key === 'offset') {
        const ms = Number(value);
        fileOffsetSec = Number.isFinite(ms) ? ms / 1000 : 0;
        continue;
      }
      if (key !== 'length') meta[key] = value;
      continue;
    }

    TIMESTAMP_RE.lastIndex = 0;
    const stamps: number[] = [];
    let match: RegExpExecArray | null;
    let consumed = 0;
    while ((match = TIMESTAMP_RE.exec(line)) !== null) {
      if (match.index !== consumed) break; // timestamps must lead the line
      stamps.push(toSeconds(match[1], match[2], match[3]));
      consumed = match.index + match[0].length;
    }
    if (stamps.length === 0) continue;

    const body = line.slice(consumed);
    const text = stripWordTags(body);
    if (!text) continue;

    for (const stamp of stamps) {
      staged.push({ start: stamp, text, words: parseWords(body, stamp) });
    }
  }

  const shift = appliedOffsetSec + fileOffsetSec;
  staged.sort((a, b) => a.start - b.start);

  const lines: LyricLine[] = [];
  let previousKey = '';
  for (const entry of staged) {
    const key = `${entry.start.toFixed(3)}|${entry.text}`;
    if (key === previousKey) continue; // duplicate timestamp + text
    previousKey = key;

    const start = entry.start + shift;
    const words = entry.words?.map((word) => ({
      start: word.start + shift,
      end: word.end + shift,
      text: word.text,
    }));
    lines.push({ start, end: null, text: entry.text, ...(words ? { words } : {}) });
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const next = lines[i + 1];
    const lastWordEnd = line.words?.length ? line.words[line.words.length - 1].end : null;
    const fallbackEnd =
      lastWordEnd ?? line.start + (line.words?.length ? LAST_WORD_MIN_SEC : LINE_GAP_FALLBACK_SEC);
    const end = next ? next.start : fallbackEnd;
    line.end = end > line.start ? end : fallbackEnd;
    if (line.words?.length) {
      const lastWord = line.words[line.words.length - 1];
      if (lastWord.end > line.end) lastWord.end = line.end;
    }
  }

  return { lines, meta, fileOffsetSec, appliedOffsetSec };
}

/** Index of the last line whose start is <= positionSec, or -1. */
export function findLineIndex(lines: readonly LyricLine[], positionSec: number): number {
  if (!Number.isFinite(positionSec) || lines.length === 0) return -1;
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].start <= positionSec) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}

/** Index of the word currently being sung inside a line, or -1. */
export function findWordIndex(line: LyricLine | undefined, positionSec: number): number {
  const words = line?.words;
  if (!words?.length || !Number.isFinite(positionSec)) return -1;
  let found = -1;
  for (let i = 0; i < words.length; i += 1) {
    if (words[i].start <= positionSec) found = i;
    else break;
  }
  return found;
}

/** 0..1 progress through a line, used by the TV progress underline. */
export function lineProgress(line: LyricLine | undefined, positionSec: number): number {
  if (!line) return 0;
  const end = line.end ?? line.start + LINE_GAP_FALLBACK_SEC;
  const span = end - line.start;
  if (span <= 0) return 0;
  return Math.min(1, Math.max(0, (positionSec - line.start) / span));
}
