import { api, thumbUrl } from "./api.js";
import { $, formatBytes, fromTemplate, setMeter } from "./ui.js";
import { initShell } from "./shell.js";
import { flashNotice, isOffline, syncAfterUpload } from "./offline.js";
import { NO_FILTERS, filtersFromParams, filtersToParams, initFilters } from "./filters.js";
import { initSelection } from "./selection.js";
import { initUpload } from "./upload.js";
import { initViewer } from "./viewer.js";

const MAX_VISIBLE_CHIPS = 2;

const state = {
  filters: structuredClone(NO_FILTERS), // setupIds may also be ["none"] for charts without a setup
  query: "",
  items: [],
  total: 0,
  setups: [],
  regimes: [],
  counts: { total: 0, unassigned: 0, trashed: 0 },
};
let requestCounter = 0;

const isCurrentSetup = (key) => {
  const { setupIds } = state.filters;
  return key === "all" ? !setupIds.length : setupIds.length === 1 && setupIds[0] === key;
};

const setupChip = (setup) => {
  const chip = fromTemplate("#setupChipTemplate", { name: setup.name });
  chip.dataset.setup = setup.id;
  chip.style.setProperty("--c", setup.color || "var(--dim)");
  return chip;
};

const regimeChip = (regime) => {
  const chip = fromTemplate("#setupChipTemplate", { name: regime.name });
  chip.dataset.regime = regime.id;
  chip.style.setProperty("--c", regime.color || "var(--dim)");
  return chip;
};

const sidebarItem = (key, name, count, color) => {
  const item = fromTemplate("#sidebarItemTemplate", { name, count });
  const dot = item.querySelector("i");
  item.dataset.setup = key;
  item.setAttribute("aria-pressed", String(isCurrentSetup(key)));
  dot.hidden = !color;
  if (color) dot.style.background = color;
  return item;
};

const renderSidebar = () => {
  $("#setupList").replaceChildren(
    sidebarItem("all", "All charts", state.counts.total),
    ...state.setups.map((setup) => sidebarItem(setup.id, setup.name, setup.count, setup.color)),
    sidebarItem("none", "No setup", state.counts.unassigned),
  );
  $("#trashCount").textContent = state.counts.trashed || "";
};

const chartCard = (item) => {
  const card = fromTemplate("#chartCardTemplate", {
    thumbnail: thumbUrl(item.id),
    title: item.title || item.symbol || item.filename,
    timeframe: item.timeframe || "",
  });
  const hidden = item.setups.length - MAX_VISIBLE_CHIPS;
  card.dataset.id = item.id;
  const regime = state.regimes.find(({ id }) => id === item.regime_id);
  if (regime) card.querySelector(".setup-chips").append(regimeChip(regime));
  card
    .querySelector(".setup-chips")
    .append(...item.setups.slice(0, MAX_VISIBLE_CHIPS).map(setupChip));
  if (hidden > 0) {
    const more = fromTemplate("#setupChipTemplate", { name: `+${hidden}` });
    more.classList.add("plain");
    card.querySelector(".setup-chips").append(more);
  }
  return card;
};

const heading = () => {
  const { setupIds } = state.filters;
  if (!setupIds.length) return "All charts";
  if (setupIds.length > 1) return "Filtered charts";
  if (setupIds[0] === "none") return "No setup";
  return state.setups.find((setup) => setup.id === setupIds[0])?.name ?? "Charts";
};

// Everything that narrows the list, as the server reads it
const filterParams = () => {
  const params = filtersToParams(state.filters);
  if (state.query) params.q = state.query;
  if (params.from || params.to) params.tz = String(new Date().getTimezoneOffset());
  return params;
};
const hasFilters = () => Object.keys(filterParams()).length > 0;

// `appended` holds only the newly loaded charts; without it the whole grid is rebuilt
const renderGrid = (appended) => {
  $("#pageTitle").textContent = heading();
  $("#chartCount").textContent = `${state.total} chart${state.total === 1 ? "" : "s"}`;
  $("#searchTag").hidden = !state.query;
  $("#searchTag").textContent = `Search: ${state.query} ×`;
  if (appended?.length) $("#chartGrid").append(...appended.map(chartCard));
  else $("#chartGrid").replaceChildren(...state.items.map(chartCard));
  filtersUi.update();
  selection.refresh();
  $("#loadMore").hidden = state.items.length >= state.total;
  const empty = $("#emptyState");
  empty.hidden = state.items.length > 0;
  empty.textContent = hasFilters()
    ? "No charts match."
    : "No charts yet. Upload your first chart to get started.";
};

// Light refresh after createSetup or a viewer close; loadLibrary is the heavy path
const loadSetups = async () => {
  const data = await api.setups();
  state.setups = data.setups;
  state.counts = { total: data.total, unassigned: data.unassigned, trashed: data.trashed };
  renderSidebar();
};

const listParams = (append = false) => ({
  offset: append ? state.items.length : 0,
  ...filterParams(),
});

const setItems = (data, append) => {
  state.items = append ? state.items.concat(data.images) : data.images;
  state.total = data.total ?? state.total; // appended pages come without a count
  if (!append) {
    loadFailed = false;
    loadMoreButton.textContent = "Load more";
    selection.prune();
  }
  renderGrid(append ? data.images : undefined);
};

const loadItems = async (append = false) => {
  const request = ++requestCounter;
  const data = await api.images(listParams(append));
  if (request === requestCounter) setItems(data, append);
};

// The next page loads as the button below the grid nears the viewport; the button is also the retry after a failure
const loadMoreButton = $("#loadMore");
let loadingMore = false;
let loadFailed = false;

const loadNextPage = async () => {
  if (loadingMore || loadFailed || state.items.length >= state.total) return;
  loadingMore = true;
  try {
    await loadItems(true);
  } catch {
    loadFailed = true;
    loadMoreButton.textContent = "Couldn’t load more. Tap to retry";
  } finally {
    loadingMore = false;
    pageObserver.unobserve(loadMoreButton); // observing again re-checks a button that is still in range
    pageObserver.observe(loadMoreButton);
  }
};

const pageObserver = new IntersectionObserver((entries) => entries.at(-1).isIntersecting && loadNextPage(), {
  rootMargin: "800px",
});
pageObserver.observe(loadMoreButton);
loadMoreButton.onclick = () => {
  loadFailed = false;
  loadMoreButton.textContent = "Load more";
  loadNextPage();
};

const renderUsage = ({ bytes, maxBytes }) => {
  $("#usageText").textContent = `${formatBytes(bytes)} of ${formatBytes(maxBytes)} used`;
  setMeter($("#usageBar"), bytes, maxBytes);
};

// Sidebar, usage and the first page of charts in a single request.
// Sidebar and usage are applied regardless of the race; only setItems is guarded.
const loadLibrary = async () => {
  const request = ++requestCounter;
  const data = await api.library(listParams());
  filtersUi.invalidate();
  state.setups = data.setups;
  state.regimes = data.regimes;
  state.counts = data.counts;
  renderSidebar();
  renderUsage(data.usage);
  if (request === requestCounter) setItems(data, false);
};

const readUrl = () => {
  const params = new URLSearchParams(location.search);
  state.filters = filtersFromParams(params);
  state.query = (params.get("q") ?? "").trim();
  $("#searchInput").value = state.query;
  if (state.query) $(".app-bar").classList.add("searching");
};

const writeUrl = (push = false) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filtersToParams(state.filters))) params.set(key, value);
  if (state.query) params.set("q", state.query);
  const search = params.toString();
  const url = location.pathname + (search && `?${search}`);
  if (url !== location.pathname + location.search) {
    history[push ? "pushState" : "replaceState"](null, "", url);
  }
};

// Drops setups from the URL that no longer exist; true when it changed anything
const dropUnknownSetups = () => {
  const { setupIds } = state.filters;
  const known = setupIds.filter((id) => id === "none" || state.setups.some((setup) => setup.id === id));
  if (known.length === setupIds.length) return false;
  state.filters.setupIds = known;
  writeUrl();
  return true;
};

const applyFilters = (filters) => {
  state.filters = filters;
  writeUrl(true);
  renderSidebar();
  loadItems();
};

const createSetup = async (name) => {
  const setup = await api.addSetup(name);
  await loadSetups();
  return setup;
};

const upload = initUpload({
  getSetups: () => state.setups,
  getRegimes: () => state.regimes,
  createSetup,
  async onDone() {
    await syncAfterUpload();
    loadLibrary();
  },
});
const openUpload = () => (isOffline() ? flashNotice("Uploads need a connection") : upload.open());

const viewer = initViewer({
  getItems: () => state.items,
  getTotal: () => state.total,
  loadMore: loadNextPage,
  getSetups: () => state.setups,
  getRegimes: () => state.regimes,
  createSetup,
  removeItem(index) {
    state.items.splice(index, 1);
    state.total -= 1;
  },
  onClose({ setupsChanged }) {
    renderGrid();
    if (setupsChanged) loadSetups();
  },
});

const filtersUi = initFilters({
  getFilters: () => state.filters,
  getSetups: () => state.setups,
  getRegimes: () => state.regimes,
  onApply: applyFilters,
});

const selection = initSelection({
  getItems: () => state.items,
  getTotal: () => state.total,
  getSetups: () => state.setups,
  getRegimes: () => state.regimes,
  getFilterParams: filterParams,
  createSetup,
  onChanged: loadLibrary,
});

initShell();

for (const button of document.querySelectorAll("[data-upload]")) button.onclick = openUpload;

$("#chartGrid").onclick = (event) => {
  const chip = event.target.closest(".setup-chip[data-setup], .setup-chip[data-regime]");
  if (chip) {
    const { setup, regime } = chip.dataset;
    applyFilters({ ...state.filters, ...(setup ? { setupIds: [setup] } : { regimeIds: [regime] }) });
    scrollTo({ top: 0 });
    return;
  }
  const card = event.target.closest(".chart-card");
  if (card) viewer.open(card.dataset.id);
};
$("#searchTag").onclick = () => $("#searchClose").click();
$("#setupList").onclick = (event) => {
  const item = event.target.closest(".sidebar-item");
  if (!item) return;
  const { setup } = item.dataset;
  applyFilters({ ...state.filters, setupIds: setup === "all" ? [] : [setup] });
};
$("#emptyState").onclick = () => {
  if (!hasFilters()) openUpload();
};

let searchTimer;
$("#searchInput").oninput = (event) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.query = event.target.value.trim();
    writeUrl();
    loadItems();
  }, 250);
};

$("#addSetupButton").onclick = () => {
  $("#newSetupForm").hidden = false;
  $("#newSetupName").focus();
};
$("#newSetupForm").onsubmit = async (event) => {
  event.preventDefault();
  const input = $("#newSetupName");
  if (input.value.trim()) await createSetup(input.value.trim()).catch(() => {});
  input.value = "";
  $("#newSetupForm").hidden = true;
};

window.onpopstate = () => {
  readUrl();
  dropUnknownSetups();
  renderSidebar();
  loadItems();
};

addEventListener("dd:reconnected", loadLibrary);
addEventListener("dd:library-updated", loadLibrary);

readUrl();
loadLibrary().then(() => {
  if (dropUnknownSetups()) {
    renderSidebar();
    loadItems();
  }
});

if (location.hash === "#upload") {
  history.replaceState(null, "", location.pathname + location.search);
  openUpload();
}
