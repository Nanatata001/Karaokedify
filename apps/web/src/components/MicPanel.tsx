import { useEffect, useRef, useState } from 'react';
import {
  MIC_DELAY_DEFAULT_SEC,
  MIC_DELAY_MAX_SEC,
  MIC_GAIN_DEFAULT,
  MIC_REVERB_DEFAULT,
  MIC_REVERB_MAX,
  MIC_WARNING_TH,
  MicMixer,
} from '../audio/micMixer';
import { IconMic, IconMicOff } from './Icons';

export interface MicPanelProps {
  audioContext: AudioContext | null;
  destination: AudioNode | null;
  onNotice?: (message: string | null) => void;
}

export function MicPanel({ audioContext, destination, onNotice }: MicPanelProps) {
  const mixerRef = useRef<MicMixer | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [delaySec, setDelaySec] = useState(MIC_DELAY_DEFAULT_SEC);
  const [reverbMix, setReverbMix] = useState(MIC_REVERB_DEFAULT);
  const [gain, setGain] = useState(MIC_GAIN_DEFAULT);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      mixerRef.current?.dispose();
      mixerRef.current = null;
    };
  }, []);

  useEffect(() => {
    mixerRef.current?.setDelaySec(delaySec);
  }, [delaySec]);

  useEffect(() => {
    mixerRef.current?.setReverbMix(reverbMix);
  }, [reverbMix]);

  useEffect(() => {
    mixerRef.current?.setGain(gain);
  }, [gain]);

  const toggle = async () => {
    setError(null);
    if (enabled) {
      mixerRef.current?.stop();
      setEnabled(false);
      onNotice?.(null);
      return;
    }
    if (!audioContext || !destination) {
      setError('กดเล่นเพลงอย่างน้อย 1 ครั้งก่อน แล้วจึงเปิดไมโครโฟน');
      return;
    }
    try {
      if (!mixerRef.current) {
        mixerRef.current = new MicMixer({
          context: audioContext,
          destination,
          delaySec,
          reverbMix,
          gain,
        });
      }
      await mixerRef.current.start();
      setEnabled(true);
      onNotice?.(MIC_WARNING_TH);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'เปิดไมโครโฟนไม่สำเร็จ');
    }
  };

  return (
    <div className="section-block" aria-labelledby="mic-heading">
      <div className="remote-row">
        <h3 id="mic-heading" className="section-block__title">
          ไมโครโฟนสด
        </h3>
        <button
          type="button"
          className={`btn btn--sm ${enabled ? 'btn--danger' : 'btn--outline'}`}
          onClick={toggle}
          aria-pressed={enabled}
        >
          {enabled ? <IconMicOff size={15} /> : <IconMic size={15} />}
          {enabled ? 'ปิดไมค์' : 'เปิดไมค์'}
        </button>
      </div>

      {enabled ? (
        <p className="inline-note inline-note--warn" role="status">
          {MIC_WARNING_TH}
        </p>
      ) : (
        <p className="field__hint">
          แนะนำใส่หูฟังก่อนเปิดไมค์สดเพื่อป้องกันเสียงหวีด (feedback) ระบบจำกัดดีเลย์ไม่เกิน 0.45 วินาที
        </p>
      )}
      {error && <p className="inline-note inline-note--warn">{error}</p>}

      <label className="field">
        <span className="field__label">
          ระดับเสียงไมค์ <span className="field__value">{Math.round(gain * 100)}%</span>
        </span>
        <input
          className="fader"
          type="range"
          min={0}
          max={1}
          step={0.02}
          value={gain}
          onChange={(event) => setGain(Number(event.target.value))}
        />
      </label>

      <label className="field">
        <span className="field__label">
          เอคโค่ / ดีเลย์ <span className="field__value">{delaySec.toFixed(2)} วิ</span>
        </span>
        <input
          className="fader"
          type="range"
          min={0}
          max={MIC_DELAY_MAX_SEC}
          step={0.01}
          value={delaySec}
          onChange={(event) => setDelaySec(Number(event.target.value))}
        />
      </label>

      <label className="field">
        <span className="field__label">
          รีเวิร์บ <span className="field__value">{Math.round(reverbMix * 100)}%</span>
        </span>
        <input
          className="fader"
          type="range"
          min={0}
          max={MIC_REVERB_MAX}
          step={0.02}
          value={reverbMix}
          onChange={(event) => setReverbMix(Number(event.target.value))}
        />
      </label>
    </div>
  );
}
