import { api, thumbUrl } from "./api.js";
import { $, formatBytes, fromTemplate, setMeter } from "./ui.js";
import { initShell } from "./shell.js";
import { initUpload } from "./upload.js";
import { initViewer } from "./viewer.js";
import { isOffline, syncSoon } from "./offline.js";

const PAGE_SIZE = 48;
const MAX_VISIBLE_CHIPS = 2;

const state = {
  setup: "all", // "all", "none" or a setup id
  query: "",
  sort: "newest",
  items: [],
  total: 0,
  setups: [],
  counts: { total: 0, unassigned: 0, trashed: 0 },
};
let requestCounter = 0;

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
  item.setAttribute("aria-pressed", String(state.setup === key));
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
  if (state.setup === "all") return "All charts";
  if (state.setup === "none") return "No setup";
  return state.setups.find((setup) => setup.id === state.setup)?.name ?? "Charts";
};

const renderGrid = () => {
  $("#pageTitle").textContent = heading();
  $("#chartCount").textContent = `${state.total} chart${state.total === 1 ? "" : "s"}`;
  $("#searchTag").hidden = !state.query;
  $("#searchTag").textContent = `Search: ${state.query} ×`;
  $("#chartGrid").replaceChildren(...state.items.map(chartCard));
  $("#loadMore").hidden = state.items.length >= state.total;
  const empty = $("#emptyState");
  empty.hidden = state.items.length > 0;
  empty.textContent =
    state.query || state.setup !== "all"
      ? "No charts match."
      : "No charts yet. Upload your first chart to get started.";
};

const loadSetups = async () => {
  const data = await api.setups();
  state.setups = data.setups;
  state.counts = { total: data.total, unassigned: data.unassigned, trashed: data.trashed };
  renderSidebar();
};

const listParams = (append = false) => {
  const params = { limit: PAGE_SIZE, offset: append ? state.items.length : 0, sort: state.sort };
  if (state.setup !== "all") params.setup = state.setup;
  if (state.query) params.q = state.query;
  return params;
};

const setItems = (data, append) => {
  state.items = append ? state.items.concat(data.images) : data.images;
  state.total = data.total;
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
  state.setups = data.setups;
  state.counts = data.counts;
  renderSidebar();
  renderUsage(data.usage);
  if (request === requestCounter) setItems(data, false);
};

const readUrl = () => {
  const params = new URLSearchParams(location.search);
  state.setup = params.get("setup") || "all";
  state.query = (params.get("q") ?? "").trim();
  state.sort = params.get("sort") === "oldest" ? "oldest" : "newest";
  $("#searchInput").value = state.query;
  $("#sortSelect").value = state.sort;
  if (state.query) $(".app-bar").classList.add("searching");
};

const writeUrl = (push = false) => {
  const params = new URLSearchParams();
  if (state.setup !== "all") params.set("setup", state.setup);
  if (state.query) params.set("q", state.query);
  if (state.sort !== "newest") params.set("sort", state.sort);
  const search = params.toString();
  const url = location.pathname + (search && `?${search}`);
  if (url !== location.pathname + location.search) {
    history[push ? "pushState" : "replaceState"](null, "", url);
  }
};

// Falls back to "All charts" when the URL names a setup that no longer exists
const dropUnknownSetup = () => {
  const known =
    state.setup === "all" ||
    state.setup === "none" ||
    state.setups.some((setup) => setup.id === state.setup);
  if (!known) {
    state.setup = "all";
    writeUrl();
  }
  return !known;
};

const createSetup = async (name) => {
  const setup = await api.addSetup(name);
  await loadSetups();
  return setup;
};

const upload = initUpload({
  getSetups: () => state.setups,
  createSetup,
  onDone: async () => {
    await loadLibrary();
    syncSoon();
  },
});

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

initShell();

for (const button of document.querySelectorAll("[data-upload]")) button.onclick = upload.open;

$("#chartGrid").onclick = (event) => {
  const chip = event.target.closest(".setup-chip[data-setup]");
  if (chip) {
    state.setup = chip.dataset.setup;
    writeUrl(true);
    renderSidebar();
    loadItems();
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
  state.setup = item.dataset.setup;
  writeUrl(true);
  renderSidebar();
  loadItems();
};
$("#loadMore").onclick = () => loadItems(true);
$("#emptyState").onclick = () => {
  if (!state.query && state.setup === "all" && !isOffline()) upload.open();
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
  dropUnknownSetup();
  renderSidebar();
  loadItems();
};

// Back online: show the latest, unless a chart is open (its position in the list must not move)
addEventListener("dd:reconnected", () => {
  if (!$("#viewerDialog").open) loadLibrary();
});

readUrl();
loadLibrary().then(() => {
  if (dropUnknownSetup()) {
    renderSidebar();
    loadItems();
  }
});

if (location.hash === "#upload") {
  history.replaceState(null, "", location.pathname + location.search);
  upload.open();
}
