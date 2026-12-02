// Tier 1 "Instant" DSP: band-limited center-channel cancel.
//
// Mid/side subtraction removes anything panned dead centre (lead vocal), while
// a one-pole low-pass of the mid signal is added back so the bass line and kick
// (below ~150 Hz) survive. No GPU, no download, 0 s wait.

export const DSP_WORKLET_NAME = 'karaokedify-center-cancel';
export const CENTER_CANCEL_CROSSOVER_HZ = 150;

export const DSP_WORKLET_SOURCE = `
class KaraokedifyCenterCancel extends AudioWorkletProcessor {
  constructor() {
    super();
    this.crossover = ${CENTER_CANCEL_CROSSOVER_HZ};
    this.coefficient = 1 - Math.exp((-2 * Math.PI * this.crossover) / sampleRate);
    this.lowLeft = 0;
    this.lowRight = 0;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const inputLeft = input && input[0] ? input[0] : null;
    const inputRight = input && input[1] ? input[1] : inputLeft;
    const outputLeft = output[0];
    const outputRight = output.length > 1 ? output[1] : output[0];
    const frames = outputLeft.length;

    for (let i = 0; i < frames; i += 1) {
      const left = inputLeft ? inputLeft[i] : 0;
      const right = inputRight ? inputRight[i] : left;
      const mid = (left + right) * 0.5;
      const side = (left - right) * 0.5;

      this.lowLeft += this.coefficient * (mid - this.lowLeft);
      this.lowRight += this.coefficient * (mid - this.lowRight);

      outputLeft[i] = side + this.lowLeft;
      outputRight[i] = -side + this.lowRight;
    }

    return true;
  }
}

registerProcessor('${DSP_WORKLET_NAME}', KaraokedifyCenterCancel);
`;

/**
 * Pure, dependency-free version of the same DSP so a decoded file can be
 * processed offline (and unit-tested) without an AudioWorklet.
 */
export function centerCancelChannels(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  crossoverHz = CENTER_CANCEL_CROSSOVER_HZ,
): { left: Float32Array; right: Float32Array } {
  const frames = Math.min(left.length, right.length);
  const outLeft = new Float32Array(frames);
  const outRight = new Float32Array(frames);
  const coefficient = 1 - Math.exp((-2 * Math.PI * crossoverHz) / Math.max(1, sampleRate));
  let low = 0;

  for (let i = 0; i < frames; i += 1) {
    const mid = (left[i] + right[i]) * 0.5;
    const side = (left[i] - right[i]) * 0.5;
    low += coefficient * (mid - low);
    outLeft[i] = side + low;
    outRight[i] = -side + low;
  }

  return { left: outLeft, right: outRight };
}

const loadedContexts = new WeakSet<BaseAudioContext>();

async function ensureDspModule(ctx: BaseAudioContext): Promise<boolean> {
  if (loadedContexts.has(ctx)) return true;
  const worklet = (ctx as AudioContext).audioWorklet;
  if (!worklet) return false;
  const url = URL.createObjectURL(new Blob([DSP_WORKLET_SOURCE], { type: 'application/javascript' }));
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

/** Returns null when AudioWorklet is unavailable — callers then pass audio through. */
export async function createCenterCancelNode(ctx: BaseAudioContext): Promise<AudioWorkletNode | null> {
  const ready = await ensureDspModule(ctx);
  if (!ready) return null;
  return new AudioWorkletNode(ctx, DSP_WORKLET_NAME, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: 'explicit',
    channelInterpretation: 'speakers',
  });
}
