import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Cloudflare Pages serves the same headers from `public/_headers`.
// Both are required for WebGPU + SharedArrayBuffer (isolation) while still
// allowing the YouTube IFrame to load (credentialless, not require-corp).
const crossOriginIsolationHeaders: Record<string, string> = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    headers: crossOriginIsolationHeaders,
    // The shared wire contract lives in `contracts/` outside this root.
    fs: { allow: ['..', '../..'] },
    proxy: {
      // Dev-only convenience: talk to the local Python engine as same-origin LAN.
      '/api': { target: 'http://localhost:8765', changeOrigin: true, ws: true },
    },
  },
  preview: { headers: crossOriginIsolationHeaders },
  build: {
    target: 'es2022',
    assetsInlineLimit: 4096,
    chunkSizeWarningLimit: 26000,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
