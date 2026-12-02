import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const PUBLIC_DIR = resolve(__dirname, '../public');
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('PWA manifest and service worker', () => {
  it('ships a valid standalone manifest with 192 and 512 PNG icons', () => {
    const manifestPath = resolve(PUBLIC_DIR, 'manifest.webmanifest');
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));

    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/studio');
    expect(Array.isArray(manifest.icons)).toBe(true);

    for (const size of ['192x192', '512x512']) {
      const entry = manifest.icons.find((i: { sizes: string }) => i.sizes === size);
      expect(entry).toBeDefined();
      const iconPath = resolve(PUBLIC_DIR, entry.src.replace(/^\//, ''));
      expect(existsSync(iconPath)).toBe(true);
      const header = readFileSync(iconPath).subarray(0, 8);
      expect(header.equals(PNG_MAGIC)).toBe(true);
    }
  });

  it('bypasses /api/ and /ws/ in sw.js so live queue and stems are never cached', () => {
    const sw = readFileSync(resolve(PUBLIC_DIR, 'sw.js'), 'utf-8');
    expect(sw).toContain("'/api/'");
    expect(sw).toContain("'/ws/'");
    expect(sw).toContain('skipWaiting');
  });
});
