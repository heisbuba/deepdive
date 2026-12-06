import { api, thumbUrl } from "./api.js";
import { $, formatBytes, fromTemplate, setMeter } from "./ui.js";
import { initShell } from "./shell.js";
import { NO_FILTERS, filtersFromParams, filtersToParams, initFilters } from "./filters.js";
import { initSelection } from "./selection.js";
import { initUpload } from "./upload.js";
import { initViewer } from "./viewer.js";

const PAGE_SIZE = 48;
const MAX_VISIBLE_CHIPS = 2;

const state = {
  filters: structuredClone(NO_FILTERS), // setupIds may also be ["none"] for charts without a setup
  query: "",
  sort: "newest",
  items: [],
  total: 0,
  setups: [],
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

const renderGrid = () => {
  $("#pageTitle").textContent = heading();
  $("#chartCount").textContent = `${state.total} chart${state.total === 1 ? "" : "s"}`;
  $("#searchTag").hidden = !state.query;
  $("#searchTag").textContent = `Search: ${state.query} ×`;
  $("#chartGrid").replaceChildren(...state.items.map(chartCard));
  filtersUi.update();
  selection.refresh();
  $("#loadMore").hidden = state.items.length >= state.total;
  const empty = $("#emptyState");
  empty.hidden = state.items.length > 0;
  empty.textContent =
    hasFilters()
      ? "No charts match."
      : "No charts yet. Upload your first chart to get started.";
};

const loadSetups = async () => {
  const data = await api.setups();
  state.setups = data.setups;
  state.counts = { total: data.total, unassigned: data.unassigned, trashed: data.trashed };
  renderSidebar();
};

const listParams = (append = false) => ({
  limit: PAGE_SIZE,
  offset: append ? state.items.length : 0,
  sort: state.sort,
  ...filterParams(),
});

const setItems = (data, append) => {
  state.items = append ? state.items.concat(data.images) : data.images;
  state.total = data.total;
  if (!append) selection.prune();
  renderGrid();
};

const loadItems = async (append = false) => {
  const request = ++requestCounter;
  const data = await api.images(listParams(append));
  if (request === requestCounter) setItems(data, append);
};

const renderUsage = ({ bytes, maxBytes }) => {
  $("#usageText").textContent = `${formatBytes(bytes)} of ${formatBytes(maxBytes)} used`;
  setMeter($("#usageBar"), bytes, maxBytes);
};

// Sidebar, usage and the first page of charts in a single request
const loadLibrary = async () => {
  const request = ++requestCounter;
  const data = await api.library(listParams());
  filtersUi.invalidate();
  state.setups = data.setups;
  state.counts = data.counts;
  renderSidebar();
  renderUsage(data.usage);
  if (request === requestCounter) setItems(data, false);
};

const readUrl = () => {
  const params = new URLSearchParams(location.search);
  state.filters = filtersFromParams(params);
  state.query = (params.get("q") ?? "").trim();
  state.sort = params.get("sort") === "oldest" ? "oldest" : "newest";
  $("#searchInput").value = state.query;
  $("#sortSelect").value = state.sort;
  if (state.query) $(".app-bar").classList.add("searching");
};

const writeUrl = (push = false) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filtersToParams(state.filters))) params.set(key, value);
  if (state.query) params.set("q", state.query);
  if (state.sort !== "newest") params.set("sort", state.sort);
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

const upload = initUpload({ getSetups: () => state.setups, createSetup, onDone: loadLibrary });

const viewer = initViewer({
  getItems: () => state.items,
  getSetups: () => state.setups,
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
  onApply: applyFilters,
});

const selection = initSelection({
  getItems: () => state.items,
  getTotal: () => state.total,
  getSetups: () => state.setups,
  getFilterParams: filterParams,
  createSetup,
  onChanged: loadLibrary,
});

initShell();

for (const button of document.querySelectorAll("[data-upload]")) button.onclick = upload.open;

$("#chartGrid").onclick = (event) => {
  const chip = event.target.closest(".setup-chip[data-setup]");
  if (chip) {
    applyFilters({ ...state.filters, setupIds: [chip.dataset.setup] });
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
$("#loadMore").onclick = () => loadItems(true);
$("#emptyState").onclick = () => {
  if (!hasFilters()) upload.open();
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
$("#sortSelect").onchange = (event) => {
  state.sort = event.target.value;
  writeUrl();
  loadItems();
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

readUrl();
loadLibrary().then(() => {
  if (dropUnknownSetups()) {
    renderSidebar();
    loadItems();
  }
});

if (location.hash === "#upload") {
  history.replaceState(null, "", location.pathname + location.search);
  upload.open();
}
