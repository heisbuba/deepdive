import { api, fileUrl } from "./api.js";
import { $ } from "./ui.js";
import { initViewerDetails } from "./viewer-details.js";
import { initZoom } from "./zoom.js";

const SLIDESHOW_MS = 4000;
const IDLE_MS = 2800;
const LOAD_MORE_AHEAD = 3; // charts left before the grid is asked for its next page
const ZOOM_STEP = 1.4;

export function initViewer({ getItems, getTotal, loadMore, getSetups, createSetup, removeItem, onClose }) {
  const dialog = $("#viewerDialog");
  const image = $("#viewerImage");
  const frame = $("#viewerFrame");
  const stage = $("#viewerStage");
  const previousButton = $("#previousButton");
  const nextButton = $("#nextButton");
  const slideshowButton = $("#slideshowButton");
  const fullscreenButton = $("#fullscreenButton");
  let index = -1;
  let setupsChanged = false;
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

  const details = initViewerDetails({
    getItem: current,
    getSetups,
    createSetup,
    onSetupsSaved: () => (setupsChanged = true),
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
      const loaded = getItems().length;
      const waiting = index + 1 >= loaded && loaded < getTotal(); // next page still on its way
      if (document.hidden || zoom.scale > 1 || details.isDirty() || waiting) playTimer = setTimeout(tick, 400);
      else show((index + 1) % loaded);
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
        details.setStatus("Fullscreen is not available here.");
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
    const items = getItems();
    if (position < 0 || position >= items.length) return;
    if (!(await details.confirmLeave())) return;
    details.discard();
    const direction = position < index ? -1 : 1;
    index = position;
    if (position >= items.length - LOAD_MORE_AHEAD) loadMore();
    const item = items[position];
    zoom.reset();
    zoom.setReady(false);
    $("#viewerError").hidden = true;
    image.onload = () => {
      zoom.setReady(true);
      const upcoming = items[position + direction];
      if (upcoming) new Image().src = fileUrl(upcoming.id);
      schedule();
    };
    image.onerror = () => {
      $("#viewerError").hidden = false;
      schedule();
    };
    image.src = fileUrl(item.id);
    image.alt = item.title || item.filename;
    $("#viewerCount").textContent = `${position + 1} / ${getTotal()}`;
    previousButton.disabled = position === 0;
    nextButton.disabled = position >= getTotal() - 1;
    await details.load(item.id);
  };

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

  const requestClose = async () => {
    if (await details.confirmLeave()) dialog.close();
  };

  // Escape first leaves zoom, then stops the slideshow, then asks before dropping unsaved edits, then closes
  dialog.oncancel = (event) => {
    if (zoom.scale > 1) {
      event.preventDefault();
      zoom.reset();
    } else if (playing) {
      event.preventDefault();
      stopPlay();
    } else if (details.isDirty()) {
      event.preventDefault();
      requestClose();
    }
  };

  $(".viewer-topbar form").onsubmit = (event) => {
    event.preventDefault();
    requestClose();
  };

  dialog.addEventListener("pointermove", wake);
  document.addEventListener("fullscreenchange", wake);

  dialog.onclose = async () => {
    stopPlay();
    if (document.fullscreenElement) document.exitFullscreen();
    details.discard();
    index = -1;
    onClose({ setupsChanged });
    setupsChanged = false;
  };

  $("#moveToTrashButton").onclick = async () => {
    const item = current();
    if (!item) return;
    try {
      await api.trash(item.id);
    } catch {
      details.setStatus("Could not delete");
      return;
    }
    setupsChanged = true;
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
