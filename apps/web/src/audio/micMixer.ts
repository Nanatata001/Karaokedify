// Optional live microphone (off by default).
//
// Raw constraints (no AGC / NS / echo cancellation) so a singer's voice is not
// mangled, a feedback-capped delay line (<= 0.45 s) plus a cheap generated
// reverb, and a Thai headphone warning because open speakers will howl.

export const MIC_DELAY_MAX_SEC = 0.45;
export const MIC_DELAY_DEFAULT_SEC = 0.03;
export const MIC_REVERB_MAX = 0.6;
export const MIC_REVERB_DEFAULT = 0.18;
export const MIC_GAIN_DEFAULT = 0.9;

export const MIC_WARNING_TH =
  'เปิดไมโครโฟนสดแล้ว — กรุณาใส่หูฟังเพื่อป้องกันเสียงหวีด (feedback) ระบบจำกัดดีเลย์ไม่เกิน 0.45 วินาที';

/** Raw capture: the singer's tone must reach the mix untouched. */
export const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: 1,
    sampleRate: 48000,
  },
  video: false,
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function buildImpulse(context: AudioContext, seconds = 1.1): AudioBuffer {
  const length = Math.max(1, Math.floor(context.sampleRate * seconds));
  const buffer = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i += 1) {
      const decay = (1 - i / length) ** 2.6;
      data[i] = (Math.random() * 2 - 1) * decay;
    }
  }
  return buffer;
}

export interface MicMixerOptions {
  context: AudioContext;
  /** Where the mic mix lands (usually the karaoke master bus). */
  destination: AudioNode;
  delaySec?: number;
  reverbMix?: number;
  gain?: number;
}

export class MicMixer {
  private readonly context: AudioContext;
  private readonly destination: AudioNode;
  private readonly input: GainNode;
  private readonly delay: DelayNode;
  private readonly dry: GainNode;
  private readonly convolver: ConvolverNode;
  private readonly wet: GainNode;
  private readonly output: GainNode;

  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private delaySec: number;
  private reverbMix: number;
  private gain: number;

  constructor(options: MicMixerOptions) {
    this.context = options.context;
    this.destination = options.destination;
    this.delaySec = clamp(options.delaySec ?? MIC_DELAY_DEFAULT_SEC, 0, MIC_DELAY_MAX_SEC);
    this.reverbMix = clamp(options.reverbMix ?? MIC_REVERB_DEFAULT, 0, MIC_REVERB_MAX);
    this.gain = clamp(options.gain ?? MIC_GAIN_DEFAULT, 0, 1);

    this.input = this.context.createGain();
    this.input.gain.value = this.gain;

    this.delay = this.context.createDelay(MIC_DELAY_MAX_SEC);
    this.delay.delayTime.value = this.delaySec;

    this.dry = this.context.createGain();
    this.dry.gain.value = 1;

    this.convolver = this.context.createConvolver();
    this.convolver.buffer = buildImpulse(this.context);

    this.wet = this.context.createGain();
    this.wet.gain.value = this.reverbMix;

    this.output = this.context.createGain();
    this.output.gain.value = 1;

    this.input.connect(this.delay);
    this.delay.connect(this.dry);
    this.dry.connect(this.output);
    this.delay.connect(this.convolver);
    this.convolver.connect(this.wet);
    this.wet.connect(this.output);
    this.output.connect(this.destination);
  }

  get enabled(): boolean {
    return this.stream !== null;
  }

  get warningTh(): string {
    return MIC_WARNING_TH;
  }

  async start(): Promise<void> {
    if (this.stream) return;
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) {
      throw new Error('เบราว์เซอร์นี้ไม่รองรับไมโครโฟน');
    }
    try {
      this.stream = await media.getUserMedia(MIC_CONSTRAINTS);
    } catch {
      throw new Error('ไม่ได้รับอนุญาตให้ใช้ไมโครโฟน กรุณาอนุญาตในการตั้งค่าเบราว์เซอร์');
    }
    if (this.context.state === 'suspended') await this.context.resume();
    this.source = this.context.createMediaStreamSource(this.stream);
    this.source.connect(this.input);
  }

  stop(): void {
    this.source?.disconnect();
    this.source = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }

  /** Clamped to 0.45 s — the feedback cap. */
  setDelaySec(value: number): number {
    this.delaySec = clamp(value, 0, MIC_DELAY_MAX_SEC);
    this.delay.delayTime.setTargetAtTime(this.delaySec, this.context.currentTime, 0.02);
    return this.delaySec;
  }

  getDelaySec(): number {
    return this.delaySec;
  }

  setReverbMix(value: number): number {
    this.reverbMix = clamp(value, 0, MIC_REVERB_MAX);
    this.wet.gain.setTargetAtTime(this.reverbMix, this.context.currentTime, 0.02);
    return this.reverbMix;
  }

  setGain(value: number): number {
    this.gain = clamp(value, 0, 1);
    this.input.gain.setTargetAtTime(this.gain, this.context.currentTime, 0.02);
    return this.gain;
  }

  dispose(): void {
    this.stop();
    this.input.disconnect();
    this.delay.disconnect();
    this.dry.disconnect();
    this.convolver.disconnect();
    this.wet.disconnect();
    this.output.disconnect();
  }
}
