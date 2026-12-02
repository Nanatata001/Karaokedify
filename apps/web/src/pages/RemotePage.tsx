import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { EngineChip } from '../components/EngineChip';
import { LyricsDisplay } from '../components/LyricsDisplay';
import { QueuePanel } from '../components/QueuePanel';
import { SearchAndAdd } from '../components/SearchAndAdd';
import type { QualityChoice } from '../components/QualityPicker';
import type { SearchResult } from '../lib/contracts';
import {
  bootstrapRoom,
  controlPlayer,
  currentItem,
  enqueueSong,
  ensureLyrics,
  reorderQueue,
  saveLyricsOffset,
  searchSongs,
  setPitchSemitones,
  setVocalVolume,
  useRoom,
} from '../lib/roomStore';
import { NOTICE_TH } from '../lib/th';

const REMOTE_QUALITY: QualityChoice = {
  tier: 'fast_gpu',
  vocalMode: 'keep_backing',
  ultraOverlap: false,
};

export default function RemotePage() {
  const { room, endpoint, capabilities, lyricsByVideo, searchResults, notice, busy, socketStatus } = useRoom();
  const nowPlaying = currentItem(room);
  const pin = useMemo(
    () => new URLSearchParams(window.location.search).get('pin') ?? '',
    [],
  );

  const [quality, setQuality] = useState<QualityChoice>(REMOTE_QUALITY);
  const [singerName, setSingerName] = useState('');
  const [localNotice, setLocalNotice] = useState<string | null>(null);

  useEffect(() => {
    void bootstrapRoom();
  }, []);

  useEffect(() => {
    if (nowPlaying?.videoId) void ensureLyrics(nowPlaying.videoId);
  }, [nowPlaying?.videoId]);

  const handleEnqueue = async (result: SearchResult, choice: QualityChoice) => {
    if (choice.tier !== 'fast_gpu' && choice.tier !== 'studio') {
      setLocalNotice('จากรีโมทเลือกได้เฉพาะโหมด GPU — ใช้โหมดในเครื่องได้ที่หน้าสตูดิโอ');
      return;
    }
    const ok = await enqueueSong({
      url: result.url,
      tier: choice.tier,
      studioVocalMode: choice.vocalMode,
      ultraOverlap: choice.ultraOverlap,
      ...(singerName.trim() ? { singerName: singerName.trim() } : {}),
    });
    setLocalNotice(ok ? 'เพิ่มเข้าคิวแล้ว' : NOTICE_TH.addFailed);
  };

  const lyrics = nowPlaying ? lyricsByVideo[nowPlaying.videoId] : undefined;

  return (
    <div className="page page--remote">
      <header className="remote__header">
        <div className="brand">
          <span className="brand__mark" aria-hidden="true">
            K
          </span>
          <h1 className="brand__title">
            Karaokedify <small>รีโมท</small>
          </h1>
        </div>
        <div className="remote__header-actions">
          <EngineChip endpoint={endpoint} socketStatus={socketStatus} capabilities={capabilities} />
          <Link className="btn btn--ghost btn--sm" to="/tv">
            จอทีวี
          </Link>
        </div>
      </header>

      {(notice || localNotice) && (
        <p className="notice notice--warn" role="status">
          {localNotice ?? notice}
        </p>
      )}

      {!pin && (
        <p className="notice notice--warn">
          {NOTICE_TH.noPin} — สแกนคิวอาร์โค้ดจากหน้าจอเพื่อเชื่อมต่ออัตโนมัติ
        </p>
      )}

      <main className="remote__main">
        <section className="card remote__now" aria-labelledby="remote-now">
          <h2 id="remote-now" className="card__title">
            กำลังเล่น
          </h2>
          {nowPlaying ? (
            <>
              <p className="now__title">{nowPlaying.title}</p>
              <p className="now__sub">
                {nowPlaying.singerName ? `${nowPlaying.singerName} · ` : ''}
                {nowPlaying.artist ?? 'ไม่ทราบศิลปิน'}
              </p>

              <div className="transport">
                <button type="button" className="btn btn--primary" onClick={() => void controlPlayer('play')}>
                  เล่น
                </button>
                <button type="button" className="btn btn--ghost" onClick={() => void controlPlayer('pause')}>
                  พัก
                </button>
                <button type="button" className="btn btn--ghost" onClick={() => void controlPlayer('next')}>
                  เพลงถัดไป
                </button>
              </div>

              <label className="field">
                <span className="field__label">
                  ระดับเสียงร้อง{' '}
                  <span className="field__value">{Math.round(room.vocalVolume * 100)}%</span>
                </span>
                <input
                  className="slider"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={room.vocalVolume}
                  onChange={(event) => setVocalVolume(Number(event.target.value))}
                />
              </label>

              <label className="field">
                <span className="field__label">
                  คีย์เพลง{' '}
                  <span className="field__value">
                    {room.pitchSemitones > 0 ? '+' : ''}
                    {room.pitchSemitones.toFixed(1)} ครึ่งเสียง
                  </span>
                </span>
                <input
                  className="slider"
                  type="range"
                  min={-6}
                  max={6}
                  step={0.5}
                  value={room.pitchSemitones}
                  onChange={(event) => setPitchSemitones(Number(event.target.value))}
                />
              </label>

              <LyricsDisplay
                lines={lyrics?.lines ?? []}
                positionSec={room.positionSec}
                offsetSec={nowPlaying.lyricsOffsetSec}
                onOffsetChange={(next) => void saveLyricsOffset(nowPlaying.videoId, next)}
              />
            </>
          ) : (
            <p className="notice">{NOTICE_TH.emptyQueue}</p>
          )}
        </section>

        <SearchAndAdd
          results={searchResults}
          busy={busy}
          engineLive={endpoint?.mode !== 'offline'}
          singerName={singerName}
          quality={quality}
          onSearch={(query) => void searchSongs(query)}
          onSingerNameChange={setSingerName}
          onQualityChange={setQuality}
          onEnqueue={(result, choice) => void handleEnqueue(result, choice)}
          onLocalFile={() => setLocalNotice('อัปโหลดไฟล์ได้จากหน้าสตูดิโอเท่านั้น')}
        />

        <section className="card" aria-labelledby="remote-queue">
          <h2 id="remote-queue" className="card__title">
            คิวเพลง
          </h2>
          <QueuePanel
            items={room.queue}
            nowPlayingId={room.nowPlayingId}
            onReorder={(id, direction) => void reorderQueue(id, direction)}
          />
        </section>
      </main>
    </div>
  );
}
