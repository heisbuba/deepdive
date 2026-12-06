const call = async (url, opts) => {
  const r = await fetch(url, opts);
  if (r.status === 401) {
    location.href = "/login";
    throw new Error("unauthorized");
  }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "request failed");
  return r.status === 204 ? null : r.json();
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
  usage: () => call("/api/account/usage"),
  setups: () => call("/api/setups"),
  addSetup: (name) => call("/api/setups", json("POST", { name })),
  library: (params) => call(`/api/library?${new URLSearchParams(params)}`),
  images: (params) => call(`/api/images?${new URLSearchParams(params)}`),
  facets: () => call("/api/images/facets"),
  bulkTrash: (target) => call("/api/bulk/trash", json("POST", target)),
  bulkSetups: (target, changes) => call("/api/bulk/setups", json("POST", { ...target, ...changes })),
  image: (id) => call(`/api/images/${id}`),
  update: (id, body) => call(`/api/images/${id}`, json("PATCH", body)),
  trash: (id) => call(`/api/images/${id}`, { method: "DELETE" }),
  trashList: () => call("/api/trash"),
  restore: (id) => call(`/api/trash/${id}/restore`, { method: "POST" }),
  purge: (id) => call(`/api/trash/${id}`, { method: "DELETE" }),
  emptyTrash: () => call("/api/trash", { method: "DELETE" }),
  renameSetup: (id, name) => call(`/api/setups/${id}`, json("PATCH", { name })),
  deleteSetup: (id) => call(`/api/setups/${id}`, { method: "DELETE" }),
  updateProfile: (name) => call("/api/account/profile", json("PATCH", { name })),
  signOutAll: () => call("/api/account/sign-out-all", { method: "POST" }),
  deleteAccount: () => call("/api/account", json("DELETE", { confirm: "DELETE" })),
  signOut: () => call("/api/auth/sign-out", json("POST", {})),
};

export const thumbUrl = (id) => `/api/images/${id}/thumb`;
export const fileUrl = (id) => `/api/images/${id}/file`;
