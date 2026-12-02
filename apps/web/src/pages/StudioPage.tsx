import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { centerCancelChannels } from '../audio/dspWorklet';
import { StemPlayer } from '../audio/stemPlayer';
import { ConnectionPopover } from '../components/ConnectionPopover';
import {
  BrandMark,
  IconClose,
  IconLibrary,
  IconMic,
  IconMinus,
  IconPause,
  IconPlay,
  IconPlus,
  IconQr,
  IconQueue,
  IconSearch,
  IconSkipNext,
  IconSliders,
  IconTv,
  IconUpload,
  IconVocal,
} from '../components/Icons';
import { LibraryDrawer } from '../components/LibraryDrawer';
import { LyricsDisplay } from '../components/LyricsDisplay';
import { MicPanel } from '../components/MicPanel';
import { QrConnect } from '../components/QrConnect';
import { QualityPicker, isEngineTier, type QualityChoice } from '../components/QualityPicker';
import { QueuePanel } from '../components/QueuePanel';
import { SearchResultsList, formatDuration } from '../components/SearchAndAdd';
import type { LibraryEntry, SearchResult } from '../lib/contracts';
import { resolvePin } from '../lib/engineClient';
import {
  bootstrapRoom,
  clearSearchResults,
  controlPlayer,
  currentItem,
  enqueueSong,
  ensureLyrics,
  refreshLibrary,
  reorderQueue,
  saveLyricsOffset,
  searchSongs,
  setNotice,
  setPitchSemitones,
  setVocalVolume,
  useRoom,
} from '../lib/roomStore';
import { NOTICE_TH } from '../lib/th';
import { absoluteUrl, withPin } from '../lib/urls';
import { usePlaybackClock } from '../lib/usePlaybackClock';
import { hasWebGpu } from '../lib/webgpuSupport';

const DEFAULT_QUALITY: QualityChoice = {
  tier: 'studio',
  vocalMode: 'keep_backing',
  ultraOverlap: false,
};

const SINGER_STORAGE_KEY = 'karaokedify.singerName';
const YOUTUBE_URL_RE = /^https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)\//i;

function toAudioBuffer(context: AudioContext, channels: Float32Array[], sampleRate: number): AudioBuffer {
  const length = Math.max(1, channels[0]?.length ?? 0);
  const buffer = context.createBuffer(Math.max(1, channels.length), length, sampleRate);
  channels.forEach((channel, index) => {
    buffer.getChannelData(index).set(channel.subarray(0, length));
  });
  return buffer;
}

export default function StudioPage() {
  const { room, endpoint, capabilities, library, lyricsByVideo, searchResults, notice, busy, socketStatus } =
    useRoom();
  const nowPlaying = currentItem(room);
  const pin = useMemo(() => resolvePin(), [endpoint]);
  const engineLive = endpoint?.mode !== 'offline' && endpoint !== null;

  const [quality, setQuality] = useState<QualityChoice>(DEFAULT_QUALITY);
  const [query, setQuery] = useState('');
  const [singerName, setSingerName] = useState(() => {
    try {
      return localStorage.getItem(SINGER_STORAGE_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [railTab, setRailTab] = useState<'queue' | 'audio'>('queue');
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [localTrackName, setLocalTrackName] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [instantBusy, setInstantBusy] = useState(false);
  const [playerReady, setPlayerReady] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const playerRef = useRef<StemPlayer | null>(null);
  const settingsRef = useRef({ vocalVolume: room.vocalVolume, pitch: room.pitchSemitones });
  settingsRef.current = { vocalVolume: room.vocalVolume, pitch: room.pitchSemitones };

  const getPlayer = useCallback(() => {
    if (!playerRef.current) {
      const player = new StemPlayer();
      player.setVocalVolume(settingsRef.current.vocalVolume);
      player.setPitchSemitones(settingsRef.current.pitch);
      playerRef.current = player;
      setPlayerReady(true);
    }
    return playerRef.current;
  }, []);

  useEffect(() => {
    void bootstrapRoom();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === '/' && document.activeElement?.tagName !== 'INPUT') {
        event.preventDefault();
        searchInputRef.current?.focus();
      } else if (event.key === 'Escape') {
        setQrOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    try {
      if (singerName.trim()) localStorage.setItem(SINGER_STORAGE_KEY, singerName.trim());
    } catch {
      /* ignore */
    }
  }, [singerName]);

  useEffect(() => {
    return () => {
      playerRef.current?.dispose();
      playerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!capabilities) return;
    setQuality((current) => {
      if (!isEngineTier(current.tier)) return current;
      if (capabilities.supportedTiers.includes(current.tier)) return current;
      return { ...current, tier: capabilities.recommendedTier };
    });
  }, [capabilities]);

  const instrumentalUrl = nowPlaying?.stems?.instrumentalUrl ?? null;
  const vocalsUrl = nowPlaying?.stems?.vocalsUrl ?? null;
  const playingId = nowPlaying?.id ?? null;
  const engineBase = endpoint?.baseUrl ?? '';

  useEffect(() => {
    if (!instrumentalUrl || !playingId || !engineBase) return;
    let cancelled = false;
    void (async () => {
      try {
        const player = getPlayer();
        await player.loadFromUrls({
          id: playingId,
          instrumentalUrl: withPin(absoluteUrl(engineBase, instrumentalUrl), pin),
          vocalsUrl: vocalsUrl ? withPin(absoluteUrl(engineBase, vocalsUrl), pin) : null,
        });
        if (cancelled) return;
        setLocalTrackName(null);
        setLocalNotice(null);
        setPlaying(false);
      } catch {
        if (!cancelled) setLocalNotice('โหลดไฟล์เสียงไม่สำเร็จ กรุณาลองใหม่');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [instrumentalUrl, vocalsUrl, playingId, engineBase, pin, getPlayer]);

  useEffect(() => {
    if (nowPlaying?.videoId) void ensureLyrics(nowPlaying.videoId);
  }, [nowPlaying?.videoId]);

  const getPosition = useCallback(() => playerRef.current?.positionSec ?? 0, []);
  const positionSec = usePlaybackClock(getPosition, playing);

  const togglePlay = useCallback(async () => {
    const player = getPlayer();
    if (player.isPlaying) {
      player.pause();
      setPlaying(false);
      if (engineLive) await controlPlayer('pause');
      return;
    }
    if (player.durationSec <= 0) {
      setLocalNotice('ยังไม่มีไฟล์เสียงพร้อมเล่น — เพิ่มเพลงจาก YouTube หรือวางไฟล์เสียงก่อน');
      return;
    }
    await player.play(player.positionSec);
    setPlaying(true);
    if (engineLive) await controlPlayer('play');
  }, [engineLive, getPlayer]);

  const skipNext = useCallback(() => {
    setPlaying(false);
    if (engineLive) void controlPlayer('next');
  }, [engineLive]);

  const handleVocal = (value: number) => {
    setVocalVolume(value);
    playerRef.current?.setVocalVolume(value);
  };

  const nudgePitch = (delta: number) => {
    const next = Math.max(-6, Math.min(6, Math.round((room.pitchSemitones + delta) * 2) / 2));
    setPitchSemitones(next);
    playerRef.current?.setPitchSemitones(next);
  };

  const resetPitch = () => {
    setPitchSemitones(0);
    playerRef.current?.setPitchSemitones(0);
  };

  const submitSearch = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    if (!engineLive) {
      setLocalNotice('ค้นหา YouTube ต้องเชื่อมเอนจินในเครื่อง — กดปุ่มสถานะมุมขวาบนเพื่อเชื่อมต่อ หรือลากไฟล์เพลงลงเวทีได้เลย');
      return;
    }
    if (YOUTUBE_URL_RE.test(trimmed)) {
      const ok = await enqueueSong({
        url: trimmed,
        tier: isEngineTier(quality.tier) ? quality.tier : capabilities?.recommendedTier ?? 'fast_gpu',
        studioVocalMode: quality.vocalMode,
        ultraOverlap: quality.ultraOverlap,
        ...(singerName.trim() ? { singerName: singerName.trim() } : {}),
      });
      if (ok) {
        setQuery('');
        setLocalNotice('เพิ่มเพลงจากลิงก์เข้าคิวแล้ว');
      }
      return;
    }
    await searchSongs(trimmed);
  };

  const handleEnqueue = async (result: SearchResult) => {
    const tier = isEngineTier(quality.tier) ? quality.tier : capabilities?.recommendedTier ?? 'fast_gpu';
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

  const handleLibraryPick = (entry: LibraryEntry) => {
    setLibraryOpen(false);
    void enqueueSong({
      url: entry.url,
      tier: quality.tier === 'studio' ? 'studio' : 'fast_gpu',
      studioVocalMode: quality.vocalMode,
      ultraOverlap: quality.ultraOverlap,
      ...(singerName.trim() ? { singerName: singerName.trim() } : {}),
    });
  };

  const handleLocalFile = async (file: File) => {
    setInstantBusy(true);
    setLocalNotice(null);
    try {
      const player = getPlayer();
      const decoded = await player.context.decodeAudioData(await file.arrayBuffer());
      const left = decoded.getChannelData(0);
      const right = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : left;
      const modelUrl = import.meta.env.VITE_WEBGPU_MODEL_URL;

      if (quality.tier === 'webgpu' && hasWebGpu() && modelUrl) {
        const { separateOnWebGpu } = await import('../audio/webgpuWorker');
        const result = await separateOnWebGpu({
          videoId: `local:${file.name}`,
          channels: [left, right],
          sampleRate: decoded.sampleRate,
          modelUrl,
          onProgress: (done, total) => setLocalNotice(`กำลังแยกเสียง WebGPU ${done}/${total} บล็อก`),
        });
        player.loadBuffers({
          id: `local:${file.name}`,
          instrumental: toAudioBuffer(player.context, result.instrumental, decoded.sampleRate),
          vocals: toAudioBuffer(player.context, result.vocals, decoded.sampleRate),
        });
      } else {
        const cancelled = centerCancelChannels(left, right, decoded.sampleRate);
        player.loadBuffers({
          id: `local:${file.name}`,
          instrumental: toAudioBuffer(player.context, [cancelled.left, cancelled.right], decoded.sampleRate),
          vocals: null,
        });
      }

      setLocalTrackName(file.name.replace(/\.[^.]+$/, ''));
      await player.play(0);
      setPlaying(true);
      setLocalNotice(`กำลังเล่น: ${file.name}`);
    } catch {
      setLocalNotice('เปิดไฟล์เสียงไม่สำเร็จ กรุณาลองไฟล์ MP3, WAV หรือ M4A');
    } finally {
      setInstantBusy(false);
    }
  };

  const onStageDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void handleLocalFile(file);
  };

  const micPlayer = playerReady ? playerRef.current : null;
  const lyrics = nowPlaying ? lyricsByVideo[nowPlaying.videoId] : undefined;
  const activeToast = localNotice ?? notice;
  const totalDuration = nowPlaying?.durationSec ?? playerRef.current?.durationSec ?? 0;

  return (
    <div className="studio-shell">
      <header className="studio-bar">
        <div className="brand">
          <BrandMark size={28} />
          <span className="brand__name">
            Karaokedify <span className="brand__tag">สตูดิโอ</span>
          </span>
        </div>

        <form className="omni-search" onSubmit={(e) => void submitSearch(e)} role="search">
          <IconSearch size={16} className="omni-search__icon" />
          <label className="sr-only" htmlFor="studio-search">
            ค้นหาเพลง YouTube หรือวางลิงก์
          </label>
          <input
            ref={searchInputRef}
            id="studio-search"
            className="omni-search__input"
            type="search"
            placeholder="ค้นหาเพลง YouTube หรือวางลิงก์… (กด /)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
          />
          <button type="submit" className="omni-search__btn" disabled={busy || !query.trim()}>
            {YOUTUBE_URL_RE.test(query.trim()) ? 'เข้าคิว' : 'ค้นหา'}
          </button>
        </form>

        <div className="studio-bar__actions">
          <ConnectionPopover endpoint={endpoint} socketStatus={socketStatus} capabilities={capabilities} />
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => setLibraryOpen(true)}
            aria-label="เปิดคลังเพลงที่เคยร้อง"
            title="คลังเพลงที่เคยร้อง"
          >
            <IconLibrary size={16} />
            <span className="btn__label">คลังเพลง</span>
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => setQrOpen(true)}
            aria-label="เปิดคิวอาร์โค้ดเชื่อมต่อรีโมทมือถือ"
            title="สแกน QR ใช้มือถือเป็นรีโมท"
          >
            <IconQr size={16} />
            <span className="btn__label">รีโมท</span>
          </button>
          <Link className="btn btn--outline btn--sm" to="/tv" aria-label="เปิดจอทีวี" title="เปิดจอทีวี">
            <IconTv size={16} />
            <span className="btn__label">จอทีวี</span>
          </Link>
        </div>
      </header>

      <div className="studio-body">
        <main
          className={`stage${dragging ? ' stage--drag' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onStageDrop}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void handleLocalFile(file);
              event.target.value = '';
            }}
          />

          {searchResults.length > 0 && (
            <section className="search-sheet" aria-label="ผลการค้นหา YouTube">
              <div className="search-sheet__head">
                <span className="section-block__title">ผลการค้นหา ({searchResults.length})</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <label className="search-sheet__singer">
                    <span>คนร้อง</span>
                    <input
                      className="input"
                      type="text"
                      maxLength={24}
                      placeholder="ชื่อของคุณ"
                      value={singerName}
                      onChange={(e) => setSingerName(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="ปิดผลการค้นหา"
                    onClick={clearSearchResults}
                  >
                    <IconClose size={16} />
                  </button>
                </div>
              </div>
              <SearchResultsList results={searchResults} busy={busy} onAdd={(r) => void handleEnqueue(r)} />
            </section>
          )}

          {nowPlaying ? (
            <div className="stage-active">
              <div className="stage-hero">
                <div className="stage-media">
                  <iframe
                    className="stage-media__iframe"
                    src={`https://www.youtube.com/embed/${nowPlaying.videoId}?autoplay=0&mute=1&controls=0&modestbranding=1&rel=0&playsinline=1`}
                    title={nowPlaying.title}
                    allow="autoplay; encrypted-media"
                    referrerPolicy="strict-origin-when-cross-origin"
                  />
                  <div className="stage-media__meta">
                    <div>
                      <h1 className="stage-media__title">{nowPlaying.title}</h1>
                      <p className="stage-media__sub">
                        {nowPlaying.singerName ? `ร้องโดย ${nowPlaying.singerName} — ` : ''}
                        {nowPlaying.artist ?? 'YouTube'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <LyricsDisplay
                lines={lyrics?.lines ?? []}
                positionSec={positionSec}
                offsetSec={nowPlaying.lyricsOffsetSec}
                onOffsetChange={(next) => void saveLyricsOffset(nowPlaying.videoId, next)}
              />
            </div>
          ) : localTrackName ? (
            <div className="stage-active">
              <div className="stage-empty">
                <h1 className="stage-empty__title">{localTrackName}</h1>
                <p className="stage-empty__desc">
                  กำลังเล่นไฟล์จากเครื่องของคุณแบบออฟไลน์ — ใช้แท่นควบคุมด้านล่างเพื่อหยุด ปรับคีย์ หรือเปิดไมค์ร้องสด
                </p>
                <div className="stage-empty__actions">
                  <button
                    type="button"
                    className="btn btn--outline"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <IconUpload size={16} />
                    เปลี่ยนไฟล์เพลง
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="stage-empty">
              <h1 className="stage-empty__title">พร้อมร้องเพลงอะไรดี</h1>
              <p className="stage-empty__desc">
                {engineLive
                  ? 'พิมพ์ชื่อเพลงหรือวางลิงก์ YouTube ในช่องค้นหาด้านบน เพื่อแยกเสียงร้องด้วย GPU และซิงก์เนื้อเพลงภาษาไทยทันที'
                  : 'ตอนนี้ทำงานแบบไร้เซิร์ฟเวอร์ — เลือกไฟล์เพลงจากเครื่องเพื่อตัดเสียงร้องทันที หรือกดปุ่มสถานะมุมขวาบนเพื่อเชื่อมต่อคอมที่บ้านและค้นหา YouTube'}
              </p>

              <div className="stage-empty__actions">
                <button
                  type="button"
                  className="btn btn--accent btn--lg"
                  onClick={() => (engineLive ? searchInputRef.current?.focus() : fileInputRef.current?.click())}
                  disabled={instantBusy}
                >
                  {engineLive ? <IconSearch size={18} /> : <IconUpload size={18} />}
                  {engineLive ? 'ค้นหาเพลง YouTube' : instantBusy ? 'กำลังเตรียมเสียง…' : 'เลือกไฟล์เพลงร้องทันที'}
                </button>
                {engineLive && (
                  <button
                    type="button"
                    className="btn btn--outline btn--lg"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={instantBusy}
                  >
                    <IconUpload size={18} />
                    เล่นไฟล์ในเครื่อง
                  </button>
                )}
              </div>

              <div className="stage-empty__drop">
                <span>
                  หรือ <strong>ลากไฟล์ MP3 / WAV / M4A</strong> มาวางบนเวทีนี้เพื่อเริ่มร้องทันทีโดยไม่ต้องมีเซิร์ฟเวอร์
                </span>
              </div>
            </div>
          )}
        </main>

        <aside className="rail" aria-label="คิวเพลงและการตั้งค่าเสียง">
          <div className="rail__tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={railTab === 'queue'}
              className={`rail__tab${railTab === 'queue' ? ' rail__tab--active' : ''}`}
              onClick={() => setRailTab('queue')}
            >
              <IconQueue size={15} />
              คิวเพลง
              <span className="rail__count">{room.queue.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={railTab === 'audio'}
              className={`rail__tab${railTab === 'audio' ? ' rail__tab--active' : ''}`}
              onClick={() => setRailTab('audio')}
            >
              <IconSliders size={15} />
              เสียง &amp; ไมค์
            </button>
          </div>

          <div className="rail__content">
            {railTab === 'queue' ? (
              <>
                <label className="field">
                  <span className="field__label">ชื่อคนร้อง (ใช้ตอนเพิ่มเพลงเข้าคิว)</span>
                  <input
                    className="input"
                    type="text"
                    maxLength={24}
                    placeholder="เช่น บีม"
                    value={singerName}
                    onChange={(e) => setSingerName(e.target.value)}
                  />
                </label>
                <QueuePanel
                  items={room.queue}
                  nowPlayingId={room.nowPlayingId}
                  onReorder={(id, direction) => void reorderQueue(id, direction)}
                />
              </>
            ) : (
              <>
                <div className="section-block">
                  <QualityPicker
                    value={quality}
                    onChange={setQuality}
                    supportedTiers={capabilities?.supportedTiers}
                  />
                </div>
                <MicPanel
                  audioContext={micPlayer?.context ?? null}
                  destination={micPlayer?.outputNode ?? null}
                  onNotice={setLocalNotice}
                />
              </>
            )}
          </div>
        </aside>
      </div>

      <footer className="console-dock" aria-label="แผงควบคุมการเล่น">
        <div className="dock-track">
          {nowPlaying?.thumbnailUrl ? (
            <img className="dock-track__thumb" src={nowPlaying.thumbnailUrl} alt="" width={56} height={36} />
          ) : (
            <span className="dock-track__placeholder" aria-hidden="true">
              <IconVocal size={16} />
            </span>
          )}
          <div className="dock-track__meta">
            <span className="dock-track__title">{nowPlaying?.title ?? localTrackName ?? 'ยังไม่ได้เลือกเพลง'}</span>
            <span className="dock-track__sub">
              {nowPlaying?.singerName
                ? `ร้องโดย ${nowPlaying.singerName}`
                : localTrackName
                  ? 'ไฟล์เสียงในเครื่อง'
                  : 'ค้นหาเพลงหรือวางไฟล์ด้านบน'}
            </span>
          </div>
        </div>

        <div className="dock-transport">
          <button
            type="button"
            className="play-btn"
            onClick={() => void togglePlay()}
            aria-label={playing ? 'หยุดชั่วคราว' : 'เล่น'}
          >
            {playing ? <IconPause size={18} /> : <IconPlay size={18} />}
          </button>
          <button
            type="button"
            className="icon-btn icon-btn--bordered"
            onClick={skipNext}
            disabled={!nowPlaying}
            aria-label="เพลงถัดไป"
          >
            <IconSkipNext size={18} />
          </button>
          <output className="dock-time">
            {formatDuration(positionSec)} / {formatDuration(totalDuration)}
          </output>
        </div>

        <div className="dock-controls">
          <div className="dock-fader">
            <span className="dock-fader__label">
              <IconVocal size={15} />
              เสียงร้อง
            </span>
            <input
              className="fader"
              type="range"
              aria-label="ระดับเสียงร้อง"
              min={0}
              max={1}
              step={0.01}
              value={room.vocalVolume}
              onChange={(event) => handleVocal(Number(event.target.value))}
              disabled={!playerReady || !playerRef.current?.hasVocals}
            />
            <span className="dock-fader__val">{Math.round(room.vocalVolume * 100)}%</span>
          </div>

          <div className="stepper" role="group" aria-label="ปรับคีย์เพลง">
            <button
              type="button"
              className="stepper__btn"
              onClick={() => nudgePitch(-0.5)}
              disabled={room.pitchSemitones <= -6}
              aria-label="ลดคีย์ครึ่งเสียง"
            >
              <IconMinus size={14} />
            </button>
            <button
              type="button"
              className={`stepper__value${room.pitchSemitones !== 0 ? ' stepper__value--shifted' : ''}`}
              onClick={resetPitch}
              title="แตะเพื่อรีเซ็ตคีย์เป็น 0"
            >
              {room.pitchSemitones === 0
                ? 'คีย์ 0'
                : `${room.pitchSemitones > 0 ? '+' : ''}${room.pitchSemitones.toFixed(1)}`}
            </button>
            <button
              type="button"
              className="stepper__btn"
              onClick={() => nudgePitch(0.5)}
              disabled={room.pitchSemitones >= 6}
              aria-label="เพิ่มคีย์ครึ่งเสียง"
            >
              <IconPlus size={14} />
            </button>
          </div>

          <button
            type="button"
            className={`icon-btn icon-btn--bordered${railTab === 'audio' ? ' icon-btn--active' : ''}`}
            onClick={() => setRailTab((t) => (t === 'audio' ? 'queue' : 'audio'))}
            aria-label="เปิดแผงไมค์และโหมดเสียง"
            title="ไมโครโฟนและโหมดแยกเสียง"
          >
            <IconMic size={17} />
          </button>
        </div>
      </footer>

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

      <LibraryDrawer
        open={libraryOpen}
        entries={library}
        onClose={() => setLibraryOpen(false)}
        onPick={handleLibraryPick}
        onRefresh={() => void refreshLibrary()}
      />

      {qrOpen && (
        <div className="drawer" role="dialog" aria-modal="true" aria-label="เชื่อมต่อรีโมทมือถือ">
          <button type="button" className="drawer__backdrop" aria-label="ปิด" onClick={() => setQrOpen(false)} />
          <div className="drawer__panel">
            <header className="drawer__header">
              <h2 className="drawer__title">รีโมทมือถือ</h2>
              <button type="button" className="icon-btn" aria-label="ปิด" onClick={() => setQrOpen(false)}>
                <IconClose size={16} />
              </button>
            </header>
            <QrConnect pin={pin} engineUrl={capabilities?.tunnelUrl ?? capabilities?.lanUrl ?? endpoint?.baseUrl ?? null} />
          </div>
        </div>
      )}
    </div>
  );
}
