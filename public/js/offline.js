// Offline mode: connection state, the status pill, and keeping the offline copy of the library fresh.
import {
  describeRefusedChanges,
  loadSnapshot,
  refusedChanges,
  rememberOwner,
  removeOutboxChange,
  snapshotSavedAt,
  syncLibrary,
} from "./offline-store.js";
import { confirmDanger } from "./ui.js";

const CONNECTION_CHECK_MS = 15000;
const REOPEN_AFTER_MS = 30 * 60 * 1000;
const IDLE_TIMEOUT_MS = 5000;
const IDLE_FALLBACK_MS = 2000;
const NOTICE_MS = 3200;

export class OfflineError extends Error {
  constructor() {
    super("You’re offline. Reconnect to make changes.");
  }
}

export class WaitingChangesError extends Error {
  constructor(waitingCount, refusedCount) {
    super(
      waitingCount
        ? `${waitingCount} ${waitingCount === 1 ? "change is" : "changes are"} still waiting to be sent. Try again in a moment.`
        : `Review your ${refusedCount === 1 ? "unsaved edit" : "unsaved edits"} before signing out.`,
    );
  }
}

let offline = !navigator.onLine;
let statusPill;
let noticeTimer;
let connectionTimer;
let runningSync;
let sendWaitingChanges;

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

// Lists refused edits with Copy and Discard
const openRefusedReview = async () => {
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-labelledby", "refusedTitle");
  dialog.innerHTML = `
    <form method="dialog" class="dialog-content small">
      <h2 id="refusedTitle" class="dialog-title">Edits that weren’t saved</h2>
      <div class="refused-list"></div>
      <div class="actions"><button class="btn ghost">Close</button></div>
    </form>`;
  const list = dialog.querySelector(".refused-list");

  for (const { key, chartName, reason, text } of await describeRefusedChanges()) {
    const item = document.createElement("section");
    item.innerHTML = `
      <h3></h3>
      <p class="soft-text"></p>
      <pre></pre>
      <div class="actions">
        <button type="button" class="btn ghost" data-discard>Discard</button>
        <button type="button" class="btn" data-copy>Copy</button>
      </div>`;
    item.querySelector("h3").textContent = chartName;
    item.querySelector("p").textContent = reason;
    item.querySelector("pre").textContent = text;
    const copyButton = item.querySelector("[data-copy]");
    copyButton.onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        copyButton.textContent = "Copied";
      } catch {
        copyButton.textContent = "Select the text to copy";
      }
    };
    item.querySelector("[data-discard]").onclick = async () => {
      if (!(await confirmDanger({ title: "Discard this edit?", message: "It can’t be recovered.", confirmLabel: "Discard" }))) return;
      await removeOutboxChange(key);
      item.remove();
      if (!list.children.length) dialog.close();
    };
    list.append(item);
  }

  dialog.onclose = () => {
    dialog.remove();
    showRestingStatus();
  };
  document.body.append(dialog);
  dialog.showModal();
};

// The pill between messages: offline state, refused edits, or hidden
const showRestingStatus = async () => {
  if (offline) return showOfflineStatus();
  const refused = await refusedChanges().catch(() => []);
  if (!statusPill) return;
  statusPill.hidden = !refused.length;
  if (!refused.length) return;
  const reviewButton = document.createElement("button");
  reviewButton.type = "button";
  reviewButton.textContent = `${refused.length} ${refused.length === 1 ? "edit" : "edits"} not saved. Review`;
  reviewButton.onclick = openRefusedReview;
  statusPill.replaceChildren(reviewButton);
  statusPill.dataset.kind = "refused";
};

// Replaces the pill with a message for a moment
export const flashNotice = (text, kind = "notice") => {
  showStatus(text, kind);
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(showRestingStatus, NOTICE_MS);
};

const goOffline = () => {
  if (offline && connectionTimer) return;
  offline = true;
  showOfflineStatus();
  clearInterval(connectionTimer);
  connectionTimer = setInterval(checkConnection, CONNECTION_CHECK_MS);
};

const goOnline = async () => {
  if (!offline) return;
  offline = false;
  clearInterval(connectionTimer);
  connectionTimer = undefined;
  flashNotice("Back online", "online");
  dispatchEvent(new Event("dd:reconnected"));
  runSync(true);
};

async function checkConnection() {
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    if (response.ok) goOnline();
  } catch {}
}

export const noteNetworkFailure = goOffline;
export const noteNetworkSuccess = () => offline && goOnline();

// Sends waiting changes, then syncs; a failed connection switches to offline mode
const runSync = (force = false) =>
  (runningSync ??= (async () => {
    try {
      await sendWaitingChanges?.();
      if (await syncLibrary({ force })) saveAppForOffline();
    } catch (error) {
      if (error instanceof TypeError) goOffline();
    } finally {
      runningSync = undefined;
    }
  })());

// Asks the service worker to save the app pages (it skips if recent)
async function saveAppForOffline() {
  const worker = (await navigator.serviceWorker?.ready)?.active;
  worker?.postMessage({ type: "save-app-for-offline" });
}

const runWhenIdle = (task) => {
  const start = () =>
    "requestIdleCallback" in window
      ? requestIdleCallback(task, { timeout: IDLE_TIMEOUT_MS })
      : setTimeout(task, IDLE_FALLBACK_MS);
  if (document.readyState === "complete") start();
  else addEventListener("load", start, { once: true });
};


// After an upload, pulls the new charts before the page redraws
export const syncAfterUpload = async () => {
  if (offline) return;
  await runningSync;
  await runSync(true);
};

// Backgrounded for over 30 minutes counts as a new app open
const checkWhenReopened = () => {
  let hiddenAt = null;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > REOPEN_AFTER_MS && !offline) runSync(true);
    if (!document.hidden) hiddenAt = null;
  });
};

export async function initOffline(user, sender) {
  sendWaitingChanges = sender;
  statusPill = document.createElement("div");
  statusPill.id = "offlineStatus";
  statusPill.setAttribute("role", "status");
  statusPill.hidden = true;
  document.body.append(statusPill);

  addEventListener("offline", goOffline);
  addEventListener("online", checkConnection);
  checkWhenReopened();

  if (user?.id) await rememberOwner(user.id).catch(() => {});
  await loadSnapshot();
  showRestingStatus();

  if (offline) {
    goOffline();
    checkConnection();
  } else {
    runWhenIdle(() => runSync());
  }
}
