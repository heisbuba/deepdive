// The offline copy of the library: IndexedDB, read back in the API's shapes.
import { normalizeChartDate, normalizeTimeframe, parseTimeframe } from "./chart-fields.js";

const DATABASE_NAME = "deepdive-offline";
const DATABASE_VERSION = 4;
const SETTINGS_STORE = "keyvalue";
const CHARTS_STORE = "charts";
const OUTBOX_STORE = "outbox";
const BOTH_STORES = [SETTINGS_STORE, CHARTS_STORE];
const LIBRARY_KEY = "library";
const SESSION_CHECK_KEY = "deepdive-library-checked";
const COPY_CHANNEL_NAME = "deepdive-library-copy";
const FULL_DOWNLOAD_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_PAGE_SIZE = 48;
const MAX_PAGE_SIZE = 100;
const THUMBNAILS_CACHE = "dd-thumbs";
const FULL_FILES_CACHE = "dd-files";
const SAVED_CACHES = ["dd-pages", THUMBNAILS_CACHE, FULL_FILES_CACHE];

// Deletes the saved thumbnails and full-size images of charts that are gone
const forgetSavedImages = async (chartIds) => {
  try {
    const [thumbnails, files] = await Promise.all([caches.open(THUMBNAILS_CACHE), caches.open(FULL_FILES_CACHE)]);
    for (const id of chartIds) {
      await Promise.all([thumbnails.delete(`/api/images/${id}/thumb`), files.delete(`/api/images/${id}/file`)]);
    }
  } catch {}
};

const openDatabase = () =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = ({ oldVersion }) => {
      if (oldVersion < 1) request.result.createObjectStore(SETTINGS_STORE);
      if (oldVersion < 2) {
        request.result.createObjectStore(CHARTS_STORE, { keyPath: "id" });
        // v1 kept the whole library in one value; dropped and downloaded again
        request.transaction.objectStore(SETTINGS_STORE).delete("snapshot");
      }
      if (oldVersion < 3) request.result.createObjectStore(OUTBOX_STORE, { autoIncrement: true });
      // v4 adds regimes: the saved library is dropped and downloaded again
      if (oldVersion < 4) request.transaction.objectStore(SETTINGS_STORE).delete(LIBRARY_KEY);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

// action gets one store per name and returns a request, or a list of them
const runInStores = async (storeNames, mode, action) => {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeNames, mode);
    const requests = action(...[storeNames].flat().map((name) => transaction.objectStore(name)));
    transaction.oncomplete = () => {
      database.close();
      resolve(Array.isArray(requests) ? requests.map((request) => request.result) : requests?.result);
    };
    transaction.onerror = transaction.onabort = () => {
      database.close();
      reject(transaction.error);
    };
  });
};

const runInStore = (mode, action) => runInStores(SETTINGS_STORE, mode, action);
const readValue = (key) => runInStore("readonly", (store) => store.get(key));
const writeValue = (key, value) => runInStore("readwrite", (store) => store.put(value, key));

// Saved as one record per chart plus one for the rest; memory has the server snapshot's shape
const newestFirst = (a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1);
const newestTrashedFirst = (a, b) => b.deleted_at - a.deleted_at || newestFirst(a, b);
const sortCharts = (library) => {
  library.images.sort(newestFirst);
  library.trash.images.sort(newestTrashedFirst);
};

const libraryRecord = ({ images, trash, ...rest }) => ({ ...rest, retentionDays: trash.retentionDays });

const assembleLibrary = ({ retentionDays, ...rest }, charts) => {
  const library = {
    ...rest,
    images: charts.filter((chart) => chart.deleted_at == null),
    trash: { images: charts.filter((chart) => chart.deleted_at != null), retentionDays },
  };
  sortCharts(library);
  return library;
};

const readSavedLibrary = async () => {
  const [record, charts] = await runInStores(BOTH_STORES, "readonly", (settings, chartStore) => [
    settings.get(LIBRARY_KEY),
    chartStore.getAll(),
  ]);
  return record ? assembleLibrary(record, charts) : null;
};

// One transaction: an interrupted save leaves the old copy intact
const saveWholeLibrary = (library) =>
  runInStores(BOTH_STORES, "readwrite", (settings, chartStore) => {
    chartStore.clear();
    for (const chart of [...library.images, ...library.trash.images]) chartStore.put(chart);
    settings.put(libraryRecord(library), LIBRARY_KEY);
    settings.put(false, "stale");
  });

// Changes made offline (outbox), kept in order; refused ones stay until discarded
const readOutbox = async () => {
  const [keys, entries] = await runInStores(OUTBOX_STORE, "readonly", (outbox) => [outbox.getAllKeys(), outbox.getAll()]);
  return keys.map((key, position) => ({ key, entry: entries[position] }));
};

export const waitingChanges = async () => (await readOutbox()).filter(({ entry }) => !entry.refusedReason);
export const refusedChanges = async () => (await readOutbox()).filter(({ entry }) => entry.refusedReason);
export const waitingChangeCount = async () => (await waitingChanges()).length;
export const removeOutboxChange = (key) => runInStores(OUTBOX_STORE, "readwrite", (outbox) => outbox.delete(key));
export const markChangeRefused = (key, entry, refusedReason) =>
  runInStores(OUTBOX_STORE, "readwrite", (outbox) => outbox.put({ ...entry, refusedReason }, key));
export const queueChange = (entry) => runInStores(OUTBOX_STORE, "readwrite", (outbox) => outbox.add(entry));

// A chart change waits behind that chart's queue; a bulk change waits behind any queue
export const hasWaitingChangeFor = async ({ id }) =>
  (await waitingChanges()).some(({ entry }) => !id || entry.id === id || entry.target?.ids.includes(id));

// Charts changed or removed since the last save; only these are written
const touchedChartIds = new Set();
const touch = (chartOrId) => touchedChartIds.add(typeof chartOrId === "string" ? chartOrId : chartOrId.id);

const saveTouchedCharts = (library) => {
  const chartsById = new Map([...library.images, ...library.trash.images].map((chart) => [chart.id, chart]));
  const ids = [...touchedChartIds];
  touchedChartIds.clear();
  return runInStores(BOTH_STORES, "readwrite", (settings, chartStore) => {
    for (const id of ids) {
      const chart = chartsById.get(id);
      if (chart) chartStore.put(chart);
      else chartStore.delete(id);
    }
    settings.put(libraryRecord(library), LIBRARY_KEY);
  });
};

// undefined: not read yet. null: nothing saved.
let savedLibrary;
let lastSyncedAt = null;
let copyIsStale = false;

let copyVersion = 0; // goes up each time another tab replaces the saved copy
let loadingCopy;

// Reads again if another tab saved meanwhile
const loadCopyFromDisk = async () => {
  for (;;) {
    const version = copyVersion;
    const library = await readSavedLibrary().catch(() => null);
    const syncedAt = await readValue("syncedAt").catch(() => null);
    const stale = Boolean(await readValue("stale").catch(() => false));
    if (version !== copyVersion) continue;
    savedLibrary = library;
    lastSyncedAt = syncedAt ?? library?.savedAt ?? null;
    copyIsStale = stale;
    return;
  }
};

export const loadSnapshot = async () => {
  while (savedLibrary === undefined) await (loadingCopy ??= loadCopyFromDisk().finally(() => (loadingCopy = undefined)));
  return savedLibrary;
};

// Has a marker and is not flagged out of date
export const hasTrustedCopy = async () => {
  const saved = await loadSnapshot();
  return Boolean(saved) && saved.marker !== undefined && !copyIsStale;
};

// Tells other tabs to reload when one saves
const copyChannel = "BroadcastChannel" in globalThis ? new BroadcastChannel(COPY_CHANNEL_NAME) : null;
const announceCopyChanged = () => dispatchEvent(new Event("dd:library-updated"));
if (copyChannel) {
  copyChannel.onmessage = () => {
    savedLibrary = undefined;
    copyVersion += 1;
    touchedChartIds.clear();
    announceCopyChanged();
  };
}

const wasCheckedThisSession = () => {
  try {
    return sessionStorage.getItem(SESSION_CHECK_KEY) === "1";
  } catch {
    return false;
  }
};
const markCheckedThisSession = () => {
  try {
    sessionStorage.setItem(SESSION_CHECK_KEY, "1");
  } catch {}
};

// When this device last confirmed its copy with the server
export const snapshotSavedAt = () => lastSyncedAt;

// False when the server refuses
async function downloadSnapshot() {
  const response = await fetch("/api/library/snapshot", { cache: "no-store" });
  if (!response.ok) return false;
  savedLibrary = { ...(await response.json()), savedAt: Date.now() };
  sortCharts(savedLibrary);
  const waiting = await waitingChanges();
  if (waiting.length) {
    reapplyWaitingChanges(savedLibrary, waiting);
    recountOverview(savedLibrary);
  }
  touchedChartIds.clear();
  await saveWholeLibrary(savedLibrary);
  copyIsStale = false;
  await rememberSyncTime();
  copyChannel?.postMessage("saved");
  return true;
}

const markSnapshotStale = () => {
  copyIsStale = true;
  return writeValue("stale", true);
};

const rememberSyncTime = async () => {
  lastSyncedAt = Date.now();
  markCheckedThisSession();
  await writeValue("syncedAt", lastSyncedAt);
};

// Downloads, and tells pages showing the old copy to redraw
const downloadAndAnnounce = async (pagesShowTheCopy) => {
  const downloaded = await downloadSnapshot();
  if (downloaded && pagesShowTheCopy) announceCopyChanged();
  return downloaded;
};

// Replaces the saved copy with the server's, or flags it for the next sync
export const reloadSavedLibrary = () =>
  downloadAndAnnounce(true)
    .then((downloaded) => downloaded || markSnapshotStale())
    .catch(markSnapshotStale);

// Once per app open: asks what changed. Downloads all on first use, after a failure, or 30 days away
export async function syncLibrary({ force = false } = {}) {
  const saved = await loadSnapshot();
  const hadTrustedCopy = await hasTrustedCopy();
  if (!hadTrustedCopy || Date.now() - (lastSyncedAt ?? 0) > FULL_DOWNLOAD_AFTER_MS) {
    return downloadAndAnnounce(hadTrustedCopy);
  }
  if (!force && wasCheckedThisSession()) return true;

  const response = await fetch(`/api/library/changes?since=${saved.marker}`, { cache: "no-store" });
  if (!response.ok) return false;
  const changes = await response.json();
  if (changes.reset) return downloadAndAnnounce(true);

  if (changes.marker !== saved.marker) {
    const waiting = await waitingChanges();
    await changeSnapshot((snapshot) => {
      mergeChanges(snapshot, changes);
      reapplyWaitingChanges(snapshot, waiting);
    });
    announceCopyChanged();
  }
  await rememberSyncTime();
  return true;
}

// keepWaitingChanges (session ended) keeps the waiting changes and their owner for the next sign-in
export async function wipeLocalData({ keepWaitingChanges = false } = {}) {
  savedLibrary = null;
  lastSyncedAt = null;
  copyIsStale = false;
  touchedChartIds.clear();
  const owner = keepWaitingChanges ? await readValue("owner").catch(() => null) : null;
  await runInStores([...BOTH_STORES, OUTBOX_STORE], "readwrite", (settings, chartStore, outbox) => {
    settings.clear();
    chartStore.clear();
    if (keepWaitingChanges) settings.put(owner, "owner");
    else outbox.clear();
  }).catch(() => {});
  await Promise.all(SAVED_CACHES.map((name) => caches.delete(name))).catch(() => {});
}

// A different account never sees the previous account's copy
export async function rememberOwner(userId) {
  const savedOwner = await readValue("owner").catch(() => null);
  if (savedOwner && savedOwner !== userId) await wipeLocalData();
  await writeValue("owner", userId);
}

// ---- Reading the saved library ----

const requireSnapshot = async () => {
  await pendingChange;
  const saved = await loadSnapshot();
  if (!saved) throw new Error("Nothing is saved for offline use yet. Open your library once while online.");
  return saved;
};

const csvValues = (value) => [
  ...new Set(
    String(value ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean),
  ),
].slice(0, 20);

// "YYYY-MM-DD" as unix seconds at local midnight, given the browser's Date.getTimezoneOffset()
const dayStartSeconds = (day, offsetMinutes) => {
  const seconds = /^\d{4}-\d{2}-\d{2}$/.test(day ?? "") ? Date.parse(`${day}T00:00:00Z`) / 1000 : NaN;
  return Number.isFinite(seconds) ? seconds + offsetMinutes * 60 : null;
};

// Same rules as buildFilter in src/lib/filter.ts; change both together
const filterCharts = (charts, params) => {
  const setupIds = csvValues(params.setup);
  const regimeIds = csvValues(params.regime);
  const symbols = csvValues(params.symbol).map((symbol) => symbol.toLowerCase());
  const timeframes = csvValues(params.timeframe).map((label) => normalizeTimeframe(label) || label);
  const offsetMinutes = Math.max(-840, Math.min(840, Math.trunc(Number(params.tz)) || 0));
  const from = dayStartSeconds(params.from, offsetMinutes);
  const to = dayStartSeconds(params.to, offsetMinutes);
  const words = [...new Set(String(params.q ?? "").toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 4).map((word) => word.slice(0, 50));
  const mustHaveAllSetups = params.match === "all";

  return charts.filter((chart) => {
    const chartSetupIds = chart.setups.map((setup) => setup.id);
    if (setupIds[0] === "none") {
      if (chartSetupIds.length) return false;
    } else if (setupIds.length) {
      const matching = setupIds.filter((id) => chartSetupIds.includes(id)).length;
      if (mustHaveAllSetups ? matching !== setupIds.length : !matching) return false;
    }
    if (symbols.length && !symbols.includes((chart.symbol ?? "").toLowerCase())) return false;
    if (timeframes.length && !timeframes.includes(chart.timeframe)) return false;
    if (from !== null && (chart.chart_date ? chart.chart_date < params.from : chart.created_at < from)) return false;
    if (to !== null && (chart.chart_date ? chart.chart_date > params.to : chart.created_at >= to + 86400)) return false;
    if (regimeIds.length && !regimeIds.includes(chart.regime_id ?? "none")) return false;
    if (words.length) {
      const searchable = [chart.title, chart.notes, chart.symbol, chart.filename, ...chart.setups.map((setup) => setup.name)].map((text) => (text ?? "").toLowerCase());
      if (!words.every((word) => searchable.some((text) => text.includes(word)))) return false;
    }
    return true;
  });
};

const pageOf = (charts, params) => {
  const limit = Math.min(Number(params.limit) || DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  const offset = Math.max(Number(params.offset) || 0, 0);
  // Like the server, only the first page reports the total
  return { images: charts.slice(offset, offset + limit), total: offset ? null : charts.length };
};

export const localImages = async (params) => pageOf(filterCharts((await requireSnapshot()).images, params), params);

export const localLibrary = async (params) => {
  const { overview, usage } = await requireSnapshot();
  const { setups, regimes, ...counts } = overview;
  return { setups, regimes, counts, usage, ...(await localImages(params)) };
};

export const localSetups = async () => (await requireSnapshot()).overview;
export const localRegimes = async () => ({ regimes: (await requireSnapshot()).overview.regimes });
export const localUsage = async () => (await requireSnapshot()).usage;
export const localTrash = async () => (await requireSnapshot()).trash;

export const localImage = async (id) => {
  const chart = (await requireSnapshot()).images.find((candidate) => candidate.id === id);
  if (!chart) throw new Error("This chart is not saved for offline use.");
  return chart;
};

// Values the filter panel offers, with how many charts use each
export const localFacets = async () => {
  const { images } = await requireSnapshot();
  const countValues = (values, keyOf) => {
    const groups = new Map();
    for (const value of values.filter(Boolean)) {
      const group = groups.get(keyOf(value)) ?? { value, count: 0 };
      group.count += 1;
      groups.set(keyOf(value), group);
    }
    return [...groups.values()];
  };
  const secondsOf = (label) => parseTimeframe(label) ?? Infinity;
  return {
    symbols: countValues(images.map((chart) => chart.symbol), (symbol) => symbol.toLowerCase()).sort(
      (a, b) => b.count - a.count,
    ),
    timeframes: countValues(images.map((chart) => chart.timeframe), (label) => label).sort(
      (a, b) => secondsOf(a.value) - secondsOf(b.value) || a.value.localeCompare(b.value),
    ),
  };
};

const FIELD_LABELS = { title: "Title", symbol: "Ticker", timeframe: "Timeframe", chart_date: "Snap date", regime_id: "Regime", setups: "Setups", notes: "Notes" };

// Refused edits as readable text, with the chart's name
export const describeRefusedChanges = async () => {
  const refused = await refusedChanges();
  const saved = await loadSnapshot();
  const charts = saved ? [...saved.images, ...saved.trash.images] : [];
  const setupNames = new Map(saved?.overview.setups.map((setup) => [setup.id, setup.name]));
  const regimeNames = new Map(saved?.overview.regimes.map((regime) => [regime.id, regime.name]));
  return refused.map(({ key, entry }) => {
    const chart = charts.find((candidate) => candidate.id === entry.id);
    const lines = Object.entries(entry.body).map(([field, value]) => {
      const text =
        field === "setups" ? value.map((id) => setupNames.get(id) ?? id).join(", ") : field === "regime_id" ? regimeNames.get(value) : value;
      return `${FIELD_LABELS[field]}: ${text || "(cleared)"}`;
    });
    return {
      key,
      chartName: chart?.title || chart?.symbol || chart?.filename || "Deleted chart",
      reason: entry.refusedReason,
      text: lines.join("\n"),
    };
  });
};

// ---- Applying changes (online, and from the waiting list) ----

const nowSeconds = () => Math.floor(Date.now() / 1000);
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
const cleanText = (value, maxLength) =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, maxLength) : null;

// Sidebar counts, recomputed from the saved charts
const recountOverview = (saved) => {
  const chartsPerSetup = new Map();
  for (const chart of saved.images) {
    for (const setup of chart.setups) chartsPerSetup.set(setup.id, (chartsPerSetup.get(setup.id) ?? 0) + 1);
  }
  saved.overview = {
    setups: saved.overview.setups.map((setup) => ({ ...setup, count: chartsPerSetup.get(setup.id) ?? 0 })),
    regimes: (saved.overview.regimes ?? []).map((regime) => ({
      ...regime,
      count: saved.images.filter((chart) => chart.regime_id === regime.id).length,
    })),
    total: saved.images.length,
    unassigned: saved.images.filter((chart) => !chart.setups.length).length,
    trashed: saved.trash.images.length,
  };
};

const setupSummaries = (saved, setupIds) =>
  saved.overview.setups
    .filter((setup) => setupIds.includes(setup.id))
    .map(({ id, name, color }) => ({ id, name, color }));

// Charts named by ids or selected by a filter
const targetCharts = (saved, { ids, filter } = {}) => {
  if (Array.isArray(ids)) {
    const wantedIds = new Set(ids);
    return saved.images.filter((chart) => wantedIds.has(chart.id));
  }
  const params = Object.fromEntries(Object.entries(Object(filter)).map(([key, value]) => [key, String(value)]));
  return filterCharts(saved.images, params);
};

let pendingChange = Promise.resolve();
let pendingSave = Promise.resolve();
let saveIsScheduled = false;

// Changes run one at a time and reads wait; a failure flags the copy out of date
const changeSnapshot = (mutate) => {
  pendingChange = pendingChange
    .then(async () => {
      const saved = await loadSnapshot();
      if (!saved) return;
      mutate(saved);
      recountOverview(saved);
      saveChangesInBackground();
    })
    .catch(() => {
      savedLibrary = undefined;
      touchedChartIds.clear();
      return markSnapshotStale().catch(() => {});
    });
  return pendingChange;
};

// Saved after the change shows; changes in a row are saved once
const saveChangesInBackground = () => {
  if (saveIsScheduled) return;
  saveIsScheduled = true;
  pendingSave = pendingSave
    .then(async () => {
      saveIsScheduled = false;
      if (!savedLibrary) return; // another tab replaced the copy meanwhile
      await saveTouchedCharts(savedLibrary);
      copyChannel?.postMessage("saved");
    })
    .catch(() => markSnapshotStale().catch(() => {}));
};

const editChart = (saved, id, body) => {
  const chart = saved.images.find((candidate) => candidate.id === id);
  if (!chart) return;
  if ("title" in body) chart.title = cleanText(body.title, 200);
  if ("symbol" in body) chart.symbol = cleanText(body.symbol, 30)?.toUpperCase() ?? null;
  if ("timeframe" in body) {
    const label = cleanText(body.timeframe, 10);
    chart.timeframe = label === null ? null : normalizeTimeframe(label) || null;
  }
  if ("chart_date" in body) chart.chart_date = normalizeChartDate(body.chart_date) || null;
  if ("regime_id" in body) chart.regime_id = saved.overview.regimes.some((regime) => regime.id === body.regime_id) ? body.regime_id : null;
  if ("notes" in body) chart.notes = typeof body.notes === "string" ? body.notes.slice(0, 5000) : "";
  if ("setups" in body) chart.setups = setupSummaries(saved, Array.isArray(body.setups) ? body.setups : []);
  chart.updated_at = nowSeconds();
  touch(chart);
};

const trashCharts = (saved, target) => {
  const movedCharts = targetCharts(saved, target);
  const movedIds = new Set(movedCharts.map((chart) => chart.id));
  const deletedAt = nowSeconds();
  saved.images = saved.images.filter((chart) => !movedIds.has(chart.id));
  saved.trash.images = [...movedCharts.map((chart) => ({ ...chart, deleted_at: deletedAt })), ...saved.trash.images];
  saved.trash.images.sort(newestTrashedFirst);
  movedCharts.forEach(touch);
};

const restoreChart = (saved, id) => {
  const trashedChart = saved.trash.images.find((candidate) => candidate.id === id);
  if (!trashedChart) return;
  saved.trash.images = saved.trash.images.filter((candidate) => candidate.id !== id);
  const chart = { ...trashedChart };
  delete chart.deleted_at;
  chart.setups = setupSummaries(saved, chart.setups.map((setup) => setup.id));
  saved.images.push(chart);
  saved.images.sort(newestFirst);
  touch(chart);
};

// regime_id is left out when only setups change; "" or an unknown id means no regime
const tagCharts = (saved, target, { add = [], remove = [], regime_id }) => {
  const setupsToAdd = setupSummaries(saved, add);
  const regimeId = saved.overview.regimes.some((regime) => regime.id === regime_id) ? regime_id : null;
  for (const chart of targetCharts(saved, target)) {
    if (regime_id !== undefined) chart.regime_id = regimeId;
    for (const setup of setupsToAdd) {
      if (!chart.setups.some((existing) => existing.id === setup.id)) chart.setups.push({ ...setup });
    }
    chart.setups = chart.setups.filter((setup) => !remove.includes(setup.id));
    chart.setups.sort(byName);
    touch(chart);
  }
};

// Queueable changes: one implementation for online and offline
const mutations = {
  update: (saved, { id, body }) => editChart(saved, id, body),
  trash: (saved, { id }) => trashCharts(saved, { ids: [id] }),
  restore: (saved, { id }) => restoreChart(saved, id),
  bulkTrash: (saved, { target }) => trashCharts(saved, target),
  bulkTags: (saved, { target, add, remove, regime_id }) => tagCharts(saved, target, { add, remove, regime_id }),
};

export const applyChange = (entry) => changeSnapshot((saved) => mutations[entry.kind](saved, entry));

// A bulk target as ids, so a waiting change names the exact charts
export const localTargetIds = async (target) => targetCharts(await requireSnapshot(), target).map((chart) => chart.id);

// Keeps waiting changes visible on top of what the server sent
const reapplyWaitingChanges = (saved, waiting) => waiting.forEach(({ entry }) => mutations[entry.kind](saved, entry));

// Deleting for good frees the chart's space in the usage numbers
const removeFromTrash = (saved, shouldRemove) => {
  const removedCharts = saved.trash.images.filter(shouldRemove);
  saved.trash.images = saved.trash.images.filter((chart) => !shouldRemove(chart));
  removedCharts.forEach(touch);
  forgetSavedImages(removedCharts.map((chart) => chart.id));
  const freedBytes = removedCharts.reduce((total, chart) => total + (chart.size_bytes ?? 0), 0);
  saved.usage.count = Math.max(saved.usage.count - removedCharts.length, 0);
  saved.usage.bytes = Math.max(saved.usage.bytes - freedBytes, 0);
};

export const applyPurge = (id) => changeSnapshot((saved) => removeFromTrash(saved, (chart) => chart.id === id));
export const applyEmptyTrash = () => changeSnapshot((saved) => removeFromTrash(saved, () => true));

export const applySetupAdded = (setup) =>
  changeSnapshot((saved) => {
    if (saved.overview.setups.some((existing) => existing.id === setup.id)) return;
    saved.overview.setups.push({ id: setup.id, name: setup.name, color: setup.color, count: 0 });
    saved.overview.setups.sort(byName);
  });

export const applySetupRenamed = (id, name) =>
  changeSnapshot((saved) => {
    const setup = saved.overview.setups.find((candidate) => candidate.id === id);
    if (!setup) return;
    setup.name = name.trim().slice(0, 30);
    saved.overview.setups.sort(byName);
    for (const chart of [...saved.images, ...saved.trash.images]) {
      if (!chart.setups.some((chartSetup) => chartSetup.id === id)) continue;
      for (const chartSetup of chart.setups) if (chartSetup.id === id) chartSetup.name = setup.name;
      chart.setups.sort(byName);
      touch(chart);
    }
  });

export const applySetupDeleted = (id) =>
  changeSnapshot((saved) => {
    saved.overview.setups = saved.overview.setups.filter((setup) => setup.id !== id);
    for (const chart of [...saved.images, ...saved.trash.images]) {
      if (!chart.setups.some((setup) => setup.id === id)) continue;
      chart.setups = chart.setups.filter((setup) => setup.id !== id);
      touch(chart);
    }
  });

export const applyRegimeAdded = (regime) =>
  changeSnapshot((saved) => {
    if (saved.overview.regimes.some((existing) => existing.id === regime.id)) return;
    saved.overview.regimes.push({ ...regime, count: 0 });
    saved.overview.regimes.sort(byName);
  });

export const applyRegimeEdited = (id, edits) =>
  changeSnapshot((saved) => {
    const regime = saved.overview.regimes.find((candidate) => candidate.id === id);
    if (!regime) return;
    if (edits.name) regime.name = edits.name.slice(0, 30);
    if (edits.color) regime.color = edits.color;
    saved.overview.regimes.sort(byName);
  });

// Its charts go back to no regime, as on the server
export const applyRegimeDeleted = (id) =>
  changeSnapshot((saved) => {
    saved.overview.regimes = saved.overview.regimes.filter((regime) => regime.id !== id);
    for (const chart of [...saved.images, ...saved.trash.images]) {
      if (chart.regime_id !== id) continue;
      chart.regime_id = null;
      touch(chart);
    }
  });

// Merges the server's changes into the copy; the server's version of a chart wins
const mergeChanges = (saved, changes) => {
  if (changes.setups) saved.overview.setups = changes.setups.map((setup) => ({ ...setup, count: 0 }));
  if (changes.regimes) saved.overview.regimes = changes.regimes.map((regime) => ({ ...regime, count: 0 }));
  const setupById = new Map(
    saved.overview.setups.map(({ id, name, color }) => [id, { id, name, color }]),
  );

  const changedIds = new Set([...changes.charts.map((chart) => chart.id), ...changes.removedChartIds]);
  changedIds.forEach(touch);
  forgetSavedImages(changes.removedChartIds);
  saved.images = saved.images.filter((chart) => !changedIds.has(chart.id));
  saved.trash.images = saved.trash.images.filter((chart) => !changedIds.has(chart.id));

  for (const { setupIds, ...chart } of changes.charts) {
    chart.setups = setupIds.map((id) => setupById.get(id)).filter(Boolean);
    if (chart.deleted_at === null) {
      delete chart.deleted_at;
      saved.images.push(chart);
    } else {
      saved.trash.images.push(chart);
    }
  }

  // Setup names and colors can have changed for charts that were not touched
  for (const chart of [...saved.images, ...saved.trash.images]) {
    const setups = chart.setups.map((setup) => setupById.get(setup.id)).filter(Boolean).sort(byName);
    if (JSON.stringify(setups) !== JSON.stringify(chart.setups)) touch(chart);
    chart.setups = setups;
  }
  sortCharts(saved);
  if (changes.usage) saved.usage = changes.usage;
  saved.marker = changes.marker;
};
