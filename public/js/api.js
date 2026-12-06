import {
  OfflineError,
  initOffline,
  localImage,
  localImages,
  localLibrary,
  localSetups,
  localTrash,
  localUsage,
  noteNetworkFailure,
  noteNetworkOk,
  syncIfStale,
  syncSoon,
  wipeLocalData,
} from "./offline.js";

const call = async (url, opts) => {
  if (!navigator.onLine) {
    noteNetworkFailure();
    throw new OfflineError();
  }
  let r;
  try {
    r = await fetch(url, opts);
  } catch {
    // The request never reached the server: offline, which is not the same as signed out
    noteNetworkFailure();
    throw new OfflineError();
  }
  noteNetworkOk();
  if (r.status === 401) {
    location.href = "/login";
    throw new Error("unauthorized");
  }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "request failed");
  return r.status === 204 ? null : r.json();
};

// Reads fall back to the copy saved on this device when there is no connection
const read = (url, local) =>
  call(url).catch((error) => (error instanceof OfflineError ? local() : Promise.reject(error)));

// Writes need a connection; afterwards the saved copy is refreshed
const write = (url, opts) =>
  call(url, opts).then((result) => {
    syncSoon();
    return result;
  });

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

// Ends this device's session data too: nothing private stays behind
const leave = (request) =>
  request.then(async (result) => {
    await wipeLocalData();
    return result;
  });

export const api = {
  me: () => (currentUser ??= Promise.resolve(embeddedUser() ?? call("/api/me"))),
  usage: () => read("/api/account/usage", localUsage),
  setups: () => read("/api/setups", localSetups),
  addSetup: (name) => write("/api/setups", json("POST", { name })),
  library: (params) =>
    read(`/api/library?${new URLSearchParams(params)}`, () => localLibrary(params)).then((data) => {
      syncIfStale();
      return data;
    }),
  images: (params) => read(`/api/images?${new URLSearchParams(params)}`, () => localImages(params)),
  image: (id) => read(`/api/images/${id}`, () => localImage(id)),
  update: (id, body) => write(`/api/images/${id}`, json("PATCH", body)),
  trash: (id) => write(`/api/images/${id}`, { method: "DELETE" }),
  trashList: () => read("/api/trash", localTrash),
  restore: (id) => write(`/api/trash/${id}/restore`, { method: "POST" }),
  purge: (id) => write(`/api/trash/${id}`, { method: "DELETE" }),
  emptyTrash: () => write("/api/trash", { method: "DELETE" }),
  renameSetup: (id, name) => write(`/api/setups/${id}`, json("PATCH", { name })),
  deleteSetup: (id) => write(`/api/setups/${id}`, { method: "DELETE" }),
  updateProfile: (name) => call("/api/account/profile", json("PATCH", { name })),
  signOutAll: () => leave(call("/api/account/sign-out-all", { method: "POST" })),
  deleteAccount: () => leave(call("/api/account", json("DELETE", { confirm: "DELETE" }))),
  signOut: () => leave(call("/api/auth/sign-out", json("POST", {}))),
};

export const thumbUrl = (id) => `/api/images/${id}/thumb`;
export const fileUrl = (id) => `/api/images/${id}/file`;

initOffline(embeddedUser());
