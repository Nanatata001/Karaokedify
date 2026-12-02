import type { QueueItem, ReorderDirection } from '../lib/contracts';
import { ENGINE_TIER_LABEL_TH, ERROR_LABEL_TH, NOTICE_TH, STATUS_LABEL_TH } from '../lib/th';
import { formatDuration } from './SearchAndAdd';

export interface QueuePanelProps {
  items: QueueItem[];
  nowPlayingId: string | null;
  onReorder?: (id: string, direction: ReorderDirection) => void;
  emptyText?: string;
}

const ACTIVE_STATUSES = new Set<QueueItem['status']>(['downloading', 'separating', 'lyrics']);

export function QueuePanel({
  items,
  nowPlayingId,
  onReorder,
  emptyText = NOTICE_TH.emptyQueue,
}: QueuePanelProps) {
  if (items.length === 0) {
    return <p className="notice">{emptyText}</p>;
  }

  return (
    <ul className="queue">
      {items.map((item, index) => {
        const active = item.id === nowPlayingId;
        const statusText = item.statusMessageTh || STATUS_LABEL_TH[item.status];
        return (
          <li key={item.id} className={`queue__item${active ? ' queue__item--active' : ''}`}>
            <span className="queue__index" aria-hidden="true">
              {active ? '▶' : index + 1}
            </span>

            {item.thumbnailUrl ? (
              <img className="queue__thumb" src={item.thumbnailUrl} alt="" loading="lazy" width={64} height={36} />
            ) : (
              <span className="queue__thumb queue__thumb--empty" aria-hidden="true" />
            )}

            <div className="queue__meta">
              <span className="queue__title">{item.title}</span>
              <span className="queue__sub">
                {item.singerName ? `${item.singerName} · ` : ''}
                {item.artist ?? 'ไม่ทราบศิลปิน'} · {formatDuration(item.durationSec)} ·{' '}
                {ENGINE_TIER_LABEL_TH[item.tier]}
              </span>
              <span className={`chip chip--${item.status}`}>
                {statusText}
                {ACTIVE_STATUSES.has(item.status) ? ` ${Math.round(item.progress)}%` : ''}
              </span>
              {ACTIVE_STATUSES.has(item.status) && (
                <div className="progress" aria-hidden="true">
                  <span style={{ width: `${Math.min(100, Math.max(0, item.progress))}%` }} />
                </div>
              )}
              {item.status === 'failed' && item.errorCode && (
                <span className="queue__error">{ERROR_LABEL_TH[item.errorCode]}</span>
              )}
            </div>

            {onReorder && (
              <div className="queue__actions">
                <button
                  type="button"
                  className="btn btn--icon"
                  aria-label={`เลื่อน ${item.title} ขึ้น`}
                  onClick={() => onReorder(item.id, 'up')}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="btn btn--icon"
                  aria-label={`เลื่อน ${item.title} ลง`}
                  onClick={() => onReorder(item.id, 'down')}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="btn btn--icon"
                  aria-label={`ย้าย ${item.title} ไปบนสุด`}
                  onClick={() => onReorder(item.id, 'top')}
                >
                  ⤒
                </button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
