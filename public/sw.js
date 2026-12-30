// Offline support (replaces vite-plugin-pwa's Workbox setup with the same caching rules).
const VERSION = "v2";
const PAGES = `pages-${VERSION}`;
const ASSETS = `assets-${VERSION}`;
const MEDIAPIPE = "mediapipe-v1"; // version-pinned URLs: safe to keep across releases
const FONTS = "fonts-v1";

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(PAGES).then((c) => c.addAll(["/", "/manifest.webmanifest"]).catch(() => {})));
});

self.addEventListener("activate", (event) => {
  const keep = new Set([PAGES, ASSETS, MEDIAPIPE, FONTS]);
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function cacheFirst(cacheName, request) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok || res.type === "opaque") cache.put(request, res.clone());
  return res;
}

async function staleWhileRevalidate(cacheName, request) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  const fresh = fetch(request)
    .then((res) => {
      if (res.ok) cache.put(request, res.clone());
      return res;
    })
    .catch(() => hit);
  return hit || fresh;
}

async function networkFirstPage(request) {
  const cache = await caches.open(PAGES);
  try {
    const res = await fetch(request);
    if (res.ok) cache.put(request, res.clone());
    return res;
  } catch {
    return (await cache.match(request)) || (await cache.match("/")) || Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // Private: always straight from the server, never saved and never served from a saved copy.
  if (url.origin === self.location.origin && /^\/(engines|sign-in|api)(\/|$)/.test(url.pathname)) return;

  if (request.mode === "navigate") return event.respondWith(networkFirstPage(request));
  if (url.origin === self.location.origin && url.pathname.startsWith("/_next/static/")) {
    return event.respondWith(cacheFirst(ASSETS, request));
  }
  if (url.origin === self.location.origin && /\.(png|svg|ico|webmanifest)$/.test(url.pathname)) {
    return event.respondWith(staleWhileRevalidate(ASSETS, request));
  }
  if (url.hostname === "cdn.jsdelivr.net" && url.pathname.startsWith("/npm/@mediapipe/")) {
    return event.respondWith(cacheFirst(MEDIAPIPE, request));
  }
  if (url.hostname === "storage.googleapis.com" && url.pathname.startsWith("/mediapipe-models/")) {
    return event.respondWith(cacheFirst(MEDIAPIPE, request));
  }
  if (url.hostname === "fonts.gstatic.com") return event.respondWith(cacheFirst(FONTS, request));
  if (url.hostname === "fonts.googleapis.com") return event.respondWith(staleWhileRevalidate(FONTS, request));
});
