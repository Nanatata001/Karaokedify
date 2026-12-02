import { copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** MV3 needs the manifest at the bundle root, outside Rollup's graph. */
function copyManifest(): Plugin {
  return {
    name: 'karaokedify-copy-manifest',
    apply: 'build',
    closeBundle() {
      copyFileSync(resolve(import.meta.dirname, 'manifest.json'), resolve(import.meta.dirname, 'dist/manifest.json'));
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [copyManifest()],
  build: {
    target: 'chrome116',
    outDir: 'dist',
    emptyOutDir: true,
    modulePreload: false,
    rollupOptions: {
      input: {
        background: 'src/background.ts',
        content_youtube: 'src/content_youtube.ts',
        offscreen: 'offscreen.html',
        popup: 'popup.html',
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
});
