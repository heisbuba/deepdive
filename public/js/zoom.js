const MAX_SCALE = 5;
const TAP_SCALE = 2.5;
const SWIPE_MIN_PX = 60;
const DOUBLE_TAP_MS = 320;

export function initZoom({ stage, img, label, onSwipe, onChange }) {
  const pointers = new Map();
  let scale = 1;
  let panX = 0;
  let panY = 0;
  let ready = false;
  let drag = null;
  let pinch = null;
  let lastTap = { time: 0, x: 0, y: 0 };

  const clampPan = () => {
    const maxX = Math.max(0, (img.clientWidth * scale - stage.clientWidth) / 2);
    const maxY = Math.max(0, (img.clientHeight * scale - stage.clientHeight) / 2);
    panX = Math.min(Math.max(panX, -maxX), maxX);
    panY = Math.min(Math.max(panY, -maxY), maxY);
  };

  const apply = () => {
    if (scale === 1) {
      panX = panY = 0;
      img.style.transform = "";
    } else {
      clampPan();
      img.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
    }
    stage.classList.toggle("zoomed", scale > 1);
    label.textContent = `${Math.round(scale * 100)}%`;
    onChange?.(scale);
  };

  const stageCenter = () => {
    const rect = stage.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };

  // Zoom so the point (x, y) stays under the cursor or fingers
  const zoomAt = (requestedScale, x, y) => {
    const nextScale = Math.min(Math.max(requestedScale, 1), MAX_SCALE);
    const center = stageCenter();
    const offsetX = x - center.x;
    const offsetY = y - center.y;
    const ratio = nextScale / scale;
    panX = offsetX - (offsetX - panX) * ratio;
    panY = offsetY - (offsetY - panY) * ratio;
    scale = nextScale;
    apply();
  };

  const zoomBy = (factor) => {
    if (!ready) return;
    const center = stageCenter();
    zoomAt(scale * factor, center.x, center.y);
  };

  const toggle = (x, y) => {
    if (!ready) return;
    if (scale > 1) {
      scale = 1;
      apply();
    } else {
      const center = stageCenter();
      zoomAt(TAP_SCALE, x ?? center.x, y ?? center.y);
    }
  };

  const pinchDistance = () => {
    const [first, second] = [...pointers.values()];
    return Math.hypot(first.x - second.x, first.y - second.y);
  };

  const pinchMidpoint = () => {
    const [first, second] = [...pointers.values()];
    return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
  };

  const snapBack = () => {
    img.style.transition = "translate .2s";
    img.style.translate = "";
    setTimeout(() => (img.style.transition = ""), 200);
  };

  stage.addEventListener("pointerdown", (event) => {
    if (event.target.closest("button")) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    stage.setPointerCapture?.(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
      drag = {
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        mode: null,
        time: Date.now(),
      };
    } else if (pointers.size === 2) {
      drag = null;
      pinch = { distance: pinchDistance(), startScale: scale };
    }
  });

  stage.addEventListener("pointermove", (event) => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch && pointers.size >= 2) {
      const midpoint = pinchMidpoint();
      zoomAt(pinch.startScale * (pinchDistance() / pinch.distance), midpoint.x, midpoint.y);
      return;
    }
    if (!drag) return;
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (scale > 1) {
      panX += event.clientX - drag.lastX;
      panY += event.clientY - drag.lastY;
      drag.lastX = event.clientX;
      drag.lastY = event.clientY;
      drag.mode = "pan";
      stage.classList.add("dragging");
      apply();
      return;
    }
    if (drag.mode === null && Math.abs(deltaX) > 8 && Math.abs(deltaX) > Math.abs(deltaY)) {
      drag.mode = "swipe";
    }
    if (drag.mode === "swipe") img.style.translate = `${deltaX}px 0`;
  });

  const endPointer = (event) => {
    if (!pointers.has(event.pointerId)) return;
    pointers.delete(event.pointerId);
    stage.classList.remove("dragging");
    if (pinch) {
      if (pointers.size < 2) pinch = null;
      if (!pointers.size) drag = null;
      return;
    }
    if (!drag) return;
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    const finished = drag;
    drag = null;

    if (finished.mode === "swipe") {
      if (event.type === "pointerup" && Math.abs(deltaX) >= SWIPE_MIN_PX) {
        img.style.translate = "";
        onSwipe(deltaX < 0 ? 1 : -1);
      } else snapBack();
      return;
    }

    if (
      event.type === "pointerup" &&
      Math.hypot(deltaX, deltaY) < 10 &&
      Date.now() - finished.time < 300
    ) {
      const now = Date.now();
      if (
        now - lastTap.time < DOUBLE_TAP_MS &&
        Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 30
      ) {
        toggle(event.clientX, event.clientY);
        lastTap = { time: 0, x: 0, y: 0 };
      } else lastTap = { time: now, x: event.clientX, y: event.clientY };
    }
  };
  stage.addEventListener("pointerup", endPointer);
  stage.addEventListener("pointercancel", endPointer);

  stage.addEventListener(
    "wheel",
    (event) => {
      if (!ready) return;
      event.preventDefault();
      zoomAt(scale * (event.deltaY < 0 ? 1.15 : 1 / 1.15), event.clientX, event.clientY);
    },
    { passive: false },
  );

  return {
    zoomBy,
    toggle: () => toggle(),
    reset() {
      scale = 1;
      img.style.translate = "";
      apply();
    },
    setReady(value) {
      ready = value;
    },
    get scale() {
      return scale;
    },
  };
}
