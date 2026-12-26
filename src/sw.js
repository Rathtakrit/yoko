const CACHE_PREFIX = 'yoko-precache-';
const CACHE_NAME = '__YOKO_CACHE_NAME__';
const PRECACHE_URLS = '__YOKO_PRECACHE_URLS__';
const HASHED_ASSETS = '__YOKO_HASHED_ASSETS__';
const NAV_TIMEOUT_MS = 1500;

function getScopeUrl() {
  if (self.registration && typeof self.registration.scope === 'string') {
    return self.registration.scope;
  }
  return new URL('./', self.location.href).href;
}

function resolveInScope(relPath) {
  return new URL(relPath, getScopeUrl()).href;
}

function getPrecacheList() {
  return Array.isArray(PRECACHE_URLS) ? PRECACHE_URLS : [];
}

function getHashedAssetList() {
  return Array.isArray(HASHED_ASSETS) ? HASHED_ASSETS : [];
}

function getNormalizedUrl(rawUrl) {
  const url = new URL(rawUrl);
  url.hash = '';
  return url.href;
}

async function precacheAtomically() {
  const relUrls = getPrecacheList();
  const hashedAssets = getHashedAssetList();
  const indexUrl = resolveInScope('./index.html');

  const fetched = await Promise.all(
    relUrls.map(async (relPath) => {
      const url = resolveInScope(relPath);
      const response = await fetch(url, { cache: 'reload', credentials: 'same-origin' });
      if (!response.ok) {
        throw new Error(`Precache fetch failed (${response.status}): ${relPath}`);
      }
      return { url, relPath, response };
    }),
  );

  const indexEntry = fetched.find((entry) => entry.url === indexUrl);
  if (indexEntry && hashedAssets.length > 0) {
    const html = await indexEntry.response.clone().text();
    for (const asset of hashedAssets) {
      if (!html.includes(asset)) {
        throw new Error(`Precache version mismatch: index.html missing ${asset}`);
      }
    }
  }

  const cache = await caches.open(CACHE_NAME);
  try {
    await Promise.all(fetched.map((entry) => cache.put(entry.url, entry.response)));
  } catch (err) {
    await caches.delete(CACHE_NAME);
    throw err;
  }
}

async function deleteOldCaches() {
  const keys = await caches.keys();
  await Promise.all(
    keys
      .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key)),
  );
}

async function handleNavigation(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NAV_TIMEOUT_MS);
  try {
    const response = await fetch(request.url, {
      cache: 'no-cache',
      credentials: 'same-origin',
      redirect: 'follow',
      signal: controller.signal,
    });
    if (response.ok) {
      if (response.redirected) {
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers: new Headers(response.headers),
        });
      }
      return response;
    }
  } catch {
    // Fall through to cached shell
  } finally {
    clearTimeout(timer);
  }

  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(resolveInScope('./index.html'));
  if (cached) {
    return cached;
  }
  return new Response('Offline', {
    status: 503,
    statusText: 'Service Unavailable',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

async function handleCacheFirst(request, cacheKeyUrl) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(cacheKeyUrl);
  if (cached) {
    return cached;
  }
  return fetch(request);
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheAtomically());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(deleteOldCaches());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.headers && request.headers.has('range')) return;

  let parsed;
  try {
    parsed = new URL(request.url);
  } catch {
    return;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;

  const scopeUrl = getScopeUrl();
  const scopeOrigin = new URL(scopeUrl).origin;
  if (parsed.origin !== scopeOrigin) return;

  const normalizedUrl = getNormalizedUrl(request.url);
  if (!normalizedUrl.startsWith(scopeUrl)) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }

  const assetsPrefix = resolveInScope('./assets/');
  if (normalizedUrl.startsWith(assetsPrefix)) {
    event.respondWith(handleCacheFirst(request, normalizedUrl));
    return;
  }

  const precacheSet = new Set(getPrecacheList().map((relPath) => resolveInScope(relPath)));
  if (precacheSet.has(normalizedUrl)) {
    event.respondWith(handleCacheFirst(request, normalizedUrl));
  }
});
