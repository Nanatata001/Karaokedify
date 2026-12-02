import { useEffect } from 'react';
import type { LibraryEntry } from '../lib/contracts';
import { IconClose, IconRefresh } from './Icons';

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
          <h2 className="drawer__title">คลังเพลงที่เคยร้อง</h2>
          <div style={{ display: 'flex', gap: 4 }}>
            {onRefresh && (
              <button type="button" className="icon-btn" aria-label="รีเฟรชคลังเพลง" onClick={onRefresh}>
                <IconRefresh size={16} />
              </button>
            )}
            <button type="button" className="icon-btn" aria-label="ปิด" onClick={onClose}>
              <IconClose size={16} />
            </button>
          </div>
        </header>

        {entries.length === 0 ? (
          <p className="inline-note">ยังไม่มีประวัติเพลงในเครื่อง — เพลงที่แยกเสียงแล้วจะบันทึกไว้ร้องซ้ำทันทีที่นี่</p>
        ) : (
          <ul className="library">
            {entries.map((entry) => (
              <li key={entry.videoId} className="library__item">
                {entry.thumbnailUrl ? (
                  <img className="library__thumb" src={entry.thumbnailUrl} alt="" loading="lazy" width={60} height={34} />
                ) : (
                  <span className="library__thumb" aria-hidden="true" />
                )}
                <div className="library__meta">
                  <span className="library__title">{entry.title}</span>
                  <span className="library__sub">
                    {entry.artist ?? 'ไม่ทราบศิลปิน'} (ร้องแล้ว {entry.playCount} ครั้ง)
                  </span>
                </div>
                <button type="button" className="btn btn--outline btn--sm" onClick={() => onPick(entry)}>
                  ร้องซ้ำ
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
