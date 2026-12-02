import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { EngineChip } from '../components/EngineChip';
import { LyricsDisplay } from '../components/LyricsDisplay';
import { QrConnect } from '../components/QrConnect';
import { resolvePin } from '../lib/engineClient';
import { currentItem, ensureLyrics, nextItem, useRoom } from '../lib/roomStore';
import { NOTICE_TH } from '../lib/th';
import { absoluteUrl, withPin } from '../lib/urls';
import { usePlaybackClock } from '../lib/usePlaybackClock';
import { planSync } from '../lib/ytSync';

interface WakeLockLike {
  release: () => Promise<void>;
}

export default function TvPage() {
  const { room, endpoint, capabilities, lyricsByVideo, socketStatus } = useRoom();
  const nowPlaying = currentItem(room);
  const upcoming = nextItem(room);
  const pin = useMemo(() => resolvePin(), []);

  const [started, setStarted] = useState(false);
  const [showMv, setShowMv] = useState(true);
  const [documentHidden, setDocumentHidden] = useState(
    () => typeof document !== 'undefined' && document.hidden,
  );
  const [wakeLockNotice, setWakeLockNotice] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const vocalsRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);

  const engineBase = endpoint?.baseUrl ?? '';
  // `<audio src>` cannot send the PIN header, so the stem URLs carry it as a query param.
  const instrumentalSrc = nowPlaying?.stems
    ? withPin(absoluteUrl(engineBase, nowPlaying.stems.instrumentalUrl), pin)
    : '';
  const vocalsSrc = nowPlaying?.stems
    ? withPin(absoluteUrl(engineBase, nowPlaying.stems.vocalsUrl), pin)
    : '';
  const mvVisible = showMv && Boolean(nowPlaying?.videoId);

  // --- Wake Lock: keep the TV awake, re-acquire after tab switches ----------
  useEffect(() => {
    let cancelled = false;
    let sentinel: WakeLockLike | null = null;

    const request = async () => {
      const wakeLock = (
        navigator as unknown as { wakeLock?: { request(type: 'screen'): Promise<WakeLockLike> } }
      ).wakeLock;
      if (!wakeLock) return;
      try {
        const next = await wakeLock.request('screen');
        if (cancelled) {
          void next.release().catch(() => undefined);
          return;
        }
        sentinel = next;
      } catch {
        setWakeLockNotice(NOTICE_TH.wakeLockDenied);
      }
    };

    void request();
    const onVisibility = () => {
      if (!document.hidden) void request();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      void sentinel?.release().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    const onVisibility = () => setDocumentHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // --- Audio: hidden stems, Web Audio analyser for the visualizer ----------
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !started || !instrumentalSrc) return;

    let context = audioContextRef.current;
    if (!context) {
      context = new AudioContext();
      audioContextRef.current = context;
    }
    if (!analyserRef.current) {
      try {
        const source = context.createMediaElementSource(audio);
        const analyser = context.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        analyser.connect(context.destination);
        analyserRef.current = analyser;
      } catch {
        /* element already wired to another graph */
      }
    }
    void context.resume();
    void audio.play().catch(() => undefined);
  }, [started, instrumentalSrc]);

  useEffect(() => {
    const vocals = vocalsRef.current;
    if (!vocals) return;
    vocals.volume = Math.min(1, Math.max(0, room.vocalVolume));
    if (!started || !vocalsSrc) return;
    const audio = audioRef.current;
    if (audio) vocals.currentTime = audio.currentTime;
    void vocals.play().catch(() => undefined);
  }, [started, vocalsSrc, room.vocalVolume]);

  // --- Drift guard: engine clock is authoritative, > 0.15 s forces a seek ---
  useEffect(() => {
    if (!room.isPlaying || room.serverTimestampMs <= 0) return;
    const id = setInterval(() => {
      const audio = audioRef.current;
      if (!audio || audio.paused) return;
      const expected = room.positionSec + (Date.now() - room.serverTimestampMs) / 1000;
      const action = planSync(expected, audio.currentTime);
      if (action.type === 'seek-audio') {
        audio.currentTime = action.targetSec;
        const vocals = vocalsRef.current;
        if (vocals) vocals.currentTime = action.targetSec;
      }
    }, 1000);
    return () => clearInterval(id);
  }, [room.isPlaying, room.positionSec, room.serverTimestampMs]);

  useEffect(() => {
    if (nowPlaying?.videoId) void ensureLyrics(nowPlaying.videoId);
  }, [nowPlaying?.videoId]);

  // --- Lyrics clock ---------------------------------------------------------
  const getPosition = useCallback(() => {
    const audio = audioRef.current;
    if (audio && Number.isFinite(audio.currentTime) && !audio.paused) return audio.currentTime;
    return room.positionSec;
  }, [room.positionSec]);
  const positionSec = usePlaybackClock(getPosition, true);

  // --- Canvas visualizer (paused while the MV is visible or tab hidden) ----
  useEffect(() => {
    if (mvVisible || documentHidden) return;
    const canvas = canvasRef.current;
    const context2d = canvas?.getContext('2d');
    if (!canvas || !context2d) return;

    const resize = () => {
      canvas.width = canvas.clientWidth || 960;
      canvas.height = canvas.clientHeight || 540;
    };
    resize();

    let frame = 0;
    const bins = new Uint8Array(128);
    const render = () => {
      const { width, height } = canvas;
      const analyser = analyserRef.current;
      if (analyser) analyser.getByteFrequencyData(bins);
      else bins.fill(0);

      context2d.clearRect(0, 0, width, height);
      const centerX = width / 2;
      const centerY = height * 0.62;
      const radius = Math.min(width, height) * 0.16;
      const bars = 48;

      context2d.lineCap = 'round';
      for (let i = 0; i < bars; i += 1) {
        const value = analyser ? bins[Math.floor((i / bars) * bins.length)] / 255 : 0;
        const angle = (i / bars) * Math.PI * 2 + performance.now() / 6000;
        const length = radius * 0.5 + value * radius * 1.6;
        context2d.strokeStyle = `hsla(${300 - i * 4}, 90%, ${58 + value * 20}%, 0.85)`;
        context2d.lineWidth = 6;
        context2d.beginPath();
        context2d.moveTo(centerX + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius);
        context2d.lineTo(
          centerX + Math.cos(angle) * (radius + length),
          centerY + Math.sin(angle) * (radius + length),
        );
        context2d.stroke();
      }
      frame = requestAnimationFrame(render);
    };

    frame = requestAnimationFrame(render);
    return () => cancelAnimationFrame(frame);
  }, [mvVisible, documentHidden]);

  const toggleFullscreen = () => {
    const root = document.documentElement;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void root.requestFullscreen?.().catch(() => undefined);
  };

  const lyrics = nowPlaying ? lyricsByVideo[nowPlaying.videoId] : undefined;
  const countdown = Math.ceil(room.countdownSec);

  return (
    <div className={`tv${mvVisible ? ' tv--mv' : ''}`}>
      <header className="tv__bar">
        <div className="brand">
          <span className="brand__mark" aria-hidden="true">
            K
          </span>
          <h1 className="brand__title">
            Karaokedify <small>จอทีวี</small>
          </h1>
        </div>
        <div className="tv__bar-actions">
          <EngineChip endpoint={endpoint} socketStatus={socketStatus} capabilities={capabilities} />
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowMv((value) => !value)}>
            {showMv ? 'ซ่อน MV' : 'แสดง MV'}
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={toggleFullscreen}>
            เต็มจอ
          </button>
          <Link className="btn btn--ghost btn--sm" to="/studio">
            สตูดิโอ
          </Link>
        </div>
      </header>

      {wakeLockNotice && <p className="notice notice--warn tv__notice">{wakeLockNotice}</p>}

      <main className="tv__stage">
        {nowPlaying ? (
          <>
            <div className="tv__media">
              {mvVisible ? (
                <iframe
                  className="tv__iframe"
                  src={`https://www.youtube.com/embed/${nowPlaying.videoId}?autoplay=1&mute=1&controls=0&modestbranding=1&rel=0&playsinline=1&loop=1`}
                  title={`มิวสิกวิดีโอ ${nowPlaying.title}`}
                  allow="autoplay; encrypted-media; picture-in-picture"
                  referrerPolicy="strict-origin-when-cross-origin"
                />
              ) : (
                <canvas ref={canvasRef} className="tv__canvas" aria-label="ภาพเคลื่อนไหวประกอบเพลง" />
              )}
              {nowPlaying.thumbnailUrl && (
                <img className="tv__cover" src={nowPlaying.thumbnailUrl} alt="" aria-hidden="true" />
              )}
            </div>

            <div className="tv__lyrics">
              <p className="tv__song">
                {nowPlaying.title}
                {nowPlaying.singerName ? ` — ${nowPlaying.singerName}` : ''}
              </p>
              <LyricsDisplay
                variant="tv"
                lines={lyrics?.lines ?? []}
                positionSec={positionSec}
                offsetSec={nowPlaying.lyricsOffsetSec}
                emptyHint="กำลังเตรียมเนื้อเพลง…"
              />
            </div>
          </>
        ) : (
          <p className="tv__idle">สแกนคิวอาร์โค้ดที่มุมขวาเพื่อเริ่มร้องเพลงแรก</p>
        )}

        {upcoming && upcoming.id !== nowPlaying?.id && (
          <aside className="tv__upnext" aria-label={NOTICE_TH.upNext}>
            <span className="tv__upnext-label">{NOTICE_TH.upNext}</span>
            <span className="tv__upnext-title">{upcoming.title}</span>
            {upcoming.singerName && <span className="tv__upnext-singer">{upcoming.singerName}</span>}
          </aside>
        )}

        {countdown > 0 && (
          <div className="tv__countdown" role="status" aria-live="assertive">
            {countdown}
          </div>
        )}

        <QrConnect variant="corner" pin={pin} engineUrl={endpoint?.baseUrl ?? null} />

        {!started && (
          <button type="button" className="tv__start" onClick={() => setStarted(true)}>
            แตะเพื่อเริ่มเสียง
          </button>
        )}

        {/* Hidden stem playback: the MV is always muted, audio comes from the stems. */}
        <audio ref={audioRef} className="sr-only" src={instrumentalSrc} preload="auto" />
        <audio ref={vocalsRef} className="sr-only" src={vocalsSrc} preload="auto" />
      </main>
    </div>
  );
}
