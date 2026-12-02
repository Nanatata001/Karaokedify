import type { SearchResult } from '../lib/contracts';
import { IconPlus } from './Icons';

export function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.floor(totalSeconds % 60);
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export interface SearchResultsListProps {
  results: SearchResult[];
  busy?: boolean;
  onAdd: (result: SearchResult) => void;
}

export function SearchResultsList({ results, busy = false, onAdd }: SearchResultsListProps) {
  if (results.length === 0) return null;
  return (
    <ul className="results">
      {results.map((result) => (
        <li key={result.videoId} className="result">
          <img
            className="result__thumb"
            src={result.thumbnailUrl}
            alt=""
            loading="lazy"
            width={88}
            height={50}
          />
          <div className="result__meta">
            <span className="result__title">{result.title}</span>
            <span className="result__sub">
              {result.channel} ({formatDuration(result.durationSec)})
            </span>
          </div>
          <button
            type="button"
            className="btn btn--accent btn--sm"
            onClick={() => onAdd(result)}
            disabled={busy}
          >
            <IconPlus size={15} />
            เข้าคิว
          </button>
        </li>
      ))}
    </ul>
  );
}
