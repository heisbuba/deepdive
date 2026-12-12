import { OfflineError, initOffline, isOffline, noteNetworkFailure, noteNetworkSuccess } from "./offline.js";
import {
  hasTrustedCopy,
  applyBulkSetups,
  applyBulkTrash,
  applyChartEdit,
  applyEmptyTrash,
  applyPurge,
  applyRestore,
  applySetupAdded,
  applySetupDeleted,
  applySetupRenamed,
  applyTrashed,
  localFacets,
  localImage,
  localImages,
  localLibrary,
  localSetups,
  localTrash,
  localUsage,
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
    await wipeLocalData();
    location.href = "/login";
    throw new Error("unauthorized");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || body.message || "request failed");
  }
  return response.status === 204 ? null : response.json();
};

// Set localStorage.ddServerReads = "1" to make every library read go to the server again
const serverReadsForced = () => {
  try {
    return localStorage.getItem("ddServerReads") === "1";
  } catch {
    return false;
  }
};

// Reads come from the copy on this device when it can be trusted, and from the server otherwise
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

// Anything that needs the server fails right away while offline
const onlineOnly = (url, opts) => {
  if (isOffline()) return Promise.reject(new OfflineError());
  return call(url, opts);
};

// A library change: once it succeeds, the same change is applied to the offline copy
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
  library: (params) => read(`/api/library?${new URLSearchParams(params)}`, () => localLibrary(params)),
  images: (params) => read(`/api/images?${new URLSearchParams(params)}`, () => localImages(params)),
  facets: () => read("/api/images/facets", localFacets),
  checkHashes: (hashes) => onlineOnly("/api/images/check", json("POST", { hashes })),
  bulkTrash: (target) => change("/api/bulk/trash", json("POST", target), () => applyBulkTrash(target)),
  bulkSetups: (target, changes) =>
    change("/api/bulk/setups", json("POST", { ...target, ...changes }), () => applyBulkSetups(target, changes)),
  image: (id) => read(`/api/images/${id}`, () => localImage(id)),
  update: (id, body) => change(`/api/images/${id}`, json("PATCH", body), () => applyChartEdit(id, body)),
  trash: (id) => change(`/api/images/${id}`, { method: "DELETE" }, () => applyTrashed(id)),
  trashList: () => read("/api/trash", localTrash),
  restore: (id) => change(`/api/trash/${id}/restore`, { method: "POST" }, () => applyRestore(id)),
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
  signOutAll: async () => {
    await onlineOnly("/api/account/sign-out-all", { method: "POST" });
    await wipeLocalData();
  },
  deleteAccount: async () => {
    await onlineOnly("/api/account", json("DELETE", { confirm: "DELETE" }));
    await wipeLocalData();
  },
  signOut: async () => {
    await onlineOnly("/api/auth/sign-out", json("POST", {}));
    await wipeLocalData();
  },
};

export const thumbUrl = (id) => `/api/images/${id}/thumb`;
export const fileUrl = (id) => `/api/images/${id}/file`;

// Offline mode starts with the app; reads wait until the saved copy is confirmed to belong to this user
const offlineReady = api.me().catch(() => undefined).then(initOffline).catch(() => {});
