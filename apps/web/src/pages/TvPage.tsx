import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ConnectionPopover } from '../components/ConnectionPopover';
import { BrandMark, IconExpand, IconPlay, IconSliders } from '../components/Icons';
import { LyricsDisplay } from '../components/LyricsDisplay';
import { QrConnect } from '../components/QrConnect';
import { resolvePin } from '../lib/engineClient';
import { bootstrapRoom, currentItem, ensureLyrics, nextItem, useRoom } from '../lib/roomStore';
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
  const pin = useMemo(() => resolvePin(), [endpoint]);

  const [started, setStarted] = useState(false);
  const [showMv, setShowMv] = useState(true);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [documentHidden, setDocumentHidden] = useState(
    () => typeof document !== 'undefined' && document.hidden,
  );
  const [wakeLockNotice, setWakeLockNotice] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const vocalsRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    void bootstrapRoom();
  }, []);

  // Auto-hide top bar after 3s of pointer inactivity for cinema immersion
  useEffect(() => {
    let timer = window.setTimeout(() => setChromeVisible(false), 3200);
    const wake = () => {
      setChromeVisible(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setChromeVisible(false), 3200);
    };
    window.addEventListener('pointermove', wake, { passive: true });
    window.addEventListener('keydown', wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('keydown', wake);
    };
  }, []);

  const engineBase = endpoint?.baseUrl ?? '';
  const qrEngineUrl = capabilities?.tunnelUrl ?? capabilities?.lanUrl ?? (engineBase || null);
  const instrumentalSrc = nowPlaying?.stems
    ? withPin(absoluteUrl(engineBase, nowPlaying.stems.instrumentalUrl), pin)
    : '';
  const vocalsSrc = nowPlaying?.stems
    ? withPin(absoluteUrl(engineBase, nowPlaying.stems.vocalsUrl), pin)
    : '';
  const mvVisible = showMv && Boolean(nowPlaying?.videoId);

  // Wake Lock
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
      setDocumentHidden(document.hidden);
      if (!document.hidden) void request();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      void sentinel?.release().catch(() => undefined);
    };
  }, []);

  // Hidden stem audio playback + analyser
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
        /* already connected */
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

  // Drift guard (>0.15s)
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

  const getPosition = useCallback(() => {
    const audio = audioRef.current;
    if (audio && Number.isFinite(audio.currentTime) && !audio.paused) return audio.currentTime;
    return room.positionSec;
  }, [room.positionSec]);
  const positionSec = usePlaybackClock(getPosition, Boolean(nowPlaying));

  // Low-key warm amber studio spectrum (strictly paused while MV visible or tab hidden)
  useEffect(() => {
    if (mvVisible || documentHidden || !nowPlaying) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const resize = () => {
      canvas.width = canvas.clientWidth || 1280;
      canvas.height = canvas.clientHeight || 280;
    };
    resize();

    let frame = 0;
    const bins = new Uint8Array(128);
    const render = () => {
      const { width, height } = canvas;
      const analyser = analyserRef.current;
      if (analyser) analyser.getByteFrequencyData(bins);
      else bins.fill(0);

      ctx.clearRect(0, 0, width, height);
      const count = 48;
      const gap = 8;
      const barWidth = Math.max(4, (width - gap * (count + 1)) / count);
      for (let i = 0; i < count; i += 1) {
        const value = analyser ? bins[Math.floor((i / count) * 72)] / 255 : 0.04;
        const barHeight = Math.max(4, value * height * 0.78);
        const x = gap + i * (barWidth + gap);
        const y = height - barHeight;
        ctx.fillStyle = `rgba(229, 160, 50, ${(0.18 + value * 0.55).toFixed(2)})`;
        ctx.fillRect(x, y, barWidth, barHeight);
      }
      frame = requestAnimationFrame(render);
    };
    frame = requestAnimationFrame(render);
    return () => cancelAnimationFrame(frame);
  }, [mvVisible, documentHidden, nowPlaying]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  };

  const lyrics = nowPlaying ? lyricsByVideo[nowPlaying.videoId] : undefined;
  const countdown = Math.ceil(room.countdownSec);

  return (
    <div className="tv">
      <header className={`tv__chrome${chromeVisible || !nowPlaying ? '' : ' tv__chrome--hidden'}`}>
        <div className="brand">
          <BrandMark size={26} />
          <span className="brand__name">
            Karaokedify <span className="brand__tag">จอทีวี</span>
          </span>
        </div>

        <div className="tv__actions">
          <ConnectionPopover endpoint={endpoint} socketStatus={socketStatus} capabilities={capabilities} />
          {nowPlaying && (
            <button type="button" className="btn btn--outline btn--sm" onClick={() => setShowMv((v) => !v)}>
              {showMv ? 'ซ่อน MV' : 'แสดง MV'}
            </button>
          )}
          <button type="button" className="btn btn--outline btn--sm" onClick={toggleFullscreen}>
            <IconExpand size={15} />
            เต็มจอ
          </button>
          <Link className="btn btn--ghost btn--sm" to="/studio">
            <IconSliders size={15} />
            สตูดิโอ
          </Link>
        </div>
      </header>

      <main className="tv__stage">
        {nowPlaying ? (
          <>
            <div className="tv__backdrop">
              {mvVisible ? (
                <iframe
                  className="tv__iframe"
                  src={`https://www.youtube.com/embed/${nowPlaying.videoId}?autoplay=1&mute=1&controls=0&modestbranding=1&rel=0&playsinline=1&loop=1`}
                  title={nowPlaying.title}
                  allow="autoplay; encrypted-media; picture-in-picture"
                  referrerPolicy="strict-origin-when-cross-origin"
                />
              ) : (
                <>
                  {nowPlaying.thumbnailUrl && (
                    <img className="tv__cover" src={nowPlaying.thumbnailUrl} alt="" aria-hidden="true" />
                  )}
                  <canvas ref={canvasRef} className="tv__canvas" aria-hidden="true" />
                </>
              )}
              <div className="tv__scrim" />
            </div>

            <div className="tv__lower">
              <p className="tv__song-meta">
                {nowPlaying.title}
                {nowPlaying.singerName ? ` — ร้องโดย ${nowPlaying.singerName}` : ''}
              </p>
              <LyricsDisplay
                variant="tv"
                lines={lyrics?.lines ?? []}
                positionSec={positionSec}
                offsetSec={nowPlaying.lyricsOffsetSec}
                emptyHint="กำลังเตรียมเนื้อเพลง…"
              />
            </div>

            {upcoming && upcoming.id !== nowPlaying.id && (
              <aside className="tv__upnext" aria-label={NOTICE_TH.upNext}>
                <span className="tv__upnext-label">{NOTICE_TH.upNext}</span>
                <span className="tv__upnext-title">{upcoming.title}</span>
                {upcoming.singerName && <span className="tv__upnext-singer">ร้องโดย {upcoming.singerName}</span>}
              </aside>
            )}

            <QrConnect variant="corner" pin={pin} engineUrl={qrEngineUrl} />

            {!started && (
              <button type="button" className="btn btn--accent btn--lg tv__start" onClick={() => setStarted(true)}>
                <IconPlay size={18} />
                แตะเพื่อเปิดเสียงคาราโอเกะ
              </button>
            )}
          </>
        ) : (
          <div className="tv__idle">
            <h1 className="tv__idle-title">สแกนเพื่อเริ่มร้องเพลง</h1>
            <p className="tv__idle-sub">
              ใช้กล้องมือถือสแกนคิวอาร์โค้ดด้านล่าง เพื่อค้นหาเพลง YouTube จัดคิว และควบคุมเสียงจากมือถือได้ทันที
            </p>
            <QrConnect variant="hero" pin={pin} engineUrl={qrEngineUrl} />
            {wakeLockNotice && <p className="field__hint">{wakeLockNotice}</p>}
          </div>
        )}

        {countdown > 0 && (
          <div className="tv__countdown" role="status" aria-live="assertive">
            {countdown}
          </div>
        )}

        <audio
          ref={audioRef}
          className="sr-only"
          src={instrumentalSrc || undefined}
          preload={instrumentalSrc ? 'auto' : 'none'}
        />
        <audio
          ref={vocalsRef}
          className="sr-only"
          src={vocalsSrc || undefined}
          preload={vocalsSrc ? 'auto' : 'none'}
        />
      </main>
    </div>
  );
}
