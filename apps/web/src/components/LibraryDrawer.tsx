import { useEffect } from 'react';
import type { LibraryEntry } from '../lib/contracts';

export interface LibraryDrawerProps {
  open: boolean;
  entries: LibraryEntry[];
  onClose: () => void;
  onPick: (entry: LibraryEntry) => void;
  onRefresh?: () => void;
}

export function LibraryDrawer({ open, entries, onClose, onPick, onRefresh }: LibraryDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="drawer" role="dialog" aria-modal="true" aria-label="คลังเพลงของฉัน">
      <button type="button" className="drawer__backdrop" aria-label="ปิดคลังเพลง" onClick={onClose} />
      <div className="drawer__panel">
        <header className="drawer__header">
          <h2 className="card__title">คลังเพลง</h2>
          <div className="drawer__header-actions">
            {onRefresh && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={onRefresh}>
                รีเฟรช
              </button>
            )}
            <button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>
              ปิด
            </button>
          </div>
        </header>

        {entries.length === 0 ? (
          <p className="notice">ยังไม่มีเพลงที่เคยร้อง</p>
        ) : (
          <ul className="library">
            {entries.map((entry) => (
              <li key={entry.videoId} className="library__item">
                {entry.thumbnailUrl ? (
                  <img className="library__thumb" src={entry.thumbnailUrl} alt="" loading="lazy" width={64} height={36} />
                ) : (
                  <span className="library__thumb library__thumb--empty" aria-hidden="true" />
                )}
                <div className="library__meta">
                  <span className="library__title">{entry.title}</span>
                  <span className="library__sub">
                    {entry.artist ?? 'ไม่ทราบศิลปิน'} · ร้องแล้ว {entry.playCount} ครั้ง
                    {entry.favorite ? ' · ♥' : ''}
                  </span>
                </div>
                <button type="button" className="btn btn--primary btn--sm" onClick={() => onPick(entry)}>
                  ร้องอีกครั้ง
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
