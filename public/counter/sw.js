/*
 * Counter-only service worker (scope: /counter/).
 * The storefront does not use a service worker; this file must never be
 * registered from storefront pages. It caches the counter shell so billing
 * keeps working when the campus Wi-Fi drops; sale data lives in IndexedDB
 * (lib/counter-offline/queue.ts), not here.
 */

const CACHE = "cdm-counter-shell-v1";
const SHELL = ["/counter"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  // Never cache data/API responses: the app queue handles them.
  if (url.pathname.startsWith("/api/")) return;

  // Cache-first for the counter shell, network fallback.
  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((response) => {
          if (response.ok && url.pathname.startsWith("/counter")) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
    )
  );
});
