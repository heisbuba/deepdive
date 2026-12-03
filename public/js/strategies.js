import { api } from "./api.js";
import { $, esc } from "./ui.js";
import { initShell } from "./shell.js";

initShell();

let tags = [];
let editing = null;

const row = (t) => {
  const dot = `<i style="background:${esc(t.color || "var(--dim)")}"></i>`;
  if (editing === t.id) {
    return `<div class="srow" data-id="${esc(t.id)}">${dot}<input class="sinput" value="${esc(t.name)}" maxlength="30" aria-label="Strategy name"><span class="sacts"><button class="btn small" data-act="save">Save</button><button class="btn ghost small" data-act="cancel">Cancel</button></span></div>`;
  }
  return `<div class="srow" data-id="${esc(t.id)}">${dot}<span class="sname">${esc(t.name)}</span><span class="dim">${t.count} chart${t.count === 1 ? "" : "s"}</span><span class="sacts"><button class="btn ghost small" data-act="rename">Rename</button><button class="btn danger small" data-act="delete">Delete</button></span></div>`;
};

const render = () => {
  $("#list").innerHTML = tags.map(row).join("");
  $("#list").hidden = !tags.length;
  $("#empty").hidden = tags.length > 0;
  const input = $(".sinput");
  if (input) {
    input.focus();
    input.select();
  }
};

const load = async () => {
  tags = (await api.tags()).tags;
  render();
};

const run = async (fn) => {
  $("#err").textContent = "";
  try {
    await fn();
    editing = null;
    await load();
  } catch (e) {
    $("#err").textContent = e.message;
  }
};

const save = (id) => {
  const name = $(".sinput").value.trim();
  if (!name) return;
  run(() => api.renameTag(id, name));
};

$("#list").onclick = (e) => {
  const b = e.target.closest("button");
  const id = b?.closest(".srow")?.dataset.id;
  if (!id) return;
  const tag = tags.find((t) => t.id === id);
  if (b.dataset.act === "rename") {
    editing = id;
    render();
  } else if (b.dataset.act === "cancel") {
    editing = null;
    render();
  } else if (b.dataset.act === "save") save(id);
  else if (
    b.dataset.act === "delete" &&
    confirm(`Delete "${tag.name}"? Its charts stay in your library.`)
  ) {
    run(() => api.deleteTag(id));
  }
};

$("#list").onkeydown = (e) => {
  if (!e.target.classList.contains("sinput")) return;
  if (e.key === "Enter") save(editing);
  if (e.key === "Escape") {
    editing = null;
    render();
  }
};

$("#addForm").onsubmit = (e) => {
  e.preventDefault();
  const name = $("#newName").value.trim();
  if (!name) return;
  run(async () => {
    await api.addTag(name);
    $("#newName").value = "";
  });
};

load();
