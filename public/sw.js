// Deepdive service worker
const SHELL_VERSION = "v6";
const SHELL_CACHE = `dd-shell-${SHELL_VERSION}`;
const PAGES_CACHE = "dd-pages";
const THUMBNAILS_CACHE = "dd-thumbs";
const FULL_FILES_CACHE = "dd-files";

const OFFLINE_PAGE = "/offline";
const SAVED_APP_PAGES = ["/app", "/app/setups", "/app/regimes", "/app/trash"];
const INSTALL_FILES = [
  OFFLINE_PAGE,
  "/css/offline.css",
  "/css/tokens.css",
  "/js/boot.js",
  "/assets/fonts/inter-var.woff2",
  "/assets/icons/favicon.svg",
];

const STORAGE_BUDGET_BYTES = 150 * 1024 * 1024;
// Kept in the pages cache, so wiping the saved pages also resets it
const APP_SAVED_MARKER = `/__app-saved/${SHELL_VERSION}`;
const APP_SAVE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const PAGE_TIMEOUT_MS = 6000;

const CHART_IMAGE_PATH = /^\/api\/images\/[^/]+\/(thumb|file)$/;
const SAVED_PAGE_PATH = /^\/app(\/(setups|regimes|trash))?\/?$/;
const SHELL_FILE_PATH =
  /^\/(css|js|assets\/icons)\/|^\/(favicon\.ico|site\.webmanifest)$/;

// File references inside saved pages and scripts
const ASSET_REFERENCE = /(?:href|src)="(\/[^"#?]+\.(?:css|js|svg|png|ico|woff2|webmanifest))(?:[#?][^"]*)?"/g;
const IMPORT_REFERENCE = /(?:from|import)\s*\(?\s*["']((?:\.{1,2}\/|\/)[^"']+\.js)["']/g;

const isHtml = (response) => /text\/html/.test(response.headers.get("content-type") ?? "");
const pageKey = (url) => url.origin + (url.pathname.replace(/\/$/, "") || "/");

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const shellCache = await caches.open(SHELL_CACHE);
      await Promise.all(INSTALL_FILES.map((file) => shellCache.add(file).catch(() => {})));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith("dd-shell-") && name !== SHELL_CACHE) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "save-app-for-offline") event.waitUntil(saveAppForOffline());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const { pathname } = url;

  const chartImage = CHART_IMAGE_PATH.exec(pathname);
  if (chartImage) {
    event.respondWith(openChartImage(event, chartImage[1] === "thumb" ? THUMBNAILS_CACHE : FULL_FILES_CACHE));
  } else if (pathname.startsWith("/api/")) {
    return;
  } else if (request.mode === "navigate" && SAVED_PAGE_PATH.test(pathname)) {
    event.respondWith(openAppPage(request, url));
  } else if (pathname.startsWith("/assets/fonts/")) {
    event.respondWith(openFont(request));
  } else if (SHELL_FILE_PATH.test(pathname)) {
    event.respondWith(openShellFile(request));
  } else if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(showOfflinePage));
  }
});

const showOfflinePage = async () => (await caches.match(OFFLINE_PAGE)) ?? Response.error();

// Network first, so a deploy shows up at once; the saved page is used when the network fails or is slow
async function openAppPage(request, url) {
  const pagesCache = await caches.open(PAGES_CACHE);
  const key = pageKey(url);
  const savedPage = await pagesCache.match(key);
  try {
    const response = await fetchWithTimeout(request, savedPage ? PAGE_TIMEOUT_MS : 0);
    if (response.ok && !response.redirected && isHtml(response)) await pagesCache.put(key, response.clone());
    return response;
  } catch {
    return savedPage ?? showOfflinePage();
  }
}

const fetchWithTimeout = (request, timeoutMs) => {
  if (!timeoutMs) return fetch(request);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(request, { signal: controller.signal }).finally(() => clearTimeout(timer));
};

// Stylesheets and scripts: network first, saved copy when offline
async function openShellFile(request) {
  const shellCache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await shellCache.put(request.url, response.clone());
    return response;
  } catch {
    const savedFile = await shellCache.match(request.url, { ignoreSearch: true });
    return savedFile ?? Response.error();
  }
}

async function openFont(request) {
  const shellCache = await caches.open(SHELL_CACHE);
  const savedFont = await shellCache.match(request.url);
  if (savedFont) return savedFont;
  const response = await fetch(request);
  if (response.ok) await shellCache.put(request.url, response.clone());
  return response;
}

// Charts never change once uploaded, so a saved copy is used first and kept after the first view.
// The download skips the browser's own HTTP cache, so each chart is stored once, here.
async function openChartImage(event, cacheName) {
  const imageCache = await caches.open(cacheName);
  const savedImage = await imageCache.match(event.request.url);
  if (savedImage) return savedImage;
  const response = await fetch(event.request, { cache: "no-store" });
  if (response.status === 200) {
    event.waitUntil(
      imageCache.put(event.request.url, response.clone()).catch(() => {}).finally(removeOldestImagesOverBudget),
    );
  }
  return response;
}

let trimming = false;

// Over budget: remove the oldest saved full-size charts first, then the oldest thumbnails
async function removeOldestImagesOverBudget() {
  if (trimming) return;
  trimming = true;
  try {
    const { usage = 0 } = await self.navigator.storage.estimate();
    let bytesToFree = usage - STORAGE_BUDGET_BYTES;
    if (bytesToFree <= 0) return;
    bytesToFree += STORAGE_BUDGET_BYTES * 0.1;
    for (const cacheName of [FULL_FILES_CACHE, THUMBNAILS_CACHE]) {
      const imageCache = await caches.open(cacheName);
      for (const savedRequest of await imageCache.keys()) {
        if (bytesToFree <= 0) return;
        const savedImage = await imageCache.match(savedRequest);
        bytesToFree -= savedImage ? (await savedImage.blob()).size : 0;
        await imageCache.delete(savedRequest);
      }
    }
  } finally {
    trimming = false;
  }
}

// Save the app pages and every stylesheet and script they use, so they open offline.
// Skipped when the saved files are less than a day old; a new worker version starts with none.
async function saveAppForOffline() {
  const pagesCache = await caches.open(PAGES_CACHE);
  const shellCache = await caches.open(SHELL_CACHE);
  const savedMarker = await pagesCache.match(APP_SAVED_MARKER);
  if (savedMarker && Date.now() - Number(await savedMarker.text()) < APP_SAVE_INTERVAL_MS) return;
  const queue = [];
  const queued = new Set();
  let savedPageCount = 0;

  const enqueue = (reference, base) => {
    const url = new URL(reference, base);
    if (url.origin === self.location.origin && !queued.has(url.href)) {
      queued.add(url.href);
      queue.push(url.href);
    }
  };

  for (const path of SAVED_APP_PAGES) {
    const response = await fetch(path, { cache: "no-store" }).catch(() => null);
    if (!response?.ok || response.redirected || !isHtml(response)) continue;
    await pagesCache.put(self.location.origin + path, response.clone());
    savedPageCount += 1;
    for (const [, reference] of (await response.text()).matchAll(ASSET_REFERENCE)) {
      enqueue(reference, self.location.origin);
    }
  }

  while (queue.length) {
    const href = queue.shift();
    const response = await fetch(href).catch(() => null);
    if (!response?.ok) continue;
    await shellCache.put(href, response.clone());
    if (href.endsWith(".js")) {
      for (const [, reference] of (await response.text()).matchAll(IMPORT_REFERENCE)) enqueue(reference, href);
    }
  }
  if (savedPageCount) await pagesCache.put(APP_SAVED_MARKER, new Response(String(Date.now())));
}
