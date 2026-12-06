// Offline browsing. While online, the app keeps a private copy of your library on this device
// (chart list, notes, setups, trash, usage in IndexedDB; thumbnails in Cache Storage).
// Offline, the same screens read from that copy. Changes need a connection.

const DB_NAME = "deepdive-offline";
const STORE = "kv";
const STALE_MS = 60_000;
const APP_PAGES = ["/app", "/app/setups", "/app/trash", "/app/account"];
const THUMB_CACHE = "dd-thumbs";
const FILE_CACHE = "dd-files";
const PAGE_CACHE = "dd-pages";
const IMAGE_ID = /\/api\/images\/([0-9a-f-]{36})\//;

// Everything that changes data. Blocked, with a message, while offline.
const WRITE = [
  "[data-upload]",
  "#editDetailsButton",
  "#moveToTrashButton",
  "#addSetupButton",
  "#newSetupForm",
  "#addForm",
  "[data-action='rename']",
  "[data-action='delete']",
  "[data-action='restore']",
  "[data-action='purge']",
  "#emptyTrashButton",
  "#editNameButton",
  "#nameForm",
  "#signOutAllButton",
  "#deleteButton",
  "#signOutButton",
].join(",");

export class OfflineError extends Error {
  constructor() {
    super("You're offline. Reconnect to make changes.");
  }
}

const state = { offline: !navigator.onLine, snapshot: undefined, poll: null, hideTimer: null };
let statusEl;
let syncing = null;
let warming = false;
let syncTimer = null;

/* ---------- IndexedDB ---------- */

const openDb = () =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const withStore = async (mode, run) => {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = run(tx.objectStore(STORE));
    tx.oncomplete = () => {
      db.close();
      resolve(request.result);
    };
    tx.onerror = tx.onabort = () => {
      db.close();
      reject(tx.error);
    };
  });
};

const idbGet = (key) => withStore("readonly", (store) => store.get(key));
const idbSet = (key, value) => withStore("readwrite", (store) => store.put(value, key));
const idbClear = () => withStore("readwrite", (store) => store.clear());

const getSnapshot = async () => {
  if (state.snapshot === undefined) state.snapshot = (await idbGet("snapshot").catch(() => null)) ?? null;
  return state.snapshot;
};

/* ---------- Reading the local copy (same shapes as the server's answers) ---------- */

const needSnapshot = async () => {
  const snapshot = await getSnapshot();
  if (!snapshot) {
    throw new Error("Nothing is saved for offline use yet. Open your library once while online.");
  }
  return snapshot;
};

// Mirrors listImages() in src/routes/images.ts
const queryImages = (items, q) => {
  let rows = items;
  if (q.setup === "none") rows = rows.filter((item) => !item.setups.length);
  else if (q.setup) rows = rows.filter((item) => item.setups.some((setup) => setup.id === q.setup));

  const term = String(q.q ?? "").trim().slice(0, 100).toLowerCase();
  if (term) {
    rows = rows.filter((item) =>
      [item.title, item.notes, item.symbol, item.filename, ...item.setups.map((s) => s.name)].some(
        (value) => value && value.toLowerCase().includes(term),
      ),
    );
  }

  const direction = q.sort === "oldest" ? 1 : -1;
  rows = [...rows].sort((a, b) => direction * (a.created_at - b.created_at) || (a.id < b.id ? -1 : 1));

  const limit = Math.min(Number(q.limit) || 48, 100);
  const offset = Math.max(Number(q.offset) || 0, 0);
  return { images: rows.slice(offset, offset + limit), total: rows.length };
};

export const localLibrary = async (params) => {
  const { overview, usage, images } = await needSnapshot();
  const { setups, ...counts } = overview;
  return { setups, counts, usage, ...queryImages(images, params) };
};
export const localImages = async (params) => queryImages((await needSnapshot()).images, params);
export const localSetups = async () => (await needSnapshot()).overview;
export const localTrash = async () => (await needSnapshot()).trash;
export const localUsage = async () => (await needSnapshot()).usage;
export const localImage = async (id) => {
  const item = (await needSnapshot()).images.find((image) => image.id === id);
  if (!item) throw new Error("This chart is not saved for offline use.");
  return item;
};

/* ---------- Syncing the local copy ---------- */

async function doSync() {
  try {
    const response = await fetch("/api/library/snapshot", { cache: "no-store" });
    if (!response.ok) return false;
    const data = await response.json();
    data.savedAt = Date.now();
    await idbSet("snapshot", data);
    state.snapshot = data;
    renderStatus();
    warmPages();
    warmImages(data);
    return true;
  } catch (error) {
    if (error instanceof TypeError) goOffline();
    return false;
  }
}

export const syncNow = () => (syncing ??= doSync().finally(() => (syncing = null)));

// After a change: refresh the copy shortly, once, however many changes came in
export function syncSoon(delay = 2000) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    if (!state.offline) syncNow();
  }, delay);
}

export async function syncIfStale() {
  if (state.offline) return;
  const snapshot = await getSnapshot();
  if (!snapshot || Date.now() - snapshot.savedAt > STALE_MS) syncSoon(800);
}

// The pages are personalised, so they are saved from the page itself after sign-in, never at install time
async function warmPages() {
  try {
    const cache = await caches.open(PAGE_CACHE);
    await Promise.all(
      APP_PAGES.map(async (path) => {
        const response = await fetch(path).catch(() => null);
        const isPage = response?.ok && !response.redirected && /text\/html/.test(response.headers.get("content-type") ?? "");
        if (isPage) await cache.put(location.origin + path, response);
      }),
    );
  } catch {}
}

const roomLeft = async () => {
  try {
    const { usage, quota } = await navigator.storage.estimate();
    return !quota || usage / quota < 0.8;
  } catch {
    return true;
  }
};

async function pruneImages(keep) {
  for (const name of [THUMB_CACHE, FILE_CACHE]) {
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      const id = request.url.match(IMAGE_ID)?.[1];
      if (id && !keep.has(id)) await cache.delete(request);
    }
  }
}

// Saves a thumbnail of every chart, newest first, a few at a time, within the device's storage
async function warmImages({ images, trash }) {
  if (warming) return;
  warming = true;
  try {
    const ids = [...images, ...trash.images].map((item) => item.id);
    await pruneImages(new Set(ids));
    if (navigator.connection?.saveData) return;

    const cache = await caches.open(THUMB_CACHE);
    const missing = [];
    for (const id of ids) {
      const url = `${location.origin}/api/images/${id}/thumb`;
      if (!(await cache.match(url))) missing.push(url);
    }

    let next = 0;
    let saved = 0;
    const worker = async () => {
      while (next < missing.length && !state.offline) {
        if (saved % 25 === 0 && !(await roomLeft())) return;
        const url = missing[next++];
        try {
          const response = await fetch(url);
          if (response.ok) await cache.put(url, response);
          saved++;
        } catch {
          if (!navigator.onLine) return;
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  } catch {
  } finally {
    warming = false;
  }
}

/* ---------- Wiping this device's copy (sign-out, account change) ---------- */

export async function wipeLocalData() {
  state.snapshot = null;
  try {
    await idbClear();
  } catch {}
  try {
    for (const name of await caches.keys()) {
      if (name.startsWith("dd-") && !name.startsWith("dd-static-")) await caches.delete(name);
    }
  } catch {}
}

/* ---------- Online / offline state and the status pill ---------- */

export const isOffline = () => state.offline;

const ago = (time) => {
  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
};

function show(text, kind, ms) {
  clearTimeout(state.hideTimer);
  statusEl.textContent = text;
  statusEl.dataset.kind = kind;
  statusEl.hidden = false;
  if (ms) state.hideTimer = setTimeout(renderStatus, ms);
}

function renderStatus() {
  if (!statusEl) return;
  clearTimeout(state.hideTimer);
  if (!state.offline) {
    statusEl.hidden = true;
    return;
  }
  const saved = state.snapshot?.savedAt;
  show(`Offline. Showing saved charts${saved ? ` · updated ${ago(saved)}` : ""}`, "offline");
}

export const flash = (text) => show(text, "notice", 3200);

function goOffline() {
  if (state.offline && document.documentElement.classList.contains("offline")) return;
  state.offline = true;
  document.documentElement.classList.add("offline");
  renderStatus();
  clearInterval(state.poll);
  // The browser's "online" event can lie (weak signal, captive Wi-Fi), so check for real too
  state.poll = setInterval(checkConnection, 15_000);
}

async function goOnline() {
  if (!state.offline) return;
  state.offline = false;
  document.documentElement.classList.remove("offline");
  clearInterval(state.poll);
  show("Back online. Syncing…", "ok");
  dispatchEvent(new CustomEvent("dd:reconnected"));
  const synced = await syncNow();
  show(synced ? "Back online. Everything is up to date" : "Back online", "ok", 3500);
}

async function checkConnection() {
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    if (response.ok) goOnline();
  } catch {}
}

// Called by the API layer after every request
export const noteNetworkFailure = goOffline;
export const noteNetworkOk = () => {
  if (state.offline) goOnline();
};

/* ---------- Setup ---------- */

function blockWrites(event) {
  if (!state.offline) return;
  const target = event.target.closest?.(WRITE);
  if (!target) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  flash(
    target.closest("#signOutButton")
      ? "Sign out needs a connection. Your charts stay saved on this device until then."
      : "You're offline. Changes are unavailable until you reconnect.",
  );
}

export async function initOffline(user) {
  statusEl = document.createElement("div");
  statusEl.id = "netStatus";
  statusEl.setAttribute("role", "status");
  statusEl.setAttribute("aria-live", "polite");
  statusEl.hidden = true;
  document.body.append(statusEl);

  document.documentElement.classList.toggle("offline", state.offline);
  document.addEventListener("click", blockWrites, true);
  document.addEventListener("submit", blockWrites, true);
  addEventListener("offline", goOffline);
  addEventListener("online", checkConnection);

  // A different person on this device: drop the previous person's saved charts
  try {
    const owner = await idbGet("owner");
    if (user?.email && owner && owner !== user.email) await wipeLocalData();
    if (user?.email) await idbSet("owner", user.email);
  } catch {}

  navigator.storage?.persist?.().catch(() => {});
  await getSnapshot();
  renderStatus();
  if (state.offline) checkConnection();
  else syncIfStale();
}
