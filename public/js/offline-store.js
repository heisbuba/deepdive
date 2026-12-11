// The offline copy of the library: saved in IndexedDB and read back in the same shapes the API returns.
import { normalizeTimeframe, parseTimeframe } from "./timeframe.js";

const DATABASE_NAME = "deepdive-offline";
const STORE_NAME = "keyvalue";
const REFRESH_AFTER_MS = 12 * 60 * 60 * 1000;
const DEFAULT_PAGE_SIZE = 48;
const MAX_PAGE_SIZE = 100;
const SAVED_CACHES = ["dd-pages", "dd-thumbs", "dd-files"];

const openDatabase = () =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const runInStore = async (mode, action) => {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    const request = action(transaction.objectStore(STORE_NAME));
    transaction.oncomplete = () => {
      database.close();
      resolve(request.result);
    };
    transaction.onerror = transaction.onabort = () => {
      database.close();
      reject(transaction.error);
    };
  });
};

export const readValue = (key) => runInStore("readonly", (store) => store.get(key));
export const writeValue = (key, value) => runInStore("readwrite", (store) => store.put(value, key));

// undefined: not read yet. null: nothing saved.
let savedLibrary;

export const loadSnapshot = async () => {
  if (savedLibrary === undefined) savedLibrary = (await readValue("snapshot").catch(() => null)) ?? null;
  return savedLibrary;
};

export const snapshotSavedAt = () => savedLibrary?.savedAt ?? null;

// Download the whole library and save it. False when the server refuses.
export async function downloadSnapshot() {
  const response = await fetch("/api/library/snapshot", { cache: "no-store" });
  if (!response.ok) return false;
  savedLibrary = { ...(await response.json()), savedAt: Date.now() };
  await writeValue("snapshot", savedLibrary);
  await writeValue("stale", false);
  return true;
}

export const markSnapshotStale = () => writeValue("stale", true);

export const needsRefresh = async () => {
  const saved = await loadSnapshot();
  if (!saved || Date.now() - saved.savedAt > REFRESH_AFTER_MS) return true;
  return Boolean(await readValue("stale").catch(() => false));
};

// Remove the saved library, saved pages and saved chart images from this device
export async function wipeLocalData() {
  savedLibrary = null;
  await runInStore("readwrite", (store) => store.clear()).catch(() => {});
  await Promise.all(SAVED_CACHES.map((name) => caches.delete(name))).catch(() => {});
}

// A different account on the same device never sees the previous account's copy
export async function rememberOwner(email) {
  const savedOwner = await readValue("owner").catch(() => null);
  if (savedOwner && savedOwner !== email) await wipeLocalData();
  await writeValue("owner", email);
}

// ---- Reading the saved library ----

const requireSnapshot = async () => {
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
  const symbols = csvValues(params.symbol).map((symbol) => symbol.toLowerCase());
  const timeframes = csvValues(params.timeframe).map((label) => normalizeTimeframe(label) || label);
  const offsetMinutes = Math.max(-840, Math.min(840, Math.trunc(Number(params.tz)) || 0));
  const from = dayStartSeconds(params.from, offsetMinutes);
  const to = dayStartSeconds(params.to, offsetMinutes);
  const term = String(params.q ?? "").trim().slice(0, 100).toLowerCase();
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
    if (from !== null && chart.created_at < from) return false;
    if (to !== null && chart.created_at >= to + 86400) return false;
    if (term) {
      const searchable = [chart.title, chart.notes, chart.symbol, chart.filename, ...chart.setups.map((setup) => setup.name)];
      if (!searchable.some((text) => text?.toLowerCase().includes(term))) return false;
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
  const { setups, ...counts } = overview;
  return { setups, counts, usage, ...(await localImages(params)) };
};

export const localSetups = async () => (await requireSnapshot()).overview;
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
