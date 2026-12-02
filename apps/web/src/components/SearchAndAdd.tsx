import { useState, type DragEvent, type FormEvent } from 'react';
import type { SearchResult } from '../lib/contracts';
import { NOTICE_TH } from '../lib/th';
import { QualityPicker, type QualityChoice } from './QualityPicker';

export interface SearchAndAddProps {
  results: SearchResult[];
  busy?: boolean;
  engineLive: boolean;
  singerName: string;
  quality: QualityChoice;
  onSearch: (query: string) => void;
  onSingerNameChange: (value: string) => void;
  onQualityChange: (value: QualityChoice) => void;
  onEnqueue: (result: SearchResult, quality: QualityChoice) => void;
  onLocalFile: (file: File) => void;
  /** Shown instead of the results grid when the engine is offline. */
  offlineHint?: string;
}

export function SearchAndAdd({
  results,
  busy = false,
  engineLive,
  singerName,
  quality,
  onSearch,
  onSingerNameChange,
  onQualityChange,
  onEnqueue,
  onLocalFile,
  offlineHint = NOTICE_TH.offline,
}: SearchAndAddProps) {
  const [query, setQuery] = useState('');
  const [dragging, setDragging] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSearch(query);
  };

  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) onLocalFile(file);
  };

  return (
    <section className="card search" aria-labelledby="search-heading">
      <h2 id="search-heading" className="card__title">
        เพิ่มเพลง
      </h2>

      <form className="search__form" onSubmit={submit} role="search">
        <label className="sr-only" htmlFor="song-query">
          ค้นหาเพลงบน YouTube
        </label>
        <input
          id="song-query"
          className="input"
          type="search"
          inputMode="search"
          placeholder="พิมพ์ชื่อเพลงหรือศิลปิน…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          autoComplete="off"
        />
        <button className="btn btn--primary" type="submit" disabled={busy || !query.trim()}>
          {busy ? NOTICE_TH.searching : 'ค้นหา'}
        </button>
      </form>

      <label className="field">
        <span className="field__label">ชื่อคนร้อง</span>
        <input
          className="input"
          type="text"
          placeholder="เช่น บีม"
          value={singerName}
          maxLength={24}
          onChange={(event) => onSingerNameChange(event.target.value)}
        />
      </label>

      <QualityPicker value={quality} onChange={onQualityChange} />

      <div
        className={`dropzone${dragging ? ' dropzone--active' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={drop}
      >
        <p>
          ลากไฟล์เสียงมาใส่ที่นี่เพื่อใช้โหมด <strong>ทันที</strong> (ตัดเสียงกลางในเครื่อง)
        </p>
        <label className="btn btn--ghost">
          เลือกไฟล์เสียง
          <input
            type="file"
            accept="audio/*"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) onLocalFile(file);
              event.target.value = '';
            }}
          />
        </label>
      </div>

      {!engineLive && <p className="notice notice--warn">{offlineHint}</p>}

      {results.length > 0 && (
        <ul className="results">
          {results.map((result) => (
            <li key={result.videoId} className="result">
              <img
                className="result__thumb"
                src={result.thumbnailUrl}
                alt=""
                loading="lazy"
                width={96}
                height={54}
              />
              <div className="result__meta">
                <span className="result__title">{result.title}</span>
                <span className="result__sub">
                  {result.channel} · {formatDuration(result.durationSec)}
                </span>
              </div>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => onEnqueue(result, quality)}
                disabled={busy}
              >
                เพิ่มเข้าคิว
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.floor(totalSeconds % 60);
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
