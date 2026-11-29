import { api, fileUrl } from "./api.js";
import { $, fmtBytes, tagPicker } from "./ui.js";

export function initViewer({ getItems, getTags, createTag, removeItem, onClose }) {
  const dlg = $("#viewDlg");
  const status = $("#vStatus");
  const prev = $("#vPrev");
  const next = $("#vNext");
  const fields = { title: $("#vTitle"), symbol: $("#vSymbol"), timeframe: $("#vTf"), notes: $("#vNotes") };
  const selected = new Set();
  let index = -1;
  let token = 0;
  let timer = null;

  const current = () => getItems()[index];

  const save = async (body) => {
    const item = current();
    if (!item) return;
    status.textContent = "Saving...";
    try {
      await api.update(item.id, body);
      for (const k of ["title", "symbol", "timeframe"]) if (k in body) item[k] = body[k].trim() || null;
      if (body.tags) item.tags = getTags().filter((t) => selected.has(t.id));
      status.textContent = "Saved";
    } catch {
      status.textContent = "Could not save";
    }
  };

  const values = () => Object.fromEntries(Object.entries(fields).map(([k, el]) => [k, el.value]));

  const flush = async () => {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    await save(values());
  };

  const picker = tagPicker($("#vTags"), {
    getTags,
    selected,
    onChange: () => save({ tags: [...selected] }),
    onCreate: createTag,
  });

  const show = async (i) => {
    await flush();
    const items = getItems();
    if (i < 0 || i >= items.length) return;
    index = i;
    const item = items[i];
    const mine = ++token;
    $("#vImg").src = fileUrl(item.id);
    $("#vImg").alt = item.title || item.filename;
    $("#vCount").textContent = `${i + 1} / ${items.length}`;
    prev.disabled = i === 0;
    next.disabled = i === items.length - 1;
    status.textContent = "";
    for (const el of Object.values(fields)) el.value = "";
    const d = await api.image(item.id);
    if (mine !== token) return;
    fields.title.value = d.title ?? "";
    fields.symbol.value = d.symbol ?? "";
    fields.timeframe.value = d.timeframe ?? "";
    fields.notes.value = d.notes ?? "";
    selected.clear();
    d.tags.forEach((t) => selected.add(t.id));
    picker.render();
    $("#vMeta").textContent = [
      new Date(d.created_at * 1000).toLocaleDateString(),
      fmtBytes(d.size_bytes),
      d.width && `${d.width} x ${d.height}`,
    ]
      .filter(Boolean)
      .join(" · ");
  };

  for (const el of Object.values(fields)) {
    el.oninput = () => {
      clearTimeout(timer);
      status.textContent = "";
      timer = setTimeout(() => {
        timer = null;
        save(values());
      }, 600);
    };
  }

  prev.onclick = () => show(index - 1);
  next.onclick = () => show(index + 1);
  $("#vClose").onclick = () => dlg.close();
  dlg.onkeydown = (e) => {
    if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (e.key === "ArrowLeft") show(index - 1);
    if (e.key === "ArrowRight") show(index + 1);
  };
  dlg.onclose = async () => {
    await flush();
    index = -1;
    onClose();
  };

  $("#vTrash").onclick = async () => {
    const item = current();
    if (!item || !confirm("Move this chart to the trash?")) return;
    try {
      await api.trash(item.id);
    } catch {
      status.textContent = "Could not delete";
      return;
    }
    removeItem(index);
    const items = getItems();
    if (!items.length) return dlg.close();
    show(Math.min(index, items.length - 1));
  };

  return {
    open(id) {
      dlg.showModal();
      show(getItems().findIndex((i) => i.id === id));
    },
  };
}
