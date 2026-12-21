// Bump VERSION when shipping a release. Cache the canonical root document,
// not /index.html: Cloudflare redirects /index.html to /, and Safari rejects
// redirected responses returned from a service worker.
const VERSION = '2026-12-21-3';
const CACHE = `ledger-${VERSION}`;
const ROOT = new URL('./', self.registration.scope).href;
const REQUIRED = [
  ROOT,
  new URL('./styles.css', ROOT).href,
  new URL('./app.js', ROOT).href,
  new URL('./core.js', ROOT).href,
  new URL('./theme.js', ROOT).href,
  new URL('./manifest.json', ROOT).href,
];
const OPTIONAL = [
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(REQUIRED);
    await Promise.allSettled(OPTIONAL.map((asset) => cache.add(asset)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith('ledger-') && key !== CACHE)
        .map((key) => caches.delete(key)),
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) {
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const isNavigation = request.mode === 'navigate';
    const cacheKey = isNavigation ? ROOT : request;
    const cached = await cache.match(cacheKey, { ignoreSearch: true });
    if (cached) return cached;

    try {
      // Route every document navigation to the canonical root. This also
      // avoids requesting /index.html, which Cloudflare answers with a 307.
      const networkRequest = isNavigation
        ? new Request(ROOT, { credentials: 'same-origin' })
        : request;
      const response = await fetch(networkRequest);

      // Never hand Safari a redirect response from the service worker.
      const safeResponse = response.redirected
        ? new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers,
          })
        : response;

      if (safeResponse.ok && !response.redirected) {
        await cache.put(cacheKey, safeResponse.clone());
      }
      return safeResponse;
    } catch (error) {
      if (isNavigation) {
        const shell = await cache.match(ROOT);
        if (shell) return shell;
      }
      throw error;
    }
  })());
});
