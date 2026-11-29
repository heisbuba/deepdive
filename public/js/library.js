import { api, thumbUrl } from "./api.js";
import { $, esc, fmtBytes, tagChip } from "./ui.js";
import { initUpload } from "./upload.js";
import { initViewer } from "./viewer.js";

const PAGE = 48;
const state = { tag: "all", q: "", sort: "newest", items: [], total: 0, tags: [], counts: { total: 0, untagged: 0 } };
let loadId = 0;

const renderSide = () => {
  const row = (key, name, count, color) =>
    `<button class="row${state.tag === key ? " on" : ""}" data-tag="${esc(key)}" aria-pressed="${state.tag === key}">${color ? `<i style="background:${esc(color)}"></i>` : ""}<span>${esc(name)}</span><em>${count}</em></button>`;
  $("#tags").innerHTML =
    row("all", "All charts", state.counts.total) +
    state.tags.map((t) => row(t.id, t.name, t.count, t.color)).join("") +
    row("untagged", "Untagged", state.counts.untagged);
};

const card = (i) => {
  const right = (i.title ? [i.symbol, i.timeframe] : [i.timeframe]).filter(Boolean).join(" ");
  const shown = i.tags.slice(0, 2).map(tagChip).join("");
  const more = i.tags.length > 2 ? `<span class="tag plain">+${i.tags.length - 2}</span>` : "";
  return `<button class="card" data-id="${esc(i.id)}"><img loading="lazy" src="${thumbUrl(i.id)}" alt="">
<span class="info"><span class="meta"><span>${esc(i.title || i.symbol || i.filename)}</span><span class="dim">${esc(right)}</span></span>
<span class="tagrow">${shown}${more}</span></span></button>`;
};

const heading = () => {
  if (state.tag === "all") return "All charts";
  if (state.tag === "untagged") return "Untagged";
  return state.tags.find((t) => t.id === state.tag)?.name ?? "Charts";
};

const renderGrid = () => {
  $("#title").textContent = heading();
  $("#count").textContent = `${state.total} chart${state.total === 1 ? "" : "s"}`;
  $("#grid").innerHTML = state.items.map(card).join("");
  $("#more").hidden = state.items.length >= state.total;
  const empty = $("#empty");
  empty.hidden = state.items.length > 0;
  empty.textContent =
    state.q || state.tag !== "all"
      ? "No charts match."
      : "No charts yet. Upload your first chart to get started.";
};

const loadTags = async () => {
  const d = await api.tags();
  state.tags = d.tags;
  state.counts = { total: d.total, untagged: d.untagged };
  renderSide();
};

const loadItems = async (append = false) => {
  const id = ++loadId;
  const params = { limit: PAGE, offset: append ? state.items.length : 0, sort: state.sort };
  if (state.tag !== "all") params.tag = state.tag;
  if (state.q) params.q = state.q;
  const d = await api.images(params);
  if (id !== loadId) return;
  state.items = append ? state.items.concat(d.images) : d.images;
  state.total = d.total;
  renderGrid();
};

const loadUsage = async () => {
  const u = await api.usage();
  $("#usageText").textContent = `${fmtBytes(u.bytes)} of ${fmtBytes(u.maxBytes)} used`;
  $("#usageBar").style.width = `${Math.min(100, (u.bytes / u.maxBytes) * 100)}%`;
};

const refresh = () => Promise.all([loadTags(), loadItems(), loadUsage()]);

const createTag = async (name) => {
  const tag = await api.addTag(name);
  await loadTags();
  return tag;
};

const upload = initUpload({ getTags: () => state.tags, createTag, onDone: refresh });

const viewer = initViewer({
  getItems: () => state.items,
  getTags: () => state.tags,
  createTag,
  removeItem(i) {
    state.items.splice(i, 1);
    state.total -= 1;
  },
  onClose() {
    renderGrid();
    loadTags();
    loadUsage();
  },
});

$("#grid").onclick = (e) => {
  const c = e.target.closest(".card");
  if (c) viewer.open(c.dataset.id);
};
$("#tags").onclick = (e) => {
  const r = e.target.closest(".row");
  if (!r) return;
  state.tag = r.dataset.tag;
  renderSide();
  loadItems();
};
$("#more").onclick = () => loadItems(true);
$("#upload").onclick = () => upload.open();
$("#empty").onclick = () => !state.q && state.tag === "all" && upload.open();

let searchTimer;
$("#q").oninput = (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.q = e.target.value.trim();
    loadItems();
  }, 250);
};
$("#sort").onchange = (e) => {
  state.sort = e.target.value;
  loadItems();
};

$("#addTag").onclick = () => {
  $("#newTag").hidden = false;
  $("#newTagInput").focus();
};
$("#newTag").onsubmit = async (e) => {
  e.preventDefault();
  const input = $("#newTagInput");
  if (input.value.trim()) await createTag(input.value.trim()).catch(() => {});
  input.value = "";
  $("#newTag").hidden = true;
};

$("#theme").onclick = () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("tdd-theme", next); } catch {}
  $("#theme").setAttribute("aria-label", `Switch to ${next === "dark" ? "light" : "dark"} theme`);
};

const menu = $("#userMenu");
$("#avatar").onclick = (e) => {
  e.stopPropagation();
  menu.hidden = !menu.hidden;
};
document.addEventListener("click", () => (menu.hidden = true));
menu.onclick = (e) => e.stopPropagation();
$("#signout").onclick = async () => {
  await api.signOut().catch(() => {});
  location.href = "/login";
};

api.me().then((u) => {
  $("#avatar").textContent = (u.name || u.email || "?").trim()[0].toUpperCase();
  $("#who").textContent = u.name || u.email;
});

refresh();
