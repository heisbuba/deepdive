import { api, fileUrl } from "./api.js";
import { $, fmtBytes, tagPicker } from "./ui.js";
import { initZoom } from "./zoom.js";

const SLIDESHOW_MS = 4000;
const IDLE_MS = 2800;
const PLAY = '<path d="M7 5v14l11-7z"/>';
const PAUSE = '<path d="M8 5v14M16 5v14"/>';

export function initViewer({ getItems, getTags, createTag, removeItem, onClose }) {
  const dlg = $("#viewDlg");
  const img = $("#vImg");
  const frame = $("#vFrame");
  const stage = $("#vStage");
  const status = $("#vStatus");
  const prev = $("#vPrev");
  const next = $("#vNext");
  const play = $("#vPlay");
  const fs = $("#vFs");
  const fields = {
    title: $("#vTitle"),
    symbol: $("#vSymbol"),
    timeframe: $("#vTf"),
    notes: $("#vNotes"),
  };
  const selected = new Set();
  let index = -1;
  let token = 0;
  let saveTimer = null;
  let playTimer = null;
  let idleTimer = null;
  let playing = false;

  const current = () => getItems()[index];

  const zoom = initZoom({
    stage,
    img,
    label: $("#vZoomLabel"),
    onSwipe: (dir) => show(index + dir),
  });

  const save = async (body) => {
    const item = current();
    if (!item) return;
    status.textContent = "Saving...";
    try {
      await api.update(item.id, body);
      for (const k of ["title", "symbol", "timeframe"])
        if (k in body) item[k] = body[k].trim() || null;
      if (body.tags) item.tags = getTags().filter((t) => selected.has(t.id));
      status.textContent = "Saved";
    } catch {
      status.textContent = "Could not save";
    }
  };

  const values = () => Object.fromEntries(Object.entries(fields).map(([k, el]) => [k, el.value]));

  const flush = async () => {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    await save(values());
  };

  const picker = tagPicker($("#vTags"), {
    getTags,
    selected,
    onChange: () => save({ tags: [...selected] }),
    onCreate: createTag,
  });

  const stopPlay = () => {
    playing = false;
    clearTimeout(playTimer);
    play.setAttribute("aria-pressed", "false");
    play.setAttribute("aria-label", "Start slideshow");
    play.firstElementChild.innerHTML = PLAY;
  };

  const schedule = () => {
    clearTimeout(playTimer);
    if (!playing) return;
    const tick = () => {
      if (!playing) return;
      if (document.hidden || zoom.scale > 1) playTimer = setTimeout(tick, 400);
      else show((index + 1) % getItems().length);
    };
    playTimer = setTimeout(tick, SLIDESHOW_MS);
  };

  const togglePlay = () => {
    if (playing) return stopPlay();
    if (getItems().length < 2) return;
    playing = true;
    play.setAttribute("aria-pressed", "true");
    play.setAttribute("aria-label", "Pause slideshow");
    play.firstElementChild.innerHTML = PAUSE;
    schedule();
  };

  const toggleFs = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else
      frame.requestFullscreen?.().catch(() => {
        status.textContent = "Fullscreen is not available here.";
      });
  };

  const wake = () => {
    dlg.classList.remove("idle");
    clearTimeout(idleTimer);
    if (document.fullscreenElement)
      idleTimer = setTimeout(() => dlg.classList.add("idle"), IDLE_MS);
  };

  const show = async (i) => {
    await flush();
    const items = getItems();
    if (i < 0 || i >= items.length) return;
    index = i;
    const item = items[i];
    const mine = ++token;
    zoom.reset();
    zoom.setReady(false);
    $("#vErr").hidden = true;
    img.onload = () => {
      zoom.setReady(true);
      for (const n of [items[i - 1], items[i + 1]]) if (n) new Image().src = fileUrl(n.id);
      schedule();
    };
    img.onerror = () => {
      $("#vErr").hidden = false;
      schedule();
    };
    img.src = fileUrl(item.id);
    img.alt = item.title || item.filename;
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
      clearTimeout(saveTimer);
      status.textContent = "";
      saveTimer = setTimeout(() => {
        saveTimer = null;
        save(values());
      }, 600);
    };
  }

  prev.onclick = () => show(index - 1);
  next.onclick = () => show(index + 1);
  play.onclick = togglePlay;
  fs.onclick = toggleFs;
  fs.hidden = !frame.requestFullscreen;
  $("#vZoomIn").onclick = () => zoom.zoomBy(1.4);
  $("#vZoomOut").onclick = () => zoom.zoomBy(1 / 1.4);
  $("#vZoomLabel").onclick = () => zoom.reset();
  $("#vClose").onclick = () => dlg.close();

  dlg.onkeydown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target.tagName;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;
    const items = getItems();
    switch (e.key) {
      case "ArrowLeft":
        show(index - 1);
        break;
      case "ArrowRight":
        show(index + 1);
        break;
      case "Home":
        show(0);
        break;
      case "End":
        show(items.length - 1);
        break;
      case " ":
        if (tag === "BUTTON") return;
        togglePlay();
        break;
      case "f":
      case "F":
        toggleFs();
        break;
      case "+":
      case "=":
        zoom.zoomBy(1.4);
        break;
      case "-":
        zoom.zoomBy(1 / 1.4);
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  dlg.oncancel = (e) => {
    if (zoom.scale > 1) {
      e.preventDefault();
      zoom.reset();
    } else if (playing) {
      e.preventDefault();
      stopPlay();
    }
  };

  dlg.addEventListener("pointermove", wake);
  document.addEventListener("fullscreenchange", () => {
    dlg.classList.toggle("fs", document.fullscreenElement === frame);
    wake();
  });

  dlg.onclose = async () => {
    stopPlay();
    if (document.fullscreenElement) document.exitFullscreen();
    await flush();
    index = -1;
    onClose();
  };

  $("#vTrash").onclick = async () => {
    const item = current();
    if (!item) return;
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
      stage.focus({ preventScroll: true });
      show(getItems().findIndex((i) => i.id === id));
    },
  };
}
