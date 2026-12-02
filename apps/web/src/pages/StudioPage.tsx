import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { centerCancelChannels } from '../audio/dspWorklet';
import { StemPlayer } from '../audio/stemPlayer';
import { EngineChip } from '../components/EngineChip';
import { LibraryDrawer } from '../components/LibraryDrawer';
import { LyricsDisplay } from '../components/LyricsDisplay';
import { MicPanel } from '../components/MicPanel';
import { QrConnect } from '../components/QrConnect';
import { QueuePanel } from '../components/QueuePanel';
import { SearchAndAdd, formatDuration } from '../components/SearchAndAdd';
import { isEngineTier, type QualityChoice } from '../components/QualityPicker';
import type { LibraryEntry, SearchResult } from '../lib/contracts';
import { resolvePin } from '../lib/engineClient';
import {
  bootstrapRoom,
  controlPlayer,
  currentItem,
  enqueueSong,
  ensureLyrics,
  reorderQueue,
  refreshLibrary,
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
  const pin = useMemo(() => resolvePin(), []);

  const [quality, setQuality] = useState<QualityChoice>(DEFAULT_QUALITY);
  const [singerName, setSingerName] = useState('');
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [instantBusy, setInstantBusy] = useState(false);
  const [playerReady, setPlayerReady] = useState(false);

  const playerRef = useRef<StemPlayer | null>(null);
  const settingsRef = useRef({ vocalVolume: room.vocalVolume, pitch: room.pitchSemitones });
  settingsRef.current = { vocalVolume: room.vocalVolume, pitch: room.pitchSemitones };

  /** Lazily created on the first user gesture (AudioContext autoplay policy). */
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
        setLocalNotice(null);
        setPlaying(false);
      } catch {
        if (!cancelled) setLocalNotice('โหลดไฟล์เสียงไม่สำเร็จ กรุณาลองใหม่');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [instrumentalUrl, vocalsUrl, playingId, engineBase, getPlayer]);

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
      await controlPlayer('pause');
      return;
    }
    if (player.durationSec <= 0) {
      setLocalNotice('ยังไม่มีไฟล์เสียงพร้อมเล่น — เพิ่มเพลงหรือวางไฟล์เสียงก่อน');
      return;
    }
    await player.play(player.positionSec);
    setPlaying(true);
    await controlPlayer('play');
  }, [getPlayer]);

  const skipNext = useCallback(() => {
    setPlaying(false);
    void controlPlayer('next');
  }, []);

  const handleVocal = (value: number) => {
    setVocalVolume(value);
    playerRef.current?.setVocalVolume(value);
  };

  const handlePitch = (value: number) => {
    setPitchSemitones(value);
    playerRef.current?.setPitchSemitones(value);
  };

  const handleEnqueue = async (result: SearchResult, choice: QualityChoice) => {
    if (!isEngineTier(choice.tier)) {
      setLocalNotice('โหมดนี้ใช้กับไฟล์เสียงในเครื่อง — ลากไฟล์เสียงมาวางด้านซ้าย');
      return;
    }
    const ok = await enqueueSong({
      url: result.url,
      tier: choice.tier,
      studioVocalMode: choice.vocalMode,
      ultraOverlap: choice.ultraOverlap,
      ...(singerName.trim() ? { singerName: singerName.trim() } : {}),
    });
    if (!ok) setLocalNotice(NOTICE_TH.addFailed);
  };

  const handleLibraryPick = (entry: LibraryEntry) => {
    setLibraryOpen(false);
    setSingerName(entry.artist ?? singerName);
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
        if (quality.tier === 'webgpu') {
          setLocalNotice('ยังไม่ได้ตั้งค่าโมเดล WebGPU — ใช้โหมดตัดเสียงกลางแทน');
        }
        const cancelled = centerCancelChannels(left, right, decoded.sampleRate);
        player.loadBuffers({
          id: `local:${file.name}`,
          instrumental: toAudioBuffer(player.context, [cancelled.left, cancelled.right], decoded.sampleRate),
          vocals: null,
        });
      }

      await player.play(0);
      setPlaying(true);
      setLocalNotice((current) => current ?? `กำลังเล่นแบบทันที: ${file.name}`);
    } catch {
      setLocalNotice('เปิดไฟล์เสียงไม่สำเร็จ กรุณาลองไฟล์อื่น');
    } finally {
      setInstantBusy(false);
    }
  };

  const micPlayer = playerReady ? playerRef.current : null;
  const lyrics = nowPlaying ? lyricsByVideo[nowPlaying.videoId] : undefined;

  return (
    <div className="page page--studio">
      <header className="topbar">
        <div className="brand">
          <span className="brand__mark" aria-hidden="true">
            K
          </span>
          <h1 className="brand__title">
            Karaokedify <small>สตูดิโอ</small>
          </h1>
        </div>
        <div className="topbar__actions">
          <EngineChip endpoint={endpoint} socketStatus={socketStatus} capabilities={capabilities} />
          <button type="button" className="btn btn--ghost" onClick={() => setLibraryOpen(true)}>
            คลังเพลง
          </button>
          <Link className="btn btn--ghost" to="/tv">
            จอทีวี
          </Link>
        </div>
      </header>

      {(notice || localNotice) && (
        <p className="notice notice--warn" role="status">
          {localNotice ?? notice}
        </p>
      )}

      <main className="studio-grid">
        <SearchAndAdd
          results={searchResults}
          busy={busy || instantBusy}
          engineLive={endpoint?.mode !== 'offline'}
          singerName={singerName}
          quality={quality}
          onSearch={(query) => void searchSongs(query)}
          onSingerNameChange={setSingerName}
          onQualityChange={setQuality}
          onEnqueue={(result, choice) => void handleEnqueue(result, choice)}
          onLocalFile={(file) => void handleLocalFile(file)}
        />

        <section className="card now" aria-labelledby="now-heading">
          <h2 id="now-heading" className="card__title">
            กำลังเล่น
          </h2>

          {nowPlaying ? (
            <>
              <div className="now__head">
                {nowPlaying.thumbnailUrl && (
                  <img className="now__thumb" src={nowPlaying.thumbnailUrl} alt="" width={160} height={90} />
                )}
                <div>
                  <p className="now__title">{nowPlaying.title}</p>
                  <p className="now__sub">
                    {nowPlaying.singerName ? `${nowPlaying.singerName} · ` : ''}
                    {nowPlaying.artist ?? 'ไม่ทราบศิลปิน'} · {formatDuration(nowPlaying.durationSec)}
                  </p>
                </div>
              </div>

              <div className="transport">
                <button type="button" className="btn btn--primary" onClick={() => void togglePlay()}>
                  {playing ? 'พัก' : 'เล่น'}
                </button>
                <button type="button" className="btn btn--ghost" onClick={skipNext}>
                  เพลงถัดไป
                </button>
                <output className="transport__time">{formatDuration(positionSec)}</output>
              </div>

              <label className="field">
                <span className="field__label">
                  ระดับเสียงร้อง <span className="field__value">{Math.round(room.vocalVolume * 100)}%</span>
                </span>
                <input
                  className="slider"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={room.vocalVolume}
                  onChange={(event) => handleVocal(Number(event.target.value))}
                  disabled={!playerReady || !playerRef.current?.hasVocals}
                />
              </label>

              <label className="field">
                <span className="field__label">
                  คีย์เพลง <span className="field__value">{room.pitchSemitones > 0 ? '+' : ''}{room.pitchSemitones.toFixed(1)} ครึ่งเสียง</span>
                </span>
                <input
                  className="slider"
                  type="range"
                  min={-6}
                  max={6}
                  step={0.5}
                  value={room.pitchSemitones}
                  onChange={(event) => handlePitch(Number(event.target.value))}
                />
              </label>

              <LyricsDisplay
                lines={lyrics?.lines ?? []}
                positionSec={positionSec}
                offsetSec={nowPlaying.lyricsOffsetSec}
                onOffsetChange={(next) => void saveLyricsOffset(nowPlaying.videoId, next)}
              />
            </>
          ) : (
            <p className="notice">{NOTICE_TH.emptyQueue}</p>
          )}
        </section>

        <section className="card queue-card" aria-labelledby="queue-heading">
          <h2 id="queue-heading" className="card__title">
            คิวเพลง
          </h2>
          <QueuePanel
            items={room.queue}
            nowPlayingId={room.nowPlayingId}
            onReorder={(id, direction) => void reorderQueue(id, direction)}
          />
        </section>

        <div className="studio-side">
          <MicPanel
            audioContext={micPlayer?.context ?? null}
            destination={micPlayer?.outputNode ?? null}
            onNotice={setNotice}
          />
          <QrConnect pin={pin} engineUrl={endpoint?.baseUrl ?? null} />
        </div>
      </main>

      <LibraryDrawer
        open={libraryOpen}
        entries={library}
        onClose={() => setLibraryOpen(false)}
        onPick={handleLibraryPick}
        onRefresh={() => void refreshLibrary()}
      />
    </div>
  );
}
