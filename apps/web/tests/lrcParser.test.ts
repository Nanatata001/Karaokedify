import { describe, expect, it } from 'vitest';
import {
  clampOffset,
  findLineIndex,
  findWordIndex,
  lineProgress,
  LYRICS_OFFSET_LIMIT_SEC,
  parseLrc,
} from '../src/lib/lrcParser';

const THAI_LRC = [
  '[ar:ศิลปินตัวอย่าง]',
  '[ti:ตัวอย่างเพลงไทย]',
  '[00:01.00]สวัสดีครับ',
  '[00:05.50]วันนี้เรามาร้องเพลงกัน',
  '[00:10.25]พร้อมไหม',
].join('\n');

describe('parseLrc', () => {
  it('parses Thai lines, metadata and timestamps in seconds', () => {
    const result = parseLrc(THAI_LRC);

    expect(result.meta.ar).toBe('ศิลปินตัวอย่าง');
    expect(result.meta.ti).toBe('ตัวอย่างเพลงไทย');
    expect(result.lines).toHaveLength(3);
    expect(result.lines[0].start).toBeCloseTo(1, 5);
    expect(result.lines[0].text).toBe('สวัสดีครับ');
    expect(result.lines[1].start).toBeCloseTo(5.5, 5);
    expect(result.lines[2].start).toBeCloseTo(10.25, 5);
  });

  it('derives each line end from the next line start', () => {
    const { lines } = parseLrc(THAI_LRC);
    expect(lines[0].end).toBeCloseTo(5.5, 5);
    expect(lines[1].end).toBeCloseTo(10.25, 5);
    expect(lines[2].end).toBeGreaterThan(lines[2].start);
  });

  it('supports multiple timestamps on one line', () => {
    const { lines } = parseLrc('[00:03.00][00:09.00]ท่อนฮุค');
    expect(lines).toHaveLength(2);
    expect(lines.map((line) => line.start)).toEqual([3, 9]);
    expect(lines.every((line) => line.text === 'ท่อนฮุค')).toBe(true);
  });

  it('parses word-level timestamps and keeps them sorted', () => {
    const { lines } = parseLrc('[00:02.00]<00:02.00>สวัสดี <00:02.80>ชาว<00:03.20>โลก');
    const words = lines[0].words;

    expect(words).toBeDefined();
    expect(words).toHaveLength(3);
    expect(words?.[0].text.trim()).toBe('สวัสดี');
    expect(words?.[1].start).toBeCloseTo(2.8, 5);
    expect(words?.[2].start).toBeCloseTo(3.2, 5);
    expect(lines[0].text).toBe('สวัสดี ชาวโลก');
    for (let i = 1; i < (words?.length ?? 0); i += 1) {
      expect(words![i].start).toBeGreaterThanOrEqual(words![i - 1].start);
    }
  });

  it('applies a positive offset by showing lyrics later', () => {
    const { lines } = parseLrc(THAI_LRC, 0.5);
    expect(lines[0].start).toBeCloseTo(1.5, 5);
  });

  it('applies a negative offset by showing lyrics earlier', () => {
    const { lines } = parseLrc(THAI_LRC, -0.5);
    expect(lines[0].start).toBeCloseTo(0.5, 5);
  });

  it('clamps the caller offset to ±0.5 s', () => {
    expect(clampOffset(2)).toBe(LYRICS_OFFSET_LIMIT_SEC);
    expect(clampOffset(-9)).toBe(-LYRICS_OFFSET_LIMIT_SEC);
    expect(clampOffset(Number.NaN)).toBe(0);
    expect(parseLrc(THAI_LRC, 4).appliedOffsetSec).toBe(0.5);
  });

  it('adds the file [offset:ms] header to the caller offset', () => {
    const { lines, fileOffsetSec } = parseLrc('[offset:500]\n[00:01.00]ทดสอบ', 0);
    expect(fileOffsetSec).toBe(0.5);
    expect(lines[0].start).toBeCloseTo(1.5, 5);
  });

  it('offsets word timestamps together with their line', () => {
    const { lines } = parseLrc('[00:02.00]<00:02.00>ก <00:02.50>ข', 0.5);
    expect(lines[0].start).toBeCloseTo(2.5, 5);
    expect(lines[0].words?.[0].start).toBeCloseTo(2.5, 5);
    expect(lines[0].words?.[1].start).toBeCloseTo(3, 5);
  });

  it('ignores blanks, junk lines and empty text', () => {
    const { lines } = parseLrc('\n\nไม่ใช่เนื้อเพลง\n[00:01.00]\n[00:02.00]จริง\n');
    expect(lines).toHaveLength(1);
    expect(lines[0].text).toBe('จริง');
  });

  it('handles CRLF, BOM and duplicate timestamps', () => {
    const raw = '\uFEFF[00:01.00]ซ้ำ\r\n[00:01.00]ซ้ำ\r\n[00:03.00]ใหม่\r\n';
    const { lines } = parseLrc(raw);
    expect(lines).toHaveLength(2);
    expect(lines[1].text).toBe('ใหม่');
  });

  it('returns an empty result for empty input', () => {
    expect(parseLrc('')).toEqual({ lines: [], meta: {}, fileOffsetSec: 0, appliedOffsetSec: 0 });
  });
});

describe('lyric lookups', () => {
  const { lines } = parseLrc(THAI_LRC);

  it('finds the active line with a binary search', () => {
    expect(findLineIndex(lines, -1)).toBe(-1);
    expect(findLineIndex(lines, 0.9)).toBe(-1);
    expect(findLineIndex(lines, 1)).toBe(0);
    expect(findLineIndex(lines, 6)).toBe(1);
    expect(findLineIndex(lines, 999)).toBe(2);
  });

  it('finds the active word inside a line', () => {
    const { lines: wordLines } = parseLrc('[00:02.00]<00:02.00>ก <00:02.50>ข <00:03.00>ค');
    const line = wordLines[0];
    expect(findWordIndex(line, 1.9)).toBe(-1);
    expect(findWordIndex(line, 2.1)).toBe(0);
    expect(findWordIndex(line, 2.6)).toBe(1);
    expect(findWordIndex(line, 3.4)).toBe(2);
    expect(findWordIndex(undefined, 2)).toBe(-1);
  });

  it('reports line progress between 0 and 1', () => {
    expect(lineProgress(lines[0], 1)).toBe(0);
    expect(lineProgress(lines[0], 3.25)).toBeCloseTo(0.5, 2);
    expect(lineProgress(lines[0], 99)).toBe(1);
    expect(lineProgress(undefined, 1)).toBe(0);
  });
});
