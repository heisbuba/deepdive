import {
  OfflineError,
  WaitingChangesError,
  flashNotice,
  initOffline,
  isOffline,
  noteNetworkFailure,
  noteNetworkSuccess,
} from "./offline.js";
import {
  hasTrustedCopy,
  applyChange,
  applyEmptyTrash,
  applyPurge,
  applyRegimeAdded,
  applyRegimeDeleted,
  applyRegimeEdited,
  applySetupAdded,
  applySetupDeleted,
  applySetupRenamed,
  hasWaitingChangeFor,
  localFacets,
  localImage,
  localImages,
  localLibrary,
  localRegimes,
  localSetups,
  localTargetIds,
  localTrash,
  localUsage,
  markChangeRefused,
  queueChange,
  refusedChanges,
  reloadSavedLibrary,
  removeOutboxChange,
  waitingChangeCount,
  waitingChanges,
  wipeLocalData,
} from "./offline-store.js";

const call = async (url, opts) => {
  let response;
  try {
    response = await fetch(url, opts);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    noteNetworkFailure();
    throw new OfflineError();
  }
  noteNetworkSuccess();
  if (response.status === 401) {
    await wipeLocalData({ keepWaitingChanges: true });
    location.href = "/login";
    throw new Error("unauthorized");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error || body.message || "request failed"), { status: response.status });
  }
  return response.status === 204 ? null : response.json();
};

// Kill switch: localStorage.ddServerReads = "1" sends every library read to the server
const serverReadsForced = () => {
  try {
    return localStorage.getItem("ddServerReads") === "1";
  } catch {
    return false;
  }
};

// Saved copy when it can be trusted, the server otherwise
const read = async (url, readLocal) => {
  await offlineReady;
  if (isOffline() || (!serverReadsForced() && (await hasTrustedCopy()))) return readLocal();
  try {
    return await call(url);
  } catch (error) {
    if (error instanceof OfflineError) return readLocal();
    throw error;
  }
};

const onlineOnly = (url, opts) => {
  if (isOffline()) return Promise.reject(new OfflineError());
  return call(url, opts);
};

// Server change first, then the same change on the saved copy
const change = async (url, opts, applyToCopy) => {
  const result = await onlineOnly(url, opts);
  applyToCopy(result);
  return result;
};

const json = (method, body) => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

// Changes that can wait offline, and the request each sends
const requestFor = (entry) =>
  ({
    update: [`/api/images/${entry.id}`, json("PATCH", entry.body)],
    trash: [`/api/images/${entry.id}`, { method: "DELETE" }],
    restore: [`/api/trash/${entry.id}/restore`, { method: "POST" }],
    bulkTrash: ["/api/bulk/trash", json("POST", entry.target)],
    bulkTags: ["/api/bulk/edit", json("POST", { ...entry.target, add: entry.add, remove: entry.remove, regime_id: entry.regime_id })],
  })[entry.kind];

// Sends now, or queues when the server can't be reached or an older change is still waiting
const submit = async (entry) => {
  if (!isOffline()) {
    try {
      if (await hasWaitingChangeFor(entry)) await sendWaitingChanges();
      if (!(await hasWaitingChangeFor(entry))) {
        const result = await call(...requestFor(entry));
        applyChange(entry);
        return result;
      }
    } catch (error) {
      if (!(error instanceof OfflineError)) throw error;
    }
  }
  const { id: userId } = await api.me();
  const queued = { ...entry, userId, ...(entry.target && { target: { ids: await localTargetIds(entry.target) } }) };
  await queueChange(queued);
  await applyChange(queued);
  flashNotice("Saved in queue");
  return { queued: true };
};

const withLock = (task) => (navigator.locks ? navigator.locks.request("dd-waiting-changes", task) : task());

// Refusals a retry won't fix; any other failure keeps the change waiting
const isRefused = ({ status }) => status >= 400 && status < 500 && ![401, 408, 429].includes(status);

// In order until the queue is empty; stops at the first that can't be sent
async function sendWaitingChanges() {
  const { id: userId } = await api.me();
  let refusedCount = 0;
  await withLock(async () => {
    for (;;) {
      const [next] = await waitingChanges();
      if (!next) return;
      const { key, entry } = next;
      if (entry.userId === userId) {
        try {
          await call(...requestFor(entry));
        } catch (error) {
          if (!isRefused(error)) return;
          refusedCount += 1;
          // Keeps a refused edit
          if (entry.kind === "update") {
            const reason = error.status === 404 ? "This chart is no longer in your library." : error.message;
            await markChangeRefused(key, entry, reason);
            continue;
          }
        }
      }
      await removeOutboxChange(key);
    }
  });
  if (refusedCount) {
    await reloadSavedLibrary();
    flashNotice("Some changes could not be saved");
  }
}

// Sends waiting changes first; refused while some remain
const signOutOf = async (url, opts) => {
  if (isOffline()) throw new OfflineError();
  await sendWaitingChanges();
  const waitingCount = await waitingChangeCount();
  const refusedCount = (await refusedChanges()).length;
  if (waitingCount || refusedCount) throw new WaitingChangesError(waitingCount, refusedCount);
  await call(url, opts);
  await wipeLocalData();
};

let currentUser;

// The Worker embeds the signed-in user in every app page; /api/me is only the fallback
const embeddedUser = () => {
  try {
    return JSON.parse(document.querySelector("#currentUser").textContent);
  } catch {}
};

export const api = {
  me: () => (currentUser ??= Promise.resolve(embeddedUser() ?? call("/api/me"))),
  usage: () => read("/api/account/usage", localUsage),
  setups: () => read("/api/setups", localSetups),
  addSetup: (name) => change("/api/setups", json("POST", { name }), applySetupAdded),
  regimes: () => read("/api/regimes", localRegimes),
  addRegime: (name, color) => change("/api/regimes", json("POST", { name, color }), applyRegimeAdded),
  editRegime: (id, edits) => change(`/api/regimes/${id}`, json("PATCH", edits), () => applyRegimeEdited(id, edits)),
  deleteRegime: (id) => change(`/api/regimes/${id}`, { method: "DELETE" }, () => applyRegimeDeleted(id)),
  library: (params) => read(`/api/library?${new URLSearchParams(params)}`, () => localLibrary(params)),
  images: (params) => read(`/api/images?${new URLSearchParams(params)}`, () => localImages(params)),
  facets: () => read("/api/images/facets", localFacets),
  checkHashes: (hashes) => onlineOnly("/api/images/check", json("POST", { hashes })),
  bulkTrash: (target) => submit({ kind: "bulkTrash", target }),
  bulkEdit: (target, { add, remove, regime_id }) => submit({ kind: "bulkTags", target, add, remove, regime_id }),
  image: (id) => read(`/api/images/${id}`, () => localImage(id)),
  update: (id, body) => submit({ kind: "update", id, body }),
  trash: (id) => submit({ kind: "trash", id }),
  trashList: () => read("/api/trash", localTrash),
  restore: (id) => submit({ kind: "restore", id }),
  purge: (id) => change(`/api/trash/${id}`, { method: "DELETE" }, () => applyPurge(id)),
  emptyTrash: () => change("/api/trash", { method: "DELETE" }, applyEmptyTrash),
  renameSetup: (id, name) =>
    change(`/api/setups/${id}`, json("PATCH", { name }), () => applySetupRenamed(id, name)),
  deleteSetup: (id) => change(`/api/setups/${id}`, { method: "DELETE" }, () => applySetupDeleted(id)),
  updateProfile: (name) => onlineOnly("/api/account/profile", json("PATCH", { name })),
  accounts: () => onlineOnly("/api/auth/list-accounts"),
  changeEmail: (newEmail) =>
    onlineOnly("/api/auth/change-email", json("POST", { newEmail, callbackURL: "/app/account" })),
  changePassword: (currentPassword, newPassword, revokeOtherSessions) =>
    onlineOnly(
      "/api/auth/change-password",
      json("POST", { currentPassword, newPassword, revokeOtherSessions }),
    ),
  signOutAll: () => signOutOf("/api/account/sign-out-all", { method: "POST" }),
  deleteAccount: async () => {
    await onlineOnly("/api/account", json("DELETE", { confirm: "DELETE" }));
    await wipeLocalData();
  },
  signOut: () => signOutOf("/api/auth/sign-out", json("POST", {})),
};

export const thumbUrl = (id) => `/api/images/${id}/thumb`;
export const fileUrl = (id) => `/api/images/${id}/file`;

// Starts offline mode; reads wait until the saved copy is confirmed to be this user's
const offlineReady = api.me().catch(() => undefined).then((user) => initOffline(user, sendWaitingChanges)).catch(() => {});
