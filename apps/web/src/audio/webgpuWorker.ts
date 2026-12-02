// Tier 2 "Zero-Server" WebGPU separation.
//
// - `onnxruntime-web` is imported *lazily* (never statically), so `/remote` and
//   the initial bundle stay tiny.
// - HTDemucs runs in 21 blocks to bound VRAM; each block is accumulated into
//   the output buffers.
// - Results are cached in IndexedDB keyed by videoId (second play = instant).
// - `session.release()` runs in a `finally` block, immediately after separation
//   (AGENTS.md §3.6 — never hold GPU memory between songs).
import { hasWebGpu as detectWebGpu } from '../lib/webgpuSupport';

export const HTDEMUCS_BLOCK_COUNT = 21;
export const WEBGPU_DB_NAME = 'karaokedify-webgpu';
export const WEBGPU_DB_VERSION = 1;
export const WEBGPU_STORE = 'stems';
export const WEBGPU_CACHE_VERSION = 1;

/** Lazily loaded from the CDN so `onnxruntime-web` never enters the bundle. */
export const DEFAULT_ORT_MODULE_URL =
  'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.0/dist/ort.webgpu.bundle.min.js';

export type WebGpuBackend = 'webgpu' | 'wasm';

interface OrtTensorLike {
  data: Float32Array;
  dims: number[];
}

interface OrtSessionLike {
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensorLike>>;
  release?: () => Promise<void>;
  inputNames?: string[];
  outputNames?: string[];
}

interface OrtModuleLike {
  env: { wasm: { numThreads: number } };
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => unknown;
  InferenceSession: {
    create(model: string, options?: Record<string, unknown>): Promise<OrtSessionLike>;
  };
}

export interface WebGpuSeparationRequest {
  videoId: string;
  /** Planar channels, e.g. [left, right]. */
  channels: Float32Array[];
  sampleRate: number;
  /** URL of the exported HTDemucs ONNX model. */
  modelUrl: string;
  onProgress?: (completedBlocks: number, totalBlocks: number) => void;
  signal?: AbortSignal;
  ortModuleUrl?: string;
  useCache?: boolean;
}

export interface WebGpuSeparationResult {
  instrumental: Float32Array[];
  vocals: Float32Array[];
  backend: WebGpuBackend;
  cacheHit: boolean;
  blocks: number;
}

export interface StemCacheEntry {
  instrumental: Float32Array[];
  vocals: Float32Array[];
  sampleRate: number;
  backend: WebGpuBackend;
}

export interface BlockRange {
  start: number;
  end: number;
}

/** Splits `totalSamples` into `blockCount` near-equal, gap-free blocks. */
export function planBlocks(totalSamples: number, blockCount = HTDEMUCS_BLOCK_COUNT): BlockRange[] {
  const total = Math.max(0, Math.floor(totalSamples));
  const count = Math.max(1, Math.min(Math.floor(blockCount) || 1, total || 1));
  const base = Math.floor(total / count);
  const remainder = total % count;
  const blocks: BlockRange[] = [];
  let cursor = 0;
  for (let i = 0; i < count; i += 1) {
    const size = base + (i < remainder ? 1 : 0);
    blocks.push({ start: cursor, end: cursor + size });
    cursor += size;
  }
  return blocks;
}

export function hasWebGpu(): boolean {
  return detectWebGpu();
}

export async function loadOrtModule(url: string = DEFAULT_ORT_MODULE_URL): Promise<OrtModuleLike> {
  // @vite-ignore keeps the specifier dynamic: nothing is pre-bundled.
  const module = (await import(/* @vite-ignore */ url)) as OrtModuleLike;
  return module;
}

function cacheKey(videoId: string): string {
  return `v${WEBGPU_CACHE_VERSION}:${videoId}`;
}

function openCacheDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const request = indexedDB.open(WEBGPU_DB_NAME, WEBGPU_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(WEBGPU_STORE)) db.createObjectStore(WEBGPU_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

export async function readStemCache(videoId: string): Promise<StemCacheEntry | null> {
  const db = await openCacheDb();
  if (!db) return null;
  try {
    return await new Promise<StemCacheEntry | null>((resolve) => {
      const tx = db.transaction(WEBGPU_STORE, 'readonly');
      const request = tx.objectStore(WEBGPU_STORE).get(cacheKey(videoId));
      request.onsuccess = () => resolve((request.result as StemCacheEntry | undefined) ?? null);
      request.onerror = () => resolve(null);
    });
  } finally {
    db.close();
  }
}

export async function writeStemCache(videoId: string, entry: StemCacheEntry): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(WEBGPU_STORE, 'readwrite');
      tx.objectStore(WEBGPU_STORE).put(entry, cacheKey(videoId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } finally {
    db.close();
  }
}

export async function clearStemCache(): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(WEBGPU_STORE, 'readwrite');
      tx.objectStore(WEBGPU_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    db.close();
  }
}

function accumulate(
  output: Float32Array,
  block: OrtTensorLike,
  blockOffset: number,
  sourceIndex: number,
  channel: number,
  channels: number,
) {
  const frames = block.dims[3] ?? 0;
  const data = block.data;
  for (let i = 0; i < frames; i += 1) {
    const from = ((sourceIndex * channels + channel) * frames) + i;
    output[blockOffset + i] += data[from] ?? 0;
  }
}

/**
 * Runs HTDemucs on the WebGPU EP (falls back to WASM), block by block, and
 * returns 2-channel instrumental/vocal buffers. Throws on any unusable model
 * output so the caller can fall back to Tier 1 instead of playing silence.
 */
export async function separateOnWebGpu(
  request: WebGpuSeparationRequest,
): Promise<WebGpuSeparationResult> {
  const channels = request.channels.filter((channel) => channel.length > 0);
  if (channels.length === 0) throw new Error('ไม่มีข้อมูลเสียงสำหรับแยกเสียง');

  if (request.useCache !== false) {
    const cached = await readStemCache(request.videoId);
    if (cached) {
      return {
        instrumental: cached.instrumental,
        vocals: cached.vocals,
        backend: cached.backend,
        cacheHit: true,
        blocks: 0,
      };
    }
  }

  const ort = await loadOrtModule(request.ortModuleUrl);
  // 1 thread keeps us off SharedArrayBuffer for the WASM fallback path.
  ort.env.wasm.numThreads = 1;

  const preferred: WebGpuBackend = hasWebGpu() ? 'webgpu' : 'wasm';
  const createSession = (backend: WebGpuBackend) =>
    ort.InferenceSession.create(request.modelUrl, {
      executionProviders: backend === 'webgpu' ? ['webgpu', 'wasm'] : ['wasm'],
      graphOptimizationLevel: 'all',
    });

  async function createSessionWithFallback(): Promise<{
    session: OrtSessionLike;
    backend: WebGpuBackend;
  }> {
    try {
      return { session: await createSession(preferred), backend: preferred };
    } catch (error) {
      if (preferred === 'wasm') throw error;
      return { session: await createSession('wasm'), backend: 'wasm' };
    }
  }

  const created = await createSessionWithFallback();
  const session = created.session;
  const backend = created.backend;

  const totalSamples = channels[0].length;
  const channelCount = channels.length;
  const blocks = planBlocks(totalSamples, HTDEMUCS_BLOCK_COUNT);
  const instrumental = Array.from({ length: channelCount }, () => new Float32Array(totalSamples));
  const vocals = Array.from({ length: channelCount }, () => new Float32Array(totalSamples));
  const inputName = session.inputNames?.[0] ?? 'mix';

  try {
    for (let index = 0; index < blocks.length; index += 1) {
      if (request.signal?.aborted) throw new Error('ยกเลิกการแยกเสียงแล้ว');
      const block = blocks[index];
      const frames = block.end - block.start;
      if (frames <= 0) continue;

      const planar = new Float32Array(channelCount * frames);
      for (let channel = 0; channel < channelCount; channel += 1) {
        planar.set(channels[channel].subarray(block.start, block.end), channel * frames);
      }

      const tensor = new ort.Tensor('float32', planar, [1, channelCount, frames]);
      const outputs = await session.run({ [inputName]: tensor });
      const outputName = session.outputNames?.[0] ?? Object.keys(outputs)[0];
      const output = outputs[outputName];
      if (!output || output.dims.length !== 4) {
        throw new Error('รูปแบบผลลัพธ์ของโมเดลไม่ถูกต้อง');
      }

      const [, sources, outChannels] = output.dims;
      const vocalIndex = sources - 1;
      for (let channel = 0; channel < channelCount; channel += 1) {
        for (let source = 0; source < sources; source += 1) {
          const target = source === vocalIndex ? vocals[channel] : instrumental[channel];
          accumulate(target, output, block.start, source, channel, outChannels);
        }
      }

      request.onProgress?.(index + 1, blocks.length);
    }
  } finally {
    // Release the GPU session the moment separation finishes.
    await session.release?.().catch(() => undefined);
  }

  const result: WebGpuSeparationResult = {
    instrumental,
    vocals,
    backend,
    cacheHit: false,
    blocks: blocks.length,
  };

  if (request.useCache !== false) {
    await writeStemCache(request.videoId, {
      instrumental,
      vocals,
      sampleRate: request.sampleRate,
      backend,
    });
  }

  return result;
}
