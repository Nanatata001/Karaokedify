import { useEffect, useState, type FormEvent } from 'react';
import { ConnectionPopover } from '../components/ConnectionPopover';
import {
  BrandMark,
  IconClose,
  IconMinus,
  IconPause,
  IconPlay,
  IconPlus,
  IconQueue,
  IconSearch,
  IconSkipNext,
  IconSliders,
} from '../components/Icons';
import { LyricsDisplay } from '../components/LyricsDisplay';
import { QualityPicker, type QualityChoice } from '../components/QualityPicker';
import { QueuePanel } from '../components/QueuePanel';
import { SearchResultsList } from '../components/SearchAndAdd';
import type { SearchResult } from '../lib/contracts';
import {
  bootstrapRoom,
  clearSearchResults,
  controlPlayer,
  currentItem,
  enqueueSong,
  ensureLyrics,
  reorderQueue,
  saveLyricsOffset,
  searchSongs,
  setNotice,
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

const SINGER_STORAGE_KEY = 'karaokedify.singerName';
type RemoteTab = 'search' | 'queue' | 'control';

export default function RemotePage() {
  const { room, endpoint, capabilities, lyricsByVideo, searchResults, notice, busy, socketStatus } = useRoom();
  const nowPlaying = currentItem(room);
  const engineLive = endpoint?.mode !== 'offline' && endpoint !== null;

  const [tab, setTab] = useState<RemoteTab>('search');
  const [query, setQuery] = useState('');
  const [quality, setQuality] = useState<QualityChoice>(REMOTE_QUALITY);
  const [showQuality, setShowQuality] = useState(false);
  const [singerName, setSingerName] = useState(() => {
    try {
      return localStorage.getItem(SINGER_STORAGE_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [localNotice, setLocalNotice] = useState<string | null>(null);

  useEffect(() => {
    void bootstrapRoom();
  }, []);

  useEffect(() => {
    if (nowPlaying?.videoId) void ensureLyrics(nowPlaying.videoId);
  }, [nowPlaying?.videoId]);

  useEffect(() => {
    try {
      if (singerName.trim()) localStorage.setItem(SINGER_STORAGE_KEY, singerName.trim());
    } catch {
      /* ignore */
    }
  }, [singerName]);

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    if (!engineLive) {
      setLocalNotice('ยังไม่ได้เชื่อมต่อเอนจิน — แตะปุ่มสถานะด้านขวาบนเพื่อใส่ลิงก์หรือรหัส PIN');
      return;
    }
    void searchSongs(query);
  };

  const handleEnqueue = async (result: SearchResult) => {
    const tier = quality.tier === 'studio' ? 'studio' : 'fast_gpu';
    const ok = await enqueueSong({
      url: result.url,
      tier,
      studioVocalMode: quality.vocalMode,
      ultraOverlap: quality.ultraOverlap,
      ...(singerName.trim() ? { singerName: singerName.trim() } : {}),
    });
    if (ok) {
      clearSearchResults();
      setQuery('');
      setLocalNotice(`เพิ่ม "${result.title}" เข้าคิวแล้ว`);
    } else {
      setLocalNotice(NOTICE_TH.addFailed);
    }
  };

  const nudgePitch = (delta: number) => {
    const next = Math.max(-6, Math.min(6, Math.round((room.pitchSemitones + delta) * 2) / 2));
    setPitchSemitones(next);
  };

  const lyrics = nowPlaying ? lyricsByVideo[nowPlaying.videoId] : undefined;
  const activeToast = localNotice ?? notice;

  return (
    <div className="remote-shell">
      <header className="remote-bar">
        <div className="brand">
          <BrandMark size={24} />
          <span className="brand__name">
            Karaokedify <span className="brand__tag">รีโมท</span>
          </span>
        </div>
        <ConnectionPopover endpoint={endpoint} socketStatus={socketStatus} capabilities={capabilities} />
      </header>

      <main className="remote-body">
        {tab === 'search' && (
          <>
            <form className="remote-search-bar" onSubmit={submitSearch} role="search">
              <label className="sr-only" htmlFor="remote-query">
                ค้นหาเพลงบน YouTube
              </label>
              <input
                id="remote-query"
                className="input"
                type="search"
                inputMode="search"
                placeholder="พิมพ์ชื่อเพลงหรือศิลปิน…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                autoComplete="off"
              />
              <button type="submit" className="btn btn--accent" disabled={busy || !query.trim()}>
                <IconSearch size={16} />
                ค้นหา
              </button>
            </form>

            <div className="remote-singer-row">
              <input
                className="input"
                type="text"
                maxLength={24}
                aria-label="ชื่อคนร้อง"
                placeholder="ชื่อคนร้อง (จำไว้ให้ครั้งถัดไป)"
                value={singerName}
                onChange={(e) => setSingerName(e.target.value)}
              />
              <button
                type="button"
                className={`btn btn--outline btn--sm${showQuality ? ' icon-btn--active' : ''}`}
                onClick={() => setShowQuality((v) => !v)}
                aria-expanded={showQuality}
                aria-label="เลือกคุณภาพเสียง"
              >
                <IconSliders size={15} />
                คุณภาพ
              </button>
            </div>

            {showQuality && (
              <div className="remote-control-group">
                <QualityPicker
                  value={quality}
                  onChange={setQuality}
                  supportedTiers={capabilities?.supportedTiers}
                  engineOnly
                />
              </div>
            )}

            {searchResults.length > 0 ? (
              <SearchResultsList results={searchResults} busy={busy} onAdd={(r) => void handleEnqueue(r)} />
            ) : (
              <p className="inline-note">
                {engineLive
                  ? 'พิมพ์ชื่อเพลงแล้วกดค้นหา เพื่อส่งเพลงขึ้นจอทีวีได้ทันที'
                  : 'แตะปุ่มสถานะมุมขวาบนเพื่อกรอกลิงก์ Tunnel และรหัส PIN ของห้องคาราโอเกะ'}
              </p>
            )}
          </>
        )}

        {tab === 'queue' && (
          <QueuePanel
            items={room.queue}
            nowPlayingId={room.nowPlayingId}
            onReorder={(id, direction) => void reorderQueue(id, direction)}
          />
        )}

        {tab === 'control' && (
          <div className="remote-controls-pad">
            {nowPlaying ? (
              <>
                <div className="remote-now-hero">
                  <p className="remote-now-hero__title">{nowPlaying.title}</p>
                  <p className="remote-now-hero__sub">
                    {nowPlaying.singerName ? `ร้องโดย ${nowPlaying.singerName} — ` : ''}
                    {nowPlaying.artist ?? 'YouTube'}
                  </p>
                  <div className="remote-transport">
                    <button
                      type="button"
                      className="play-btn play-btn--lg"
                      onClick={() => void controlPlayer(room.isPlaying ? 'pause' : 'play')}
                      aria-label={room.isPlaying ? 'พักเพลง' : 'เล่นเพลง'}
                    >
                      {room.isPlaying ? <IconPause size={22} /> : <IconPlay size={22} />}
                    </button>
                    <button
                      type="button"
                      className="btn btn--outline btn--lg"
                      onClick={() => void controlPlayer('next')}
                    >
                      <IconSkipNext size={18} />
                      ข้ามเพลง
                    </button>
                  </div>
                </div>

                <div className="remote-control-group">
                  <label className="field">
                    <span className="field__label">
                      ระดับเสียงร้อง <span className="field__value">{Math.round(room.vocalVolume * 100)}%</span>
                    </span>
                    <input
                      className="fader"
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={room.vocalVolume}
                      onChange={(e) => setVocalVolume(Number(e.target.value))}
                    />
                  </label>

                  <div className="remote-row">
                    <span className="field__label">ปรับคีย์เพลง</span>
                    <div className="stepper" role="group" aria-label="ปรับคีย์เพลง">
                      <button
                        type="button"
                        className="stepper__btn"
                        onClick={() => nudgePitch(-0.5)}
                        disabled={room.pitchSemitones <= -6}
                        aria-label="ลดคีย์"
                      >
                        <IconMinus size={15} />
                      </button>
                      <button
                        type="button"
                        className={`stepper__value${room.pitchSemitones !== 0 ? ' stepper__value--shifted' : ''}`}
                        onClick={() => setPitchSemitones(0)}
                      >
                        {room.pitchSemitones === 0
                          ? '0'
                          : `${room.pitchSemitones > 0 ? '+' : ''}${room.pitchSemitones.toFixed(1)}`}
                      </button>
                      <button
                        type="button"
                        className="stepper__btn"
                        onClick={() => nudgePitch(0.5)}
                        disabled={room.pitchSemitones >= 6}
                        aria-label="เพิ่มคีย์"
                      >
                        <IconPlus size={15} />
                      </button>
                    </div>
                  </div>
                </div>

                <LyricsDisplay
                  lines={lyrics?.lines ?? []}
                  positionSec={room.positionSec}
                  offsetSec={nowPlaying.lyricsOffsetSec}
                  onOffsetChange={(next) => void saveLyricsOffset(nowPlaying.videoId, next)}
                />
              </>
            ) : (
              <>
                <div className="remote-now-hero remote-empty-control">
                  <p className="remote-now-hero__title">ยังไม่มีเพลงที่กำลังเล่น</p>
                  <p className="remote-now-hero__sub">
                    เพิ่มเพลงจากหน้าค้นหาเพื่อเปิดใช้งานปุ่มควบคุมเล่นเพลง เสียงร้อง และปรับคีย์
                  </p>
                  <div className="remote-transport">
                    <button type="button" className="play-btn play-btn--lg" disabled aria-label="เล่นเพลง">
                      <IconPlay size={22} />
                    </button>
                    <button type="button" className="btn btn--outline btn--lg" disabled>
                      <IconSkipNext size={18} />
                      ข้ามเพลง
                    </button>
                  </div>
                </div>

                <div className="remote-control-group remote-control-group--disabled" aria-disabled="true">
                  <label className="field">
                    <span className="field__label">
                      ระดับเสียงร้อง <span className="field__value">{Math.round(room.vocalVolume * 100)}%</span>
                    </span>
                    <input
                      className="fader"
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={room.vocalVolume}
                      disabled
                      readOnly
                    />
                  </label>

                  <div className="remote-row">
                    <span className="field__label">ปรับคีย์เพลง</span>
                    <div className="stepper" role="group" aria-label="ปรับคีย์เพลง">
                      <button type="button" className="stepper__btn" disabled aria-label="ลดคีย์">
                        <IconMinus size={15} />
                      </button>
                      <button type="button" className="stepper__value" disabled>
                        0
                      </button>
                      <button type="button" className="stepper__btn" disabled aria-label="เพิ่มคีย์">
                        <IconPlus size={15} />
                      </button>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn btn--accent btn--lg remote-empty-cta"
                  onClick={() => setTab('search')}
                >
                  <IconSearch size={18} />
                  ไปค้นหาเพลง
                </button>
              </>
            )}
          </div>
        )}
      </main>

      {nowPlaying && tab !== 'control' && (
        <div className="remote-mini">
          <div style={{ minWidth: 0 }} onClick={() => setTab('control')}>
            <p className="remote-mini__title">{nowPlaying.title}</p>
            <p className="remote-mini__sub">{nowPlaying.singerName ? `ร้องโดย ${nowPlaying.singerName}` : 'กำลังเล่น'}</p>
          </div>
          <div className="remote-mini__btns">
            <button
              type="button"
              className="icon-btn"
              onClick={() => void controlPlayer(room.isPlaying ? 'pause' : 'play')}
              aria-label={room.isPlaying ? 'พัก' : 'เล่น'}
            >
              {room.isPlaying ? <IconPause size={18} /> : <IconPlay size={18} />}
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => void controlPlayer('next')}
              aria-label="เพลงถัดไป"
            >
              <IconSkipNext size={18} />
            </button>
          </div>
        </div>
      )}

      <nav className="remote-tabs" aria-label="เมนูรีโมท">
        <button
          type="button"
          className={`remote-tab${tab === 'search' ? ' remote-tab--active' : ''}`}
          aria-current={tab === 'search' ? 'page' : undefined}
          onClick={() => setTab('search')}
        >
          <IconSearch size={19} />
          ค้นหา
        </button>
        <button
          type="button"
          className={`remote-tab${tab === 'queue' ? ' remote-tab--active' : ''}`}
          aria-current={tab === 'queue' ? 'page' : undefined}
          onClick={() => setTab('queue')}
        >
          <IconQueue size={19} />
          คิว ({room.queue.length})
        </button>
        <button
          type="button"
          className={`remote-tab${tab === 'control' ? ' remote-tab--active' : ''}`}
          aria-current={tab === 'control' ? 'page' : undefined}
          onClick={() => setTab('control')}
        >
          <IconSliders size={19} />
          ควบคุม
        </button>
      </nav>

      {activeToast && (
        <div className="toast" role="status">
          <span>{activeToast}</span>
          <button
            type="button"
            className="toast__close"
            aria-label="ปิดการแจ้งเตือน"
            onClick={() => {
              setLocalNotice(null);
              setNotice(null);
            }}
          >
            <IconClose size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
