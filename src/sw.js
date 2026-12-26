// Service worker, written to dist/sw.js by the build (vite.config.ts), which prepends
// `VERSION` (a hash of the build) and `PRECACHE` (every shell file's URL under the base).
//
// Hashed assets are immutable, so they are served cache-first. Everything else, the HTML above
// all, is network-first with a cache fallback: a new deploy runs on the next load even while a
// CDN still serves an old copy of this script, and offline the cached shell starts.
/* global VERSION, PRECACHE */

const CACHE = `paint-${VERSION}`;
const SCOPE = new URL(self.registration.scope).pathname;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE.map((url) => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("paint-") && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin) return;
  if (!url.pathname.startsWith(SCOPE)) return;
  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, SCOPE, url.pathname === SCOPE));
  } else if (url.pathname.startsWith(`${SCOPE}assets/`)) {
    event.respondWith(cacheFirst(request));
  } else if (PRECACHE.includes(url.pathname)) {
    event.respondWith(networkFirst(request, url.pathname, true));
  }
});

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  // Precaching sent no Origin header; module scripts and styles do, and servers vary on it.
  const hit = await cache.match(request, { ignoreVary: true });
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

/** Fetches past the HTTP cache, refreshing `key` when `store`; offline, serves `key`. */
async function networkFirst(request, key, store) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request, { cache: "no-cache" });
    if (store && response.ok) cache.put(key, response.clone());
    return response;
  } catch (error) {
    const hit = await cache.match(key, { ignoreVary: true });
    if (hit) return hit;
    throw error;
  }
}
