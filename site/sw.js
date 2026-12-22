// Offline shell. VERSION is rewritten by `npm run stamp` (part of `npm run deploy`)
// so every deploy gets a fresh cache and old files never mix with new ones.
const VERSION = 'dev';
const CACHE = `ledger-${VERSION}`;
const ASSETS = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'core.js',
  'theme.js',
  'manifest.json',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
  'icons/apple-touch-icon.png',
];

// Safari refuses a service-worker response that followed a redirect. Cloudflare redirects /index.html to /,
// so copy each body into a fresh Response, which clears the redirect flag.
const fresh = async (path) => {
  const res = await fetch(new URL(path, self.location).href, { cache: 'reload' });
  if (!res.ok) throw new Error(`precache failed: ${path}`);
  return new Response(await res.blob(), { status: 200, headers: res.headers });
};

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(ASSETS.map((a) => fresh(a).then((r) => c.put(new URL(a, self.location).href, r)))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('ledger-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(r.mode === 'navigate' ? 'index.html' : r, { ignoreSearch: true });
    return hit || fetch(r);
  })());
});
