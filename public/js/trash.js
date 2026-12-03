import { api, thumbUrl } from "./api.js";
import { $, esc } from "./ui.js";
import { initShell } from "./shell.js";

initShell();

let retention = 30;
let items = [];

const daysLeft = (deletedAt) =>
  Math.max(0, retention - Math.floor((Date.now() / 1000 - deletedAt) / 86400));

const card = (i) => {
  const n = daysLeft(i.deleted_at);
  return `<div class="card trashed" data-id="${esc(i.id)}"><img loading="lazy" src="${thumbUrl(i.id)}" alt="">
<div class="info"><div class="meta"><span>${esc(i.title || i.symbol || i.filename)}</span></div>
<div class="dim small-text">Deletes in ${n} day${n === 1 ? "" : "s"}</div>
<div class="acts"><button class="btn ghost small" data-act="restore">Restore</button><button class="btn danger small" data-act="purge">Delete now</button></div></div></div>`;
};

const render = () => {
  $("#grid").innerHTML = items.map(card).join("");
  $("#empty").hidden = items.length > 0;
  $("#emptyBtn").hidden = !items.length;
  $("#note").textContent = `Charts are deleted for good after ${retention} days.`;
};

const load = async () => {
  const d = await api.trashList();
  items = d.images;
  retention = d.retentionDays;
  render();
};

const run = async (fn) => {
  $("#err").textContent = "";
  try {
    await fn();
    await load();
  } catch (e) {
    $("#err").textContent = e.message;
  }
};

$("#grid").onclick = (e) => {
  const b = e.target.closest("button");
  const id = b?.closest(".card")?.dataset.id;
  if (!id) return;
  if (b.dataset.act === "restore") run(() => api.restore(id));
  if (
    b.dataset.act === "purge" &&
    confirm("Delete this chart permanently? This cannot be undone.")
  ) {
    run(() => api.purge(id));
  }
};

$("#emptyBtn").onclick = () => {
  if (confirm("Delete everything in the trash permanently? This cannot be undone.")) {
    run(() => api.emptyTrash());
  }
};

load();
