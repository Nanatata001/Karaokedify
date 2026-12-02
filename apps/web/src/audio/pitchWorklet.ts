// Tempo-preserving pitch shift (±6 semitones) as an AudioWorklet.
//
// Method: two crossfaded taps read a ring buffer at a swept delay. Because the
// average delay is constant, playback duration (and therefore MV sync) never
// changes — only the pitch does. The same node is shared by both stems, so the
// vocal and instrumental can never drift apart.

export const PITCH_WORKLET_NAME = 'karaokedify-pitch-shift';
export const PITCH_SEMITONE_LIMIT = 6;
/** Grain length. 60 ms keeps vibrato artefacts low at ±6 semitones. */
export const PITCH_GRAIN_SEC = 0.06;

export function clampSemitones(value: number, limit = PITCH_SEMITONE_LIMIT): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(limit, Math.max(-limit, value));
}

export const PITCH_WORKLET_SOURCE = `
class KaraokedifyPitchShift extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'semitones', defaultValue: 0, minValue: -6, maxValue: 6, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.grain = Math.max(256, Math.round(sampleRate * ${PITCH_GRAIN_SEC}));
    this.size = 1;
    while (this.size < this.grain * 2 + 8) this.size *= 2;
    this.mask = this.size - 1;
    this.ringLeft = new Float32Array(this.size);
    this.ringRight = new Float32Array(this.size);
    this.writeIndex = 0;
    this.phase = 0;
  }

  read(ring, delaySamples) {
    let position = this.writeIndex - delaySamples;
    while (position < 0) position += this.size;
    const index = Math.floor(position) & this.mask;
    const next = (index + 1) & this.mask;
    const frac = position - Math.floor(position);
    return ring[index] * (1 - frac) + ring[next] * frac;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const inputLeft = input && input[0] ? input[0] : null;
    const inputRight = input && input[1] ? input[1] : inputLeft;
    const outputLeft = output[0];
    const outputRight = output.length > 1 ? output[1] : output[0];
    const frames = outputLeft.length;

    const semitones = parameters.semitones && parameters.semitones.length
      ? parameters.semitones[0]
      : 0;
    const bypass = Math.abs(semitones) < 0.01;
    const ratio = Math.pow(2, semitones / 12);
    const step = bypass ? 0 : (1 - ratio) / this.grain;

    for (let i = 0; i < frames; i += 1) {
      const left = inputLeft ? inputLeft[i] : 0;
      const right = inputRight ? inputRight[i] : left;
      this.ringLeft[this.writeIndex] = left;
      this.ringRight[this.writeIndex] = right;

      if (bypass) {
        outputLeft[i] = left;
        outputRight[i] = right;
      } else {
        const phaseA = this.phase;
        let phaseB = this.phase + 0.5;
        if (phaseB >= 1) phaseB -= 1;
        const weightA = Math.sin(Math.PI * phaseA);
        const weightB = Math.sin(Math.PI * phaseB);
        const norm = weightA + weightB > 1e-4 ? 1 / (weightA + weightB) : 0;

        const delayA = phaseA * this.grain;
        const delayB = phaseB * this.grain;

        outputLeft[i] =
          (weightA * this.read(this.ringLeft, delayA) + weightB * this.read(this.ringLeft, delayB)) * norm;
        outputRight[i] =
          (weightA * this.read(this.ringRight, delayA) + weightB * this.read(this.ringRight, delayB)) * norm;

        this.phase += step;
        if (this.phase >= 1) this.phase -= 1;
        else if (this.phase < 0) this.phase += 1;
      }

      this.writeIndex = (this.writeIndex + 1) & this.mask;
    }

    return true;
  }
}

registerProcessor('${PITCH_WORKLET_NAME}', KaraokedifyPitchShift);
`;

const loadedContexts = new WeakSet<BaseAudioContext>();

async function ensurePitchModule(ctx: BaseAudioContext): Promise<boolean> {
  if (loadedContexts.has(ctx)) return true;
  const worklet = (ctx as AudioContext).audioWorklet;
  if (!worklet) return false;
  const url = URL.createObjectURL(
    new Blob([PITCH_WORKLET_SOURCE], { type: 'application/javascript' }),
  );
  try {
    await worklet.addModule(url);
    loadedContexts.add(ctx);
    return true;
  } catch {
    return false;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Returns null when AudioWorklet is unavailable — callers then bypass the node. */
export async function createPitchShiftNode(
  ctx: BaseAudioContext,
  semitones = 0,
): Promise<AudioWorkletNode | null> {
  const ready = await ensurePitchModule(ctx);
  if (!ready) return null;
  return new AudioWorkletNode(ctx, PITCH_WORKLET_NAME, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: 'explicit',
    channelInterpretation: 'speakers',
    parameterData: { semitones: clampSemitones(semitones) },
  });
}
