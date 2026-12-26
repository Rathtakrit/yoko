import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildPrecacheManifest,
  createServiceWorkerPlugin,
  renderServiceWorkerSource,
  shouldPrecacheFile,
} from './vite.config';

interface MockSwEnvOptions {
  scope?: string;
  fetchImpl: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  initialCaches?: Record<string, Record<string, Response>>;
}

function createMockSwEnv(swSource: string, options: MockSwEnvOptions) {
  const scope = options.scope ?? 'https://example.com/yoko/';
  const cacheMap = new Map<string, Map<string, Response>>();

  if (options.initialCaches) {
    for (const [name, entries] of Object.entries(options.initialCaches)) {
      const store = new Map<string, Response>();
      for (const [url, res] of Object.entries(entries)) {
        store.set(url, res);
      }
      cacheMap.set(name, store);
    }
  }

  const cachesMock = {
    async open(name: string) {
      let store = cacheMap.get(name);
      if (!store) {
        store = new Map<string, Response>();
        cacheMap.set(name, store);
      }
      return {
        async put(req: string | Request, res: Response) {
          const key = typeof req === 'string' ? req : req.url;
          store!.set(key, res);
        },
        async match(req: string | Request) {
          const key = typeof req === 'string' ? req : req.url;
          const hit = store!.get(key);
          return hit ? hit.clone() : undefined;
        },
      };
    },
    async keys() {
      return [...cacheMap.keys()];
    },
    async delete(name: string) {
      return cacheMap.delete(name);
    },
  };

  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const skipWaiting = vi.fn();
  const claim = vi.fn();
  const selfMock = {
    registration: { scope },
    location: { href: `${scope}sw.js` },
    clients: { claim },
    skipWaiting,
    addEventListener(type: string, cb: (event: unknown) => void) {
      const list = listeners.get(type) ?? [];
      list.push(cb);
      listeners.set(type, list);
    },
  };

  const fetchMock = vi.fn(options.fetchImpl);
  const fn = new Function(
    'self',
    'caches',
    'fetch',
    'Response',
    'Headers',
    'URL',
    'AbortController',
    'setTimeout',
    'clearTimeout',
    swSource,
  );
  fn(selfMock, cachesMock, fetchMock, Response, Headers, URL, AbortController, setTimeout, clearTimeout);

  async function dispatchLifecycle(type: 'install' | 'activate') {
    const waits: Array<Promise<unknown>> = [];
    for (const cb of listeners.get(type) ?? []) {
      cb({
        waitUntil(p: Promise<unknown>) {
          waits.push(p);
        },
      });
    }
    await Promise.all(waits);
  }

  async function dispatchFetch(
    url: string,
    init?: { method?: string; mode?: RequestMode; headers?: Record<string, string> },
  ): Promise<{ responded: boolean; response?: Response }> {
    const request = {
      url,
      method: init?.method ?? 'GET',
      mode: init?.mode ?? 'cors',
      headers: new Headers(init?.headers),
    };
    let responsePromise: Promise<Response> | null = null;
    for (const cb of listeners.get('fetch') ?? []) {
      cb({
        request,
        respondWith(p: Promise<Response> | Response) {
          responsePromise = Promise.resolve(p);
        },
      });
    }
    if (!responsePromise) return { responded: false };
    return { responded: true, response: await responsePromise };
  }

  return {
    cacheMap,
    fetchMock,
    skipWaiting,
    claim,
    dispatchLifecycle,
    dispatchFetch,
  };
}

const SW_TEMPLATE = readFileSync(resolve(process.cwd(), 'src/sw.js'), 'utf8');

describe('Vite service worker precache plugin helpers', () => {
  it('excludes sw.js, CNAME, source maps, txt files, and dotfiles', () => {
    expect(shouldPrecacheFile('index.html')).toBe(true);
    expect(shouldPrecacheFile('assets/index-abc123.js')).toBe(true);
    expect(shouldPrecacheFile('sounds/hihat.wav')).toBe(true);
    expect(shouldPrecacheFile('sw.js')).toBe(false);
    expect(shouldPrecacheFile('CNAME')).toBe(false);
    expect(shouldPrecacheFile('assets/index.js.map')).toBe(false);
    expect(shouldPrecacheFile('sounds/NOTICE.txt')).toBe(false);
    expect(shouldPrecacheFile('.DS_Store')).toBe(false);
    expect(shouldPrecacheFile('sounds/.keep')).toBe(false);
  });

  it('builds deterministic content-hashed manifests, deduplicates entries, and narrows hashedAssets to js/css', () => {
    const a = buildPrecacheManifest([
      { path: 'sounds/hihat.wav', content: new Uint8Array([1, 2, 3]) },
      { path: './index.html', content: '<script src="./assets/index-v1.js"></script>' },
      { path: 'assets/index-v1.js', content: 'console.log(1);' },
      { path: 'assets/index-v1.css', content: 'body{}' },
      { path: 'assets/logo-v1.svg', content: '<svg/>' },
      { path: 'sw.js', content: 'ignored' },
    ]);
    const b = buildPrecacheManifest([
      { path: 'assets/index-v1.js', content: 'console.log(0);' },
      { path: 'assets/index-v1.js', content: 'console.log(1);' },
      { path: 'assets/index-v1.css', content: 'body{}' },
      { path: 'assets/logo-v1.svg', content: '<svg/>' },
      { path: 'index.html', content: '<script src="./assets/index-v1.js"></script>' },
      { path: 'sounds/hihat.wav', content: new Uint8Array([1, 2, 3]) },
    ]);
    const c = buildPrecacheManifest([
      { path: 'assets/index-v1.js', content: 'console.log(2);' },
      { path: 'assets/index-v1.css', content: 'body{}' },
      { path: 'assets/logo-v1.svg', content: '<svg/>' },
      { path: 'index.html', content: '<script src="./assets/index-v1.js"></script>' },
      { path: 'sounds/hihat.wav', content: new Uint8Array([1, 2, 3]) },
    ]);

    expect(a.cacheName).toMatch(/^yoko-precache-[0-9a-f]{12}$/);
    expect(a).toEqual(b);
    expect(a.cacheName).not.toBe(c.cacheName);
    expect(a.precacheUrls).toEqual([
      './assets/index-v1.css',
      './assets/index-v1.js',
      './assets/logo-v1.svg',
      './index.html',
      './sounds/hihat.wav',
    ]);
    expect(a.hashedAssets).toEqual(['assets/index-v1.css', 'assets/index-v1.js']);
  });

  it('substitutes all placeholders and rejects templates missing sentinels', () => {
    const manifest = buildPrecacheManifest([
      { path: 'index.html', content: '<script src="./assets/app-1.js"></script>' },
      { path: 'assets/app-1.js', content: 'ok' },
    ]);
    const rendered = renderServiceWorkerSource(SW_TEMPLATE, manifest);
    expect(rendered).toContain(manifest.cacheName);
    expect(rendered).not.toContain('__YOKO_CACHE_NAME__');
    expect(rendered).not.toContain('__YOKO_PRECACHE_URLS__');
    expect(rendered).not.toContain('__YOKO_HASHED_ASSETS__');
    expect(() => renderServiceWorkerSource('const x = 1;', manifest)).toThrow(/placeholder/i);
  });

  it('collects publicDir files and emits rendered sw.js from createServiceWorkerPlugin()', () => {
    const tmpPublic = mkdtempSync(join(tmpdir(), 'yoko-sw-plugin-'));
    try {
      writeFileSync(join(tmpPublic, 'icon.svg'), '<svg/>');
      writeFileSync(join(tmpPublic, 'CNAME'), 'yoko.example.com');
      writeFileSync(join(tmpPublic, 'NOTICE.txt'), 'license');

      const plugin = createServiceWorkerPlugin();
      const configResolved = plugin.configResolved as (cfg: { publicDir: string; root: string }) => void;
      configResolved({ publicDir: tmpPublic, root: process.cwd() });

      const emitFile = vi.fn();
      const generateBundle = plugin.generateBundle as {
        order?: string;
        handler: (
          this: { emitFile: typeof emitFile },
          opts: unknown,
          bundle: Record<string, unknown>,
        ) => void;
      };
      expect(plugin.enforce).toBe('post');
      expect(generateBundle.order).toBe('post');
      generateBundle.handler.call(
        { emitFile },
        {},
        {
          'index.html': { type: 'asset', source: '<script src="./assets/index-abc.js"></script>' },
          'assets/index-abc.js': { type: 'chunk', code: 'export const x = 1;' },
          'assets/index-def.css': { type: 'asset', source: 'body{}' },
        },
      );

      expect(emitFile).toHaveBeenCalledTimes(1);
      const emitted = emitFile.mock.calls[0][0] as { type: string; fileName: string; source: string };
      expect(emitted.type).toBe('asset');
      expect(emitted.fileName).toBe('sw.js');
      expect(emitted.source).toMatch(/const CACHE_NAME = "yoko-precache-[0-9a-f]{12}";/);
      expect(emitted.source).toContain('"./assets/index-abc.js"');
      expect(emitted.source).toContain('"./assets/index-def.css"');
      expect(emitted.source).toContain('"./icon.svg"');
      expect(emitted.source).toContain('"./index.html"');
      expect(emitted.source).not.toContain('CNAME');
      expect(emitted.source).not.toContain('NOTICE.txt');
    } finally {
      rmSync(tmpPublic, { recursive: true, force: true });
    }
  });
});

describe('rendered service worker runtime', () => {
  it('installs atomically, skips skipWaiting/claim, and deletes only old yoko-precache caches on activate', async () => {
    const manifest = buildPrecacheManifest([
      { path: 'index.html', content: '<script src="./assets/index-v2.js"></script>' },
      { path: 'assets/index-v2.js', content: 'v2' },
      { path: 'sounds/kick.wav', content: new Uint8Array([9]) },
    ]);
    const swSource = renderServiceWorkerSource(SW_TEMPLATE, manifest);
    const scope = 'https://example.com/yoko/';

    const env = createMockSwEnv(swSource, {
      scope,
      initialCaches: {
        'yoko-precache-old000000000': {
          [`${scope}index.html`]: new Response('old'),
        },
        'unrelated-cache': {
          [`${scope}keep`]: new Response('keep'),
        },
      },
      fetchImpl: async (input) => {
        const url = String(input);
        if (url === `${scope}index.html`) {
          return new Response('<script src="./assets/index-v2.js"></script>', { status: 200 });
        }
        return new Response('asset-body', { status: 200 });
      },
    });

    await env.dispatchLifecycle('install');
    expect(env.skipWaiting).not.toHaveBeenCalled();
    expect(env.cacheMap.has(manifest.cacheName)).toBe(true);
    expect(env.cacheMap.has('yoko-precache-old000000000')).toBe(true);

    await env.dispatchLifecycle('activate');
    expect(env.claim).not.toHaveBeenCalled();
    expect(env.cacheMap.has(manifest.cacheName)).toBe(true);
    expect(env.cacheMap.has('yoko-precache-old000000000')).toBe(false);
    expect(env.cacheMap.has('unrelated-cache')).toBe(true);
  });

  it('aborts install when fetched index.html does not match precached hashed assets', async () => {
    const manifest = buildPrecacheManifest([
      { path: 'index.html', content: '<script src="./assets/index-v2.js"></script>' },
      { path: 'assets/index-v2.js', content: 'v2' },
    ]);
    const swSource = renderServiceWorkerSource(SW_TEMPLATE, manifest);
    const scope = 'https://example.com/yoko/';

    const env = createMockSwEnv(swSource, {
      scope,
      fetchImpl: async (input) => {
        if (String(input) === `${scope}index.html`) {
          return new Response('<script src="./assets/index-v1.js"></script>', { status: 200 });
        }
        return new Response('v2', { status: 200 });
      },
    });

    await expect(env.dispatchLifecycle('install')).rejects.toThrow(/mismatch/i);
    expect(env.cacheMap.has(manifest.cacheName)).toBe(false);
  });

  it('serves navigations network-first with timeout fallback without mutating precache, assets cache-first, and bypasses blob/POST/range/cross-origin', async () => {
    const manifest = buildPrecacheManifest([
      { path: 'index.html', content: '<script src="./assets/index-v1.js"></script>' },
      { path: 'assets/index-v1.js', content: 'v1-js' },
      { path: 'sounds/hihat.wav', content: new Uint8Array([1, 2]) },
    ]);
    const swSource = renderServiceWorkerSource(SW_TEMPLATE, manifest);
    const scope = 'https://example.com/yoko/';

    let networkMode: 'ok' | 'hang' = 'ok';
    const env = createMockSwEnv(swSource, {
      scope,
      initialCaches: {
        [manifest.cacheName]: {
          [`${scope}index.html`]: new Response('cached-html-v1', { status: 200 }),
          [`${scope}assets/index-v1.js`]: new Response('cached-js-v1', { status: 200 }),
          [`${scope}sounds/hihat.wav`]: new Response('cached-wav-v1', { status: 200 }),
        },
      },
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (networkMode === 'hang') {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          });
        }
        if (url === `${scope}`) {
          return new Response('fresh-html-v2', { status: 200 });
        }
        return new Response('network-other', { status: 200 });
      },
    });

    // Navigation online returns fresh HTML and does not overwrite cached index.html
    const navOnline = await env.dispatchFetch(scope, { mode: 'navigate' });
    expect(navOnline.responded).toBe(true);
    expect(await navOnline.response?.text()).toBe('fresh-html-v2');
    expect(await env.cacheMap.get(manifest.cacheName)?.get(`${scope}index.html`)?.clone().text()).toBe(
      'cached-html-v1',
    );

    // Navigation hanging past 1500ms falls back to cached index.html
    networkMode = 'hang';
    const navOffline = await env.dispatchFetch(scope, { mode: 'navigate' });
    expect(navOffline.responded).toBe(true);
    expect(await navOffline.response?.text()).toBe('cached-html-v1');

    // Hashed asset and precached sound served cache-first without calling fetch
    const callsBefore = env.fetchMock.mock.calls.length;
    const jsRes = await env.dispatchFetch(`${scope}assets/index-v1.js`);
    const wavRes = await env.dispatchFetch(`${scope}sounds/hihat.wav`);
    expect(await jsRes.response?.text()).toBe('cached-js-v1');
    expect(await wavRes.response?.text()).toBe('cached-wav-v1');
    expect(env.fetchMock.mock.calls.length).toBe(callsBefore);

    // Bypass blob:, POST, range, cross-origin, and out-of-scope URLs
    expect((await env.dispatchFetch('blob:https://example.com/123')).responded).toBe(false);
    expect((await env.dispatchFetch(`${scope}assets/index-v1.js`, { method: 'POST' })).responded).toBe(false);
    expect((await env.dispatchFetch(`${scope}sounds/hihat.wav`, { headers: { range: 'bytes=0-10' } })).responded).toBe(false);
    expect((await env.dispatchFetch('https://other.example.com/yoko/assets/index-v1.js')).responded).toBe(false);
    expect((await env.dispatchFetch('https://example.com/other/index.html')).responded).toBe(false);
  });
});
