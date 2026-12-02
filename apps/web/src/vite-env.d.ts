/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional saved tunnel URL (Cloudflare Quick Tunnel) for the engine. */
  readonly VITE_ENGINE_TUNNEL_URL?: string;
  /** Optional default PIN baked at build time (never commit real PINs). */
  readonly VITE_ENGINE_PIN?: string;
  /** Optional HTDemucs ONNX model URL for the Zero-Server WebGPU tier. */
  readonly VITE_WEBGPU_MODEL_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
