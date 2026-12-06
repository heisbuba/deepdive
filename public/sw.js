// Deepdive service worker.
// - App shell (CSS, JS, fonts, icons): network first, saved copy when offline.
// - App pages (/app...): network first, saved copy when offline. They are personalised, so they are only
//   saved after a signed-in load, never at install time, and never when the response is a redirect to /login.
// - Chart images: saved on first view (thumbnails are also saved ahead by the app), served from the device first.
// - /api data is never touched here: the app keeps its own copy of the library (see /js/offline.js).
// Bump VERSION when this file's behaviour changes. The lists below are only a head start for the first
// offline visit; anything else under /css or /js is saved the first time it loads.

const VERSION = "v1";
const STATIC = `dd-static-${VERSION}`;
const PAGES = "dd-pages";
const THUMBS = "dd-thumbs";
const FILES = "dd-files";
const MAX_FILES = 120;
const NAV_TIMEOUT_MS = 6000;

const PRECACHE = [
  "/css/account.css",
  "/css/app-shell.css",
  "/css/auth.css",
  "/css/base.css",
  "/css/charts.css",
  "/css/landing.css",
  "/css/legal.css",
  "/css/setups.css",
  "/css/site.css",
  "/css/tokens.css",
  "/css/upload.css",
  "/css/viewer.css",
  "/js/account.js",
  "/js/api.js",
  "/js/confirm-dialog.js",
  "/js/guest.js",
  "/js/install.js",
  "/js/library.js",
  "/js/login.js",
  "/js/offline.js",
  "/js/pwa.js",
  "/js/reset.js",
  "/js/setup-picker.js",
  "/js/setups.js",
  "/js/shell.js",
  "/js/site.js",
  "/js/theme.js",
  "/js/trash.js",
  "/js/ui.js",
  "/js/upload.js",
  "/js/validation.js",
  "/js/viewer-details.js",
  "/js/viewer.js",
  "/js/zoom.js",
  "/fonts/inter-var.woff2",
  "/icons.svg",
  "/favicon.svg",
  "/favicon.ico",
  "/apple-touch-icon.png",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
  "/site.webmanifest",
  "/offline"
];

const IMAGE = /^\/api\/images\/[0-9a-f-]{36}\/(thumb|file)$/;
const APP_PAGE = /^\/app(\/[a-z]+)?\/?$/;
const SHELL = /^\/(css|js)\/|^\/(icons\.svg|favicon\.(svg|ico)|apple-touch-icon\.png|icon-.*\.png|site\.webmanifest|offline\.html)$/;
const FONT = /^\/fonts\//;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC);
      await Promise.all(PRECACHE.map((url) => cache.add(new Request(url, { cache: "reload" })).catch(() => {})));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith("dd-static-") && name !== STATIC) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

const isHtml = (response) => /text\/html/.test(response.headers.get("content-type") ?? "");

async function fetchWithin(request, ms) {
  if (!ms) return fetch(request);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function appPage(request, url) {
  const cache = await caches.open(PAGES);
  const key = url.origin + (url.pathname.replace(/\/$/, "") || "/");
  const saved = await cache.match(key);
  try {
    // With a saved copy, a dead or very slow connection falls back to it instead of hanging
    const response = await fetchWithin(request, saved ? NAV_TIMEOUT_MS : 0);
    if (response.ok && !response.redirected && isHtml(response)) await cache.put(key, response.clone());
    return response;
  } catch {
    return saved ?? (await cache.match(url.origin + "/app")) ?? (await caches.match("/offline")) ?? Response.error();
  }
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch {
    const saved = await cache.match(request, { ignoreSearch: true });
    if (saved) return saved;
    throw new Error("offline");
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const saved = await cache.match(request.url);
  if (saved) return saved;
  const response = await fetch(request);
  if (response.status === 200) await cache.put(request.url, response.clone());
  return response;
}

// Keeps the newest `max` full-size charts; thumbnails are small and pruned by the app instead
async function chartFile(request) {
  const response = await cacheFirst(request, FILES);
  const cache = await caches.open(FILES);
  const keys = await cache.keys();
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_FILES))) await cache.delete(old);
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return;
  const path = url.pathname;

  const image = path.match(IMAGE);
  if (image) {
    event.respondWith(image[1] === "thumb" ? cacheFirst(request, THUMBS) : chartFile(request));
  } else if (path.startsWith("/api/")) {
    return;
  } else if (APP_PAGE.test(path)) {
    event.respondWith(appPage(request, url));
  } else if (FONT.test(path)) {
    event.respondWith(cacheFirst(request, STATIC));
  } else if (SHELL.test(path)) {
    event.respondWith(networkFirst(request, STATIC));
  } else if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match("/offline")));
  }
});
