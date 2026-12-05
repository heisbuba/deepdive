import { api, fileUrl } from "./api.js";
import { $, formatBytes } from "./ui.js";
import { setupPicker } from "./setup-picker.js";
import { initZoom } from "./zoom.js";

const SLIDESHOW_MS = 4000;
const IDLE_MS = 2800;
const ZOOM_STEP = 1.4;

export function initViewer({ getItems, getSetups, createSetup, removeItem, onClose }) {
  const dialog = $("#viewerDialog");
  const image = $("#viewerImage");
  const frame = $("#viewerFrame");
  const stage = $("#viewerStage");
  const status = $("#saveStatus");
  const previousButton = $("#previousButton");
  const nextButton = $("#nextButton");
  const slideshowButton = $("#slideshowButton");
  const fullscreenButton = $("#fullscreenButton");
  const fields = {
    title: $("#chartTitle"),
    symbol: $("#chartSymbol"),
    timeframe: $("#chartTimeframe"),
    notes: $("#chartNotes"),
  };
  let index = -1;
  let requestCounter = 0;
  let saveTimer = null;
  let playTimer = null;
  let idleTimer = null;
  let playing = false;

  const current = () => getItems()[index];

  const zoom = initZoom({
    stage,
    img: image,
    label: $("#zoomLabel"),
    onSwipe: (direction) => show(index + direction),
  });

  const save = async (body) => {
    const item = current();
    if (!item) return;
    status.textContent = "Saving...";
    try {
      await api.update(item.id, body);
      for (const key of ["title", "symbol", "timeframe"]) {
        if (key in body) item[key] = body[key].trim() || null;
      }
      if (body.setups) item.setups = getSetups().filter((setup) => body.setups.includes(setup.id));
      status.textContent = "Saved";
    } catch {
      status.textContent = "Could not save";
    }
  };

  const values = () =>
    Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.value]));

  const flush = async () => {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    await save(values());
  };

  const picker = setupPicker($("#viewerSetups"), {
    getSetups,
    onChange: () => save({ setups: picker.selected() }),
    onCreate: createSetup,
  });

  const stopPlay = () => {
    playing = false;
    clearTimeout(playTimer);
    slideshowButton.setAttribute("aria-pressed", "false");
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
    slideshowButton.setAttribute("aria-pressed", "true");
    schedule();
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else {
      frame.requestFullscreen?.().catch(() => {
        status.textContent = "Fullscreen is not available here.";
      });
    }
  };

  const wake = () => {
    dialog.classList.remove("idle");
    clearTimeout(idleTimer);
    if (document.fullscreenElement) {
      idleTimer = setTimeout(() => dialog.classList.add("idle"), IDLE_MS);
    }
  };

  const show = async (position) => {
    await flush();
    const items = getItems();
    if (position < 0 || position >= items.length) return;
    index = position;
    const item = items[position];
    const request = ++requestCounter;
    zoom.reset();
    zoom.setReady(false);
    $("#viewerError").hidden = true;
    image.onload = () => {
      zoom.setReady(true);
      for (const neighbor of [items[position - 1], items[position + 1]]) {
        if (neighbor) new Image().src = fileUrl(neighbor.id);
      }
      schedule();
    };
    image.onerror = () => {
      $("#viewerError").hidden = false;
      schedule();
    };
    image.src = fileUrl(item.id);
    image.alt = item.title || item.filename;
    $("#viewerCount").textContent = `${position + 1} / ${items.length}`;
    previousButton.disabled = position === 0;
    nextButton.disabled = position === items.length - 1;
    status.textContent = "";
    for (const field of Object.values(fields)) field.value = "";
    const detail = await api.image(item.id);
    if (request !== requestCounter) return;
    fields.title.value = detail.title ?? "";
    fields.symbol.value = detail.symbol ?? "";
    fields.timeframe.value = detail.timeframe ?? "";
    fields.notes.value = detail.notes ?? "";
    picker.render(detail.setups.map((setup) => setup.id));
    $("#chartMeta").textContent = [
      new Date(detail.created_at * 1000).toLocaleDateString(),
      formatBytes(detail.size_bytes),
      detail.width && `${detail.width} x ${detail.height}`,
    ]
      .filter(Boolean)
      .join(" · ");
  };

  for (const field of Object.values(fields)) {
    field.oninput = () => {
      clearTimeout(saveTimer);
      status.textContent = "";
      saveTimer = setTimeout(() => {
        saveTimer = null;
        save(values());
      }, 600);
    };
  }

  previousButton.onclick = () => show(index - 1);
  nextButton.onclick = () => show(index + 1);
  slideshowButton.onclick = togglePlay;
  fullscreenButton.onclick = toggleFullscreen;
  fullscreenButton.hidden = !frame.requestFullscreen;
  $("#zoomInButton").onclick = () => zoom.zoomBy(ZOOM_STEP);
  $("#zoomOutButton").onclick = () => zoom.zoomBy(1 / ZOOM_STEP);
  $("#zoomLabel").onclick = () => zoom.reset();

  dialog.onkeydown = (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const tagName = event.target.tagName;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tagName)) return;
    const items = getItems();
    switch (event.key) {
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
        if (tagName === "BUTTON") return;
        togglePlay();
        break;
      case "f":
      case "F":
        toggleFullscreen();
        break;
      case "+":
      case "=":
        zoom.zoomBy(ZOOM_STEP);
        break;
      case "-":
        zoom.zoomBy(1 / ZOOM_STEP);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  // Escape first leaves zoom, then stops the slideshow, then closes
  dialog.oncancel = (event) => {
    if (zoom.scale > 1) {
      event.preventDefault();
      zoom.reset();
    } else if (playing) {
      event.preventDefault();
      stopPlay();
    }
  };

  dialog.addEventListener("pointermove", wake);
  document.addEventListener("fullscreenchange", wake);

  dialog.onclose = async () => {
    stopPlay();
    if (document.fullscreenElement) document.exitFullscreen();
    await flush();
    index = -1;
    onClose();
  };

  $("#moveToTrashButton").onclick = async () => {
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
    if (!items.length) return dialog.close();
    show(Math.min(index, items.length - 1));
  };

  return {
    open(id) {
      dialog.showModal();
      stage.focus({ preventScroll: true });
      show(getItems().findIndex((item) => item.id === id));
    },
  };
}
