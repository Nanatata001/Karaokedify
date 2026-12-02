import { describe, expect, it } from 'vitest';
import {
  describeEngineError,
  discoverEngine,
  DISCOVERY_TIMEOUTS,
  EngineClient,
  EngineHttpError,
  EngineUnavailableError,
  joinUrl,
  normalizeBase,
  PIN_HEADER,
  toWsUrl,
} from '../src/lib/engineClient';

interface Call {
  url: string;
  init?: RequestInit;
}

function jsonFetch(body: unknown, status = 200) {
  const calls: Call[] = [];
  const impl = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function rejectingFetch() {
  const calls: Call[] = [];
  const impl = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    throw new TypeError('Failed to fetch');
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const PING_OK = { ok: true, service: 'karaokedify-engine' };

describe('discoverEngine (4-step composite)', () => {
  it('prefers the same-origin LAN engine', async () => {
    const steps: string[] = [];
    const { impl, calls } = jsonFetch(PING_OK);

    const endpoint = await discoverEngine({
      sameOriginBase: 'https://karaoke.lan:5173',
      localhostBase: 'http://localhost:8765',
      tunnelUrl: 'https://demo.trycloudflare.com',
      fetchImpl: impl,
      onStep: (mode, ok) => steps.push(`${mode}:${ok}`),
    });

    expect(endpoint).toEqual({ mode: 'lan', baseUrl: 'https://karaoke.lan:5173' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://karaoke.lan:5173/api/ping');
    expect(steps).toEqual(['lan:true']);
  });

  it('falls back to localhost:8765 when the static host has no engine', async () => {
    const calls: string[] = [];
    const impl = (async (url: string) => {
      calls.push(String(url));
      if (String(url).startsWith('http://localhost:8765')) {
        return new Response(JSON.stringify(PING_OK), { status: 200 });
      }
      // Static hosts answer /api/ping with HTML, which must not count as a ping.
      return new Response('<!doctype html><html></html>', { status: 200 });
    }) as unknown as typeof fetch;

    const endpoint = await discoverEngine({
      sameOriginBase: 'https://karaokedify.pages.dev',
      localhostBase: 'http://localhost:8765',
      tunnelUrl: null,
      fetchImpl: impl,
    });

    expect(endpoint).toEqual({ mode: 'localhost', baseUrl: 'http://localhost:8765' });
    expect(calls).toEqual([
      'https://karaokedify.pages.dev/api/ping',
      'http://localhost:8765/api/ping',
    ]);
  });

  it('falls back to the tunnel URL last', async () => {
    const calls: string[] = [];
    const impl = (async (url: string) => {
      calls.push(String(url));
      if (String(url).startsWith('https://demo.trycloudflare.com')) {
        return new Response(JSON.stringify(PING_OK), { status: 200 });
      }
      throw new TypeError('offline');
    }) as unknown as typeof fetch;

    const endpoint = await discoverEngine({
      sameOriginBase: 'https://karaokedify.pages.dev',
      localhostBase: 'http://localhost:8765',
      tunnelUrl: 'https://demo.trycloudflare.com/',
      fetchImpl: impl,
    });

    expect(endpoint).toEqual({ mode: 'tunnel', baseUrl: 'https://demo.trycloudflare.com' });
    expect(calls).toHaveLength(3);
  });

  it('degrades to offline (Zero-Server) when nothing answers', async () => {
    const { impl, calls } = rejectingFetch();
    const steps: string[] = [];

    const endpoint = await discoverEngine({
      sameOriginBase: 'https://karaokedify.pages.dev',
      localhostBase: 'http://localhost:8765',
      tunnelUrl: 'https://demo.trycloudflare.com',
      fetchImpl: impl,
      onStep: (mode, ok) => steps.push(`${mode}:${ok}`),
    });

    expect(endpoint).toEqual({ mode: 'offline', baseUrl: '' });
    expect(calls).toHaveLength(3);
    expect(steps).toEqual(['lan:false', 'localhost:false', 'tunnel:false', 'offline:true']);
  });

  it('skips duplicate candidates (same-origin localhost dev)', async () => {
    const { impl, calls } = rejectingFetch();

    await discoverEngine({
      sameOriginBase: 'http://localhost:8765',
      localhostBase: 'http://localhost:8765',
      tunnelUrl: 'http://localhost:8765',
      fetchImpl: impl,
    });

    expect(calls).toHaveLength(1);
  });

  it('treats a 200 without the engine payload as a miss', async () => {
    const { impl } = jsonFetch({ ok: true });
    const endpoint = await discoverEngine({
      sameOriginBase: 'https://karaokedify.pages.dev',
      localhostBase: '',
      tunnelUrl: null,
      fetchImpl: impl,
    });
    expect(endpoint.mode).toBe('offline');
  });

  it('aborts each probe after its own budget', async () => {
    const hanging = (async (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        );
      })) as unknown as typeof fetch;

    const started = Date.now();
    const endpoint = await discoverEngine({
      sameOriginBase: 'https://karaokedify.pages.dev',
      localhostBase: 'http://localhost:8765',
      tunnelUrl: null,
      fetchImpl: hanging,
      timeouts: { sameOriginMs: 20, localhostMs: 20 },
    });

    expect(endpoint.mode).toBe('offline');
    expect(Date.now() - started).toBeGreaterThanOrEqual(30);
  });

  it('keeps the documented 500 / 500 / 1500 ms budgets', () => {
    expect(DISCOVERY_TIMEOUTS).toEqual({ sameOriginMs: 500, localhostMs: 500, tunnelMs: 1500 });
  });
});

describe('URL helpers', () => {
  it('joins base URLs without doubling slashes', () => {
    expect(joinUrl('http://localhost:8765/', '/api/ping')).toBe('http://localhost:8765/api/ping');
    expect(joinUrl('', '/api/ping')).toBe('/api/ping');
  });

  it('normalizes only http(s) bases', () => {
    expect(normalizeBase('http://192.168.1.10:8765/')).toBe('http://192.168.1.10:8765');
    expect(normalizeBase('  https://demo.trycloudflare.com  ')).toBe('https://demo.trycloudflare.com');
    expect(normalizeBase('ftp://nope')).toBeNull();
    expect(normalizeBase('')).toBeNull();
    expect(normalizeBase(null)).toBeNull();
  });

  it('builds the room socket URL with wss and the PIN', () => {
    expect(toWsUrl('https://demo.trycloudflare.com', '/ws/room', 'pin-1')).toBe(
      'wss://demo.trycloudflare.com/ws/room?pin=pin-1',
    );
    expect(toWsUrl('http://localhost:8765')).toBe('ws://localhost:8765/ws/room');
    expect(toWsUrl('')).toBe('');
  });
});

describe('EngineClient', () => {
  it('sends the PIN header on every call', async () => {
    const { impl, calls } = jsonFetch({ videoId: 'dQw4w9WgXcQ', source: 'none', offsetSec: 0, lines: [] });
    const client = new EngineClient('http://localhost:8765/', 'pin-123', impl);

    await client.lyrics('dQw4w9WgXcQ');

    expect(calls[0].url).toBe('http://localhost:8765/api/lyrics/dQw4w9WgXcQ');
    const headers = new Headers(calls[0].init?.headers);
    expect(headers.get(PIN_HEADER)).toBe('pin-123');
  });

  it('posts camelCase JSON when queueing a song', async () => {
    const { impl, calls } = jsonFetch({ id: 'job-1' });
    const client = new EngineClient('http://localhost:8765', 'pin', impl);

    await client.submit({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      tier: 'studio',
      studioVocalMode: 'clean_instrumental',
      ultraOverlap: true,
      singerName: 'บีม',
    });

    const body = JSON.parse(String(calls[0].init?.body)) as Record<string, unknown>;
    expect(body).toEqual({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      tier: 'studio',
      studioVocalMode: 'clean_instrumental',
      ultraOverlap: true,
      singerName: 'บีม',
    });
    expect(Object.keys(body).some((key) => key.includes('_'))).toBe(false);
    expect(new Headers(calls[0].init?.headers).get('Content-Type')).toContain('application/json');
  });

  it('builds the search query with URLSearchParams', async () => {
    const { impl, calls } = jsonFetch([]);
    const client = new EngineClient('http://localhost:8765', '', impl);

    await client.search('  เพลงไทย  ', 5);

    const url = new URL(calls[0].url);
    expect(url.pathname).toBe('/api/search');
    expect(url.searchParams.get('q')).toBe('เพลงไทย');
    expect(url.searchParams.get('limit')).toBe('5');
  });

  it('skips the network for a blank search', async () => {
    const { impl, calls } = jsonFetch([]);
    const client = new EngineClient('http://localhost:8765', '', impl);

    expect(await client.search('   ')).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('throws EngineUnavailableError when offline', async () => {
    const client = new EngineClient('', '', rejectingFetch().impl);
    expect(client.live).toBe(false);
    await expect(client.capabilities()).rejects.toBeInstanceOf(EngineUnavailableError);
    expect(describeEngineError(new EngineUnavailableError())).toContain('ยังไม่ได้เชื่อมต่อเอนจิน');
  });

  it('maps HTTP failures to EngineHttpError with a Thai message', async () => {
    const impl = (async () => new Response('forbidden', { status: 403 })) as unknown as typeof fetch;
    const client = new EngineClient('http://localhost:8765', 'bad', impl);

    const error = await client.capabilities().catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(EngineHttpError);
    expect((error as EngineHttpError).status).toBe(403);
    expect(describeEngineError(error)).toContain('PIN');
  });

  it('accepts 204 responses from void endpoints', async () => {
    const impl = (async () => new Response(null, { status: 204 })) as unknown as typeof fetch;
    const client = new EngineClient('http://localhost:8765', 'pin', impl);
    await expect(client.control({ action: 'play' })).resolves.toBeUndefined();
  });

  it('exposes the socket URL for the room store', () => {
    const client = new EngineClient('https://demo.trycloudflare.com', 'pin-9');
    expect(client.wsUrl).toBe('wss://demo.trycloudflare.com/ws/room?pin=pin-9');
  });
});
