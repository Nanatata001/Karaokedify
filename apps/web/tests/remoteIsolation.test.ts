// Guard rail for AGENTS.md §3.6: the mobile `/remote` page must never pull
// `audio/*` or `onnxruntime-web` into its chunk (mobile RAM budget).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

const IMPORT_RE = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;
const RESOLVE_SUFFIXES = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];

function resolveSpecifier(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), specifier);
  for (const suffix of RESOLVE_SUFFIXES) {
    const candidate = `${base}${suffix}`;
    if (existsSync(candidate) && !candidate.endsWith('/')) {
      const extension = extname(candidate);
      if (extension === '.ts' || extension === '.tsx') return candidate;
    }
  }
  return null;
}

function collectModuleGraph(entry: string): { files: string[]; specifiers: string[] } {
  const files = new Set<string>();
  const specifiers = new Set<string>();
  const queue = [entry];

  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (files.has(file)) continue;
    files.add(file);
    const code = readFileSync(file, 'utf8');
    IMPORT_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = IMPORT_RE.exec(code)) !== null) {
      const specifier = match[1];
      specifiers.add(specifier);
      const resolved = resolveSpecifier(file, specifier);
      if (resolved) queue.push(resolved);
    }
  }

  return { files: [...files], specifiers: [...specifiers] };
}

describe('/remote isolation', () => {
  const entry = resolve(SRC, 'pages/RemotePage.tsx');
  const graph = collectModuleGraph(entry);

  it('exists and is a real module graph', () => {
    expect(existsSync(entry)).toBe(true);
    expect(graph.files.length).toBeGreaterThan(3);
  });

  it('never imports audio/* modules', () => {
    const audioFiles = graph.files.filter((file) => /[\\/]audio[\\/]/.test(file));
    expect(audioFiles).toEqual([]);
    const audioSpecifiers = graph.specifiers.filter((specifier) => specifier.includes('audio/'));
    expect(audioSpecifiers).toEqual([]);
  });

  it('never imports onnxruntime-web or the WebGPU worker', () => {
    const forbidden = graph.specifiers.filter(
      (specifier) => specifier.includes('onnxruntime-web') || specifier.includes('webgpuWorker'),
    );
    expect(forbidden).toEqual([]);
  });

  it('does not pull the qrcode encoder (that is the TV/studio job)', () => {
    expect(graph.specifiers).not.toContain('qrcode');
  });

  it('keeps Studio and TV out of the remote graph', () => {
    const pages = graph.files.filter((file) => /[\\/]pages[\\/]/.test(file));
    expect(pages).toEqual([entry]);
  });

  it('still shares the pure lib layer', () => {
    expect(graph.files.some((file) => file.endsWith('roomStore.ts'))).toBe(true);
    expect(graph.files.some((file) => file.endsWith('lrcParser.ts'))).toBe(true);
  });
});
