// Dual-stem Web Audio mixer (vocal 0–100 % + instrumental) with an optional
// shared tempo-preserving pitch shifter and *explicit* AudioBuffer disposal.
//
// Graph: instrumental -> gain ┐
//        vocals       -> gain ┴-> bus -> [pitch] -> master -> destination
//
// `loadBuffers()` / `releaseBuffers()` drop every reference to the previous
// AudioBuffers and disconnect their sources, so a 4-minute stereo stem
// (~46 MB decoded) is reclaimed by GC on every track switch instead of piling
// up (AGENTS.md §3.6).
import { clampSemitones, createPitchShiftNode } from './pitchWorklet';

export interface StemTrackBuffers {
  id: string;
  instrumental: AudioBuffer;
  vocals?: AudioBuffer | null;
}

export interface StemTrackUrls {
  id: string;
  instrumentalUrl: string;
  vocalsUrl?: string | null;
}

export const VOCAL_VOLUME_DEFAULT = 0.15;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Explicit AudioBuffer disposal. Web Audio has no `free()`, so we zero every
 * channel (the decoded PCM is memory-bandwidth cheap to clear, ~20 ms for a
 * 4-minute stereo stem) and drop the reference so the ~46 MB is reclaimable.
 */
export function disposeAudioBuffer(buffer: AudioBuffer | null): null {
  if (!buffer) return null;
  try {
    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
      buffer.getChannelData(channel).fill(0);
    }
  } catch {
    /* detached or already released buffer */
  }
  return null;
}

export class StemPlayer {
  private readonly ctx: AudioContext;
  private readonly ownsContext: boolean;
  private readonly master: GainNode;
  private readonly bus: GainNode;
  private readonly vocalGain: GainNode;
  private readonly instrumentalGain: GainNode;
  private pitchNode: AudioWorkletNode | null = null;
  private pitchPending: Promise<void> | null = null;

  private instrumentalSource: AudioBufferSourceNode | null = null;
  private vocalSource: AudioBufferSourceNode | null = null;
  private instrumentalBuffer: AudioBuffer | null = null;
  private vocalBuffer: AudioBuffer | null = null;

  private trackId: string | null = null;
  private startedAtCtxSec = 0;
  private offsetSec = 0;
  private playing = false;
  private disposed = false;

  private vocalVolume = VOCAL_VOLUME_DEFAULT;
  private semitones = 0;

  constructor(context?: AudioContext) {
    this.ownsContext = !context;
    this.ctx = context ?? new AudioContext({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    this.master.gain.value = 1;
    this.master.connect(this.ctx.destination);

    this.bus = this.ctx.createGain();
    this.bus.connect(this.master);

    this.vocalGain = this.ctx.createGain();
    this.vocalGain.gain.value = this.vocalVolume;
    this.vocalGain.connect(this.bus);

    this.instrumentalGain = this.ctx.createGain();
    this.instrumentalGain.gain.value = 1;
    this.instrumentalGain.connect(this.bus);
  }

  get context(): AudioContext {
    return this.ctx;
  }

  /** Master node — used by the optional mic mixer. */
  get outputNode(): AudioNode {
    return this.master;
  }

  get currentTrackId(): string | null {
    return this.trackId;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  get hasVocals(): boolean {
    return this.vocalBuffer !== null;
  }

  get durationSec(): number {
    return this.instrumentalBuffer?.duration ?? 0;
  }

  get positionSec(): number {
    if (!this.playing) return this.offsetSec;
    const elapsed = this.ctx.currentTime - this.startedAtCtxSec;
    const duration = this.durationSec;
    const position = this.offsetSec + Math.max(0, elapsed);
    return duration > 0 ? Math.min(position, duration) : position;
  }

  /** Explicit disposal hook for callers that keep their own references. */
  static releaseAudioBuffer(buffer: AudioBuffer | null): null {
    return disposeAudioBuffer(buffer);
  }

  async loadFromUrls(track: StemTrackUrls, fetchImpl: typeof fetch = fetch): Promise<void> {
    const [instrumental, vocals] = await Promise.all([
      this.decodeUrl(track.instrumentalUrl, fetchImpl),
      track.vocalsUrl ? this.decodeUrl(track.vocalsUrl, fetchImpl).catch(() => null) : Promise.resolve(null),
    ]);
    if (!instrumental) throw new Error('โหลดไฟล์เสียงจากเอนจินไม่สำเร็จ');
    this.loadBuffers({ id: track.id, instrumental, vocals });
  }

  loadBuffers(track: StemTrackBuffers): void {
    if (this.disposed) throw new Error('stem player disposed');
    this.releaseBuffers();
    this.trackId = track.id;
    this.instrumentalBuffer = track.instrumental;
    this.vocalBuffer = track.vocals ?? null;
    this.offsetSec = 0;
    this.playing = false;
  }

  /** Stops sources and drops the decoded buffers for the previous track. */
  releaseBuffers(): void {
    this.stopSources();
    if (this.instrumentalSource) this.instrumentalSource.buffer = null;
    if (this.vocalSource) this.vocalSource.buffer = null;
    this.instrumentalSource = null;
    this.vocalSource = null;
    this.instrumentalBuffer = StemPlayer.releaseAudioBuffer(this.instrumentalBuffer);
    this.vocalBuffer = StemPlayer.releaseAudioBuffer(this.vocalBuffer);
    this.trackId = null;
    this.offsetSec = 0;
    this.playing = false;
  }

  async play(fromSec = this.offsetSec): Promise<void> {
    if (this.disposed || !this.instrumentalBuffer) return;
    if (this.ctx.state === 'suspended') await this.ctx.resume();

    const duration = this.durationSec;
    const startAt = Math.min(Math.max(0, fromSec), duration > 0 ? duration : fromSec);
    this.stopSources();

    this.instrumentalSource = this.createSource(this.instrumentalBuffer, this.instrumentalGain, startAt);
    if (this.vocalBuffer) {
      this.vocalSource = this.createSource(this.vocalBuffer, this.vocalGain, startAt);
    }

    this.offsetSec = startAt;
    this.startedAtCtxSec = this.ctx.currentTime;
    this.playing = true;
  }

  pause(): void {
    if (!this.playing) return;
    this.offsetSec = this.positionSec;
    this.stopSources();
    this.playing = false;
  }

  async seek(positionSec: number): Promise<void> {
    const duration = this.durationSec;
    const target = Math.min(Math.max(0, positionSec), duration > 0 ? duration : positionSec);
    if (this.playing) await this.play(target);
    else this.offsetSec = target;
  }

  setVocalVolume(volume: number): void {
    this.vocalVolume = clamp01(volume);
    this.vocalGain.gain.setTargetAtTime(this.vocalVolume, this.ctx.currentTime, 0.02);
  }

  getVocalVolume(): number {
    return this.vocalVolume;
  }

  setPitchSemitones(semitones: number): void {
    this.semitones = clampSemitones(semitones);
    if (this.pitchNode) {
      this.pitchNode.parameters.get('semitones')?.setValueAtTime(this.semitones, this.ctx.currentTime);
    } else {
      void this.ensurePitchNode();
    }
  }

  getPitchSemitones(): number {
    return this.semitones;
  }

  setMasterVolume(volume: number): void {
    this.master.gain.setTargetAtTime(clamp01(volume), this.ctx.currentTime, 0.02);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.releaseBuffers();
    this.pitchNode?.disconnect();
    this.pitchNode = null;
    this.vocalGain.disconnect();
    this.instrumentalGain.disconnect();
    this.bus.disconnect();
    this.master.disconnect();
    if (this.ownsContext) void this.ctx.close().catch(() => undefined);
  }

  private async ensurePitchNode(): Promise<void> {
    if (this.pitchNode || this.disposed) return;
    if (!this.pitchPending) {
      this.pitchPending = createPitchShiftNode(this.ctx, this.semitones)
        .then((node) => {
          if (this.disposed) {
            node?.disconnect();
            return;
          }
          if (!node) return;
          this.pitchNode = node;
          this.bus.disconnect();
          this.bus.connect(node);
          node.connect(this.master);
        })
        .catch(() => undefined)
        .finally(() => {
          this.pitchPending = null;
        });
    }
    await this.pitchPending;
  }

  private createSource(
    buffer: AudioBuffer,
    destination: AudioNode,
    offsetSec: number,
  ): AudioBufferSourceNode {
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(destination);
    source.onended = () => {
      if (this.instrumentalSource === source || this.vocalSource === source) {
        // Natural end of track: stop reporting "playing".
        if (this.positionSec >= this.durationSec - 0.05) this.playing = false;
      }
    };
    source.start(0, Math.max(0, offsetSec));
    return source;
  }

  private stopSources(): void {
    for (const source of [this.instrumentalSource, this.vocalSource]) {
      if (!source) continue;
      source.onended = null;
      try {
        source.stop();
      } catch {
        /* already stopped */
      }
      source.disconnect();
    }
    this.instrumentalSource = null;
    this.vocalSource = null;
  }

  private async decodeUrl(url: string, fetchImpl: typeof fetch): Promise<AudioBuffer | null> {
    const response = await fetchImpl(url, { credentials: 'omit', cache: 'force-cache' });
    if (!response.ok) return null;
    const bytes = await response.arrayBuffer();
    return this.ctx.decodeAudioData(bytes);
  }
}
