import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BridgeError,
  HttpApi,
  PIN_HEADER,
  REQUEST_TIMEOUT_MS,
  buildWebAppUrl,
  createCompositeBridge,
  normalizeBaseUrl,
  parseYouTubeVideoId,
  type BridgeConfig,
} from '../src/bridge';

const CONFIG: BridgeConfig = {
  engineUrl: 'http://localhost:8765',
  tunnelUrl: 'https://karaokedify-demo.trycloudflare.com',
  webAppUrl: 'https://karaokedify.pages.dev',
  pin: 's3cret-pin',
};

const VIDEO_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** fetch stub that never resolves until its AbortSignal fires. */
function hangingFetch(): typeof fetch {
  return vi.fn(
    (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('The operation was aborted.', 'AbortError')),
        );
      }),
  ) as unknown as typeof fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('HttpApi timeout', () => {
  it('uses a 500ms deadline', () => {
    expect(REQUEST_TIMEOUT_MS).toBe(500);
  });

  it('aborts the request at 500ms and surfaces TIMEOUT', async () => {
    vi.useFakeTimers();
    const api = new HttpApi('http://localhost:8765', 's3cret-pin', hangingFetch());

    let settled = false;
    let failure: unknown = null;
    const request = api.ping().then(
      (value) => {
        settled = true;
        return value;
      },
      (error: unknown) => {
        settled = true;
        failure = error;
      },
    );

    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await request;

    expect(settled).toBe(true);
    expect(failure).toBeInstanceOf(BridgeError);
    expect((failure as BridgeError).code).toBe('TIMEOUT');
  });
});

describe('HttpApi headers and payloads', () => {
  it('sends the PIN header on ping', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ ok: true, service: 'karaokedify-engine' }),
    ) as unknown as typeof fetch;

    const api = new HttpApi('http://localhost:8765', 's3cret-pin', fetchMock);
    await api.ping();

    const [url, init] = (fetchMock as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(url).toBe('http://localhost:8765/api/ping');
    expect(init.method).toBe('GET');
    expect((init.headers as Record<string, string>)[PIN_HEADER]).toBe('s3cret-pin');
  });

  it('sends the PIN header and camelCase body on enqueue', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ id: 'job-1', status: 'queued' }),
    ) as unknown as typeof fetch;

    const api = new HttpApi('http://localhost:8765', 's3cret-pin', fetchMock);
    await api.enqueue({ url: VIDEO_URL, tier: 'studio', studioVocalMode: 'keep_backing', singerName: 'นก' });

    const [url, init] = (fetchMock as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(url).toBe('http://localhost:8765/api/queue');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)[PIN_HEADER]).toBe('s3cret-pin');

    const body = JSON.parse(init.body as string);
    expect(body).toEqual({
      url: VIDEO_URL,
      tier: 'studio',
      studioVocalMode: 'keep_backing',
      singerName: 'นก',
    });
  });

  it('omits the PIN header when no PIN is configured', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true, service: 'karaokedify-engine' })) as unknown as typeof fetch;
    await new HttpApi('http://localhost:8765', '', fetchMock).ping();

    const [, init] = (fetchMock as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect((init.headers as Record<string, string>)[PIN_HEADER]).toBeUndefined();
  });

  it('maps a non-2xx response to HTTP with the status code', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ detail: 'bad pin' }, 403)) as unknown as typeof fetch;
    await expect(new HttpApi('http://localhost:8765', 'wrong', fetchMock).ping()).rejects.toMatchObject({
      code: 'HTTP',
      status: 403,
    });
  });
});

describe('CompositeBridge fallback chain', () => {
  it('falls back from localhost to the tunnel URL', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('http://localhost:8765')) throw new TypeError('Failed to fetch');
      return jsonResponse({ id: 'job-2', url: VIDEO_URL });
    }) as unknown as typeof fetch;
    const openWebApp = vi.fn();

    const bridge = createCompositeBridge({
      loadConfig: async () => CONFIG,
      openWebApp,
      fetchImpl: fetchMock,
    });

    const outcome = await bridge.enqueue({ url: VIDEO_URL, tier: 'fast_gpu' });

    expect(outcome.transport).toBe('tunnel');
    expect(outcome.queueItem).toMatchObject({ id: 'job-2' });
    expect(openWebApp).not.toHaveBeenCalled();

    const urls = (fetchMock as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls.map(([url]) => url);
    expect(urls).toEqual([
      'http://localhost:8765/api/queue',
      `${CONFIG.tunnelUrl}/api/queue`,
    ]);
  });

  it('opens the Cloudflare Pages app with ?url= when both engines fail', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    const openWebApp = vi.fn();

    const bridge = createCompositeBridge({
      loadConfig: async () => CONFIG,
      openWebApp,
      fetchImpl: fetchMock,
    });

    const outcome = await bridge.enqueue({ url: VIDEO_URL, tier: 'fast_gpu' });

    expect(outcome.transport).toBe('web');
    expect(openWebApp).toHaveBeenCalledTimes(1);
    expect(openWebApp).toHaveBeenCalledWith(
      `https://karaokedify.pages.dev/?url=${encodeURIComponent(VIDEO_URL)}`,
    );
    expect(outcome.webUrl).toBe(openWebApp.mock.calls[0][0]);
  });

  it('skips an empty tunnel URL and goes straight to the web app', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    const openWebApp = vi.fn();

    const bridge = createCompositeBridge({
      loadConfig: async () => ({ ...CONFIG, tunnelUrl: '' }),
      openWebApp,
      fetchImpl: fetchMock,
    });

    const outcome = await bridge.enqueue({ url: VIDEO_URL, tier: 'fast_gpu' });
    expect(outcome.transport).toBe('web');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports the transport and latency from ping', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ ok: true, service: 'karaokedify-engine' }),
    ) as unknown as typeof fetch;

    const bridge = createCompositeBridge({
      loadConfig: async () => CONFIG,
      openWebApp: vi.fn(),
      fetchImpl: fetchMock,
    });

    const outcome = await bridge.ping();
    expect(outcome.transport).toBe('local');
    expect(outcome.response).toEqual({ ok: true, service: 'karaokedify-engine' });
    expect(outcome.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('throws NETWORK when no engine answers a ping', async () => {
    const bridge = createCompositeBridge({
      loadConfig: async () => ({ ...CONFIG, tunnelUrl: '' }),
      openWebApp: vi.fn(),
      fetchImpl: (async () => {
        throw new TypeError('Failed to fetch');
      }) as unknown as typeof fetch,
    });

    await expect(bridge.ping()).rejects.toMatchObject({ code: 'NETWORK' });
  });
});

describe('URL helpers', () => {
  it('accepts loopback http and https tunnels only', () => {
    expect(normalizeBaseUrl('http://localhost:8765/')).toBe('http://localhost:8765');
    expect(normalizeBaseUrl('http://127.0.0.1:8765')).toBe('http://127.0.0.1:8765');
    expect(normalizeBaseUrl('https://karaokedify-demo.trycloudflare.com/')).toBe(
      'https://karaokedify-demo.trycloudflare.com',
    );
    expect(normalizeBaseUrl('http://192.168.1.20:8765')).toBeNull();
    expect(normalizeBaseUrl('ftp://localhost:8765')).toBeNull();
    expect(normalizeBaseUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeBaseUrl('  ')).toBeNull();
  });

  it('parses watch, youtu.be, shorts and live links', () => {
    expect(parseYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(parseYouTubeVideoId('https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RD')).toBe('dQw4w9WgXcQ');
    expect(parseYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ?t=10')).toBe('dQw4w9WgXcQ');
    expect(parseYouTubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(parseYouTubeVideoId('https://www.youtube.com/live/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(parseYouTubeVideoId('https://evil.example/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(parseYouTubeVideoId('https://www.youtube.com/watch?v=short')).toBeNull();
  });

  it('builds the web fallback URL with the encoded song link', () => {
    expect(buildWebAppUrl('https://karaokedify.pages.dev', VIDEO_URL)).toBe(
      `https://karaokedify.pages.dev/?url=${encodeURIComponent(VIDEO_URL)}`,
    );
    expect(buildWebAppUrl('', VIDEO_URL)).toBe(
      `https://karaokedify.pages.dev/?url=${encodeURIComponent(VIDEO_URL)}`,
    );
  });
});
