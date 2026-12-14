/*
 * Campus Drugs Mart service worker.
 *
 * Only navigation requests are handled. Every page load is network-first with
 * `cache: "no-store"`, so an admin theme change appears immediately for every
 * user instead of being masked by a cached HTML page. Only "/" is precached,
 * as the offline fallback. Everything else - images, fonts, JS chunks - goes
 * straight to the browser cache/network.
 *
 * CACHE is versioned: bump it whenever the shell or a precached asset changes.
 * The activate handler deletes older `cdm-nav-*` caches only, so an updated
 * worker can never keep serving the previous logo without touching unrelated
 * caches on the same origin.
 */
const CACHE_PREFIX = "cdm-nav-";
const CACHE = `${CACHE_PREFIX}v9`;
const OFFLINE_URL = "/";
// Private routes use the same network-first policy; no page is ever cached.
const PRIVATE_PREFIXES = ["/admin", "/staff", "/account", "/track", "/checkout", "/orders", "/pay"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll([OFFLINE_URL, "/brand/v4/icon-192.png"])),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  const isPrivate = PRIVATE_PREFIXES.some(
    (prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`),
  );

  if (isPrivate) {
    event.respondWith(
      fetch(event.request, { cache: "no-store" }).catch(() =>
        caches.match(OFFLINE_URL).then((cached) => cached ?? Response.error()),
      ),
    );
    return;
  }

  event.respondWith(
    fetch(event.request, { cache: "no-store" }).catch(() =>
      caches.match(OFFLINE_URL).then((cached) => cached ?? Response.error()),
    ),
  );
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = data.title || "Campus Drugs Mart";
  const body = data.body || "You have a new update.";
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: data.icon || "/brand/v4/notification-icon.png",
      badge: data.badge || "/brand/v4/notification-badge.png",
      tag: data.tag || "cdm-update",
      data: { url: data.url || "/" },
      vibrate: [80, 40, 80],
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          if (client.url === target && "focus" in client) return client.focus();
        }
        return self.clients.openWindow(target);
      }),
  );
});
