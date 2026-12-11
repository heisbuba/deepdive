// Offline mode: connection state, the status pill, and keeping the offline copy of the library fresh.
import {
  downloadSnapshot,
  loadSnapshot,
  markSnapshotStale,
  needsRefresh,
  rememberOwner,
  snapshotSavedAt,
} from "./offline-store.js";

const CONNECTION_CHECK_MS = 15000;
const SYNC_AFTER_UPLOAD_MS = 5 * 60 * 1000;
const IDLE_TIMEOUT_MS = 5000;
const IDLE_FALLBACK_MS = 2000;
const NOTICE_MS = 3200;

export class OfflineError extends Error {
  constructor() {
    super("You’re offline. Reconnect to make changes.");
  }
}

let offline = !navigator.onLine;
let statusPill;
let noticeTimer;
let connectionTimer;
let syncTimer;
let runningSync;

export const isOffline = () => offline;

const savedAgo = () => {
  const savedAt = snapshotSavedAt();
  if (!savedAt) return "";
  const minutes = Math.round((Date.now() - savedAt) / 60000);
  if (minutes < 1) return " · saved just now";
  if (minutes < 60) return ` · saved ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? ` · saved ${hours} h ago` : ` · saved ${Math.round(hours / 24)} d ago`;
};

const showStatus = (text, kind) => {
  if (!statusPill) return;
  statusPill.textContent = text;
  statusPill.dataset.kind = kind;
  statusPill.hidden = false;
};

const showOfflineStatus = () =>
  showStatus(snapshotSavedAt() ? `Offline · saved charts${savedAgo()}` : "Offline · nothing saved yet", "offline");

// A short message that replaces the pill for a moment
export const flashNotice = (text, kind = "notice") => {
  showStatus(text, kind);
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (offline ? showOfflineStatus() : statusPill && (statusPill.hidden = true)), NOTICE_MS);
};

const goOffline = () => {
  if (offline && connectionTimer) return;
  offline = true;
  document.documentElement.classList.add("offline");
  showOfflineStatus();
  clearInterval(connectionTimer);
  connectionTimer = setInterval(checkConnection, CONNECTION_CHECK_MS);
};

const goOnline = async () => {
  if (!offline) return;
  offline = false;
  clearInterval(connectionTimer);
  connectionTimer = undefined;
  document.documentElement.classList.remove("offline");
  flashNotice("Back online", "online");
  dispatchEvent(new Event("dd:reconnected"));
  if (await needsRefresh()) runSync();
};

async function checkConnection() {
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    if (response.ok) goOnline();
  } catch {}
}

export const noteNetworkFailure = goOffline;
export const noteNetworkSuccess = () => offline && goOnline();

// Download the library once at a time; a failed connection switches the app to offline mode
const runSync = () =>
  (runningSync ??= (async () => {
    try {
      if (await downloadSnapshot()) saveAppForOffline();
    } catch (error) {
      if (error instanceof TypeError) goOffline();
    } finally {
      runningSync = undefined;
    }
  })());

// Ask the service worker to save the app pages and their files; it skips the work when it is recent
async function saveAppForOffline() {
  const worker = (await navigator.serviceWorker?.ready)?.active;
  worker?.postMessage({ type: "save-app-for-offline" });
}

// Run a task once the page has finished loading and the browser is idle
const runWhenIdle = (task) => {
  const start = () =>
    "requestIdleCallback" in window
      ? requestIdleCallback(task, { timeout: IDLE_TIMEOUT_MS })
      : setTimeout(task, IDLE_FALLBACK_MS);
  if (document.readyState === "complete") start();
  else addEventListener("load", start, { once: true });
};

const refreshInBackground = async () => ((await needsRefresh()) ? runSync() : saveAppForOffline());

// Called after an upload, which the copy cannot apply itself: it is marked out of date and refreshed after a quiet spell
export const noteLibraryChanged = () => {
  markSnapshotStale().catch(() => {});
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => !offline && runSync(), SYNC_AFTER_UPLOAD_MS);
};

export async function initOffline(user) {
  statusPill = document.createElement("div");
  statusPill.id = "offlineStatus";
  statusPill.setAttribute("role", "status");
  statusPill.hidden = true;
  document.body.append(statusPill);

  addEventListener("offline", goOffline);
  addEventListener("online", checkConnection);

  if (user?.email) await rememberOwner(user.email).catch(() => {});
  await loadSnapshot();

  if (offline) {
    goOffline();
    checkConnection();
  } else {
    runWhenIdle(refreshInBackground);
  }
}
