/* Monetra offline shell. Bump the cache version when shipping a release. */
const CACHE = "monetra-shell-v1";
const CORE = ["./", "./index.html", "./manifest.webmanifest", "./icon.svg", "./maskable.svg"];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const page = await fetch("./");
    if (page.ok) {
      const html = await page.clone().text();
      await cache.put("./index.html", page);
      const assets = [...html.matchAll(/(?:src|href)=["']([^"']+\.(?:js|wasm|css))["']/g)]
        .map(match => new URL(match[1], self.registration.scope).href);
      await Promise.allSettled([
        ...CORE.filter(path => path !== "./" && path !== "./index.html").map(path => cache.add(path)),
        ...assets.map(url => cache.add(url))
      ]);
    } else {
      await Promise.allSettled(CORE.map(path => cache.add(path)));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith("monetra-") && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put("./index.html", response.clone());
        return response;
      } catch (_) {
        return (await cache.match("./index.html")) || (await cache.match("./")) || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    } catch (_) {
      return Response.error();
    }
  })());
});
