import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..');

function readManifest(path: string): Record<string, any> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, any>;
}

const manifest = readManifest(resolve(ROOT, 'manifest.json'));

describe('MV3 manifest', () => {
  it('declares Manifest V3 with the minimal permission set', () => {
    expect(manifest.manifest_version).toBe(3);
    expect(new Set(manifest.permissions)).toEqual(
      new Set(['activeTab', 'tabCapture', 'offscreen', 'storage', 'contextMenus']),
    );
  });

  it('limits host access to the local engine and YouTube', () => {
    expect(manifest.host_permissions).toEqual([
      'http://localhost/*',
      'http://127.0.0.1/*',
      '*://*.youtube.com/*',
      '*://music.youtube.com/*',
    ]);
  });

  it('wires the module service worker, popup and YouTube content script', () => {
    expect(manifest.background).toEqual({ service_worker: 'background.js', type: 'module' });
    expect(manifest.action.default_popup).toBe('popup.html');
    expect(manifest.content_scripts).toHaveLength(1);
    expect(manifest.content_scripts[0].js).toEqual(['content_youtube.js']);
    expect(manifest.content_scripts[0].matches).toContain('*://*.youtube.com/*');
  });

  it('ships an identical manifest inside dist once built', () => {
    const distManifest = resolve(ROOT, 'dist/manifest.json');
    if (!existsSync(distManifest)) return;
    expect(readManifest(distManifest)).toEqual(manifest);
  });
});
