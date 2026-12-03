const MAX_SCALE = 5;
const TAP_SCALE = 2.5;
const SWIPE_MIN_PX = 60;
const DOUBLE_TAP_MS = 320;

export function initZoom({ stage, img, label, onSwipe, onChange }) {
  const pointers = new Map();
  let scale = 1;
  let tx = 0;
  let ty = 0;
  let ready = false;
  let drag = null;
  let pinch = null;
  let lastTap = { time: 0, x: 0, y: 0 };

  const clamp = () => {
    const maxX = Math.max(0, (img.clientWidth * scale - stage.clientWidth) / 2);
    const maxY = Math.max(0, (img.clientHeight * scale - stage.clientHeight) / 2);
    tx = Math.min(Math.max(tx, -maxX), maxX);
    ty = Math.min(Math.max(ty, -maxY), maxY);
  };

  const apply = () => {
    if (scale === 1) {
      tx = ty = 0;
      img.style.transform = "";
    } else {
      clamp();
      img.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    }
    stage.classList.toggle("zoomed", scale > 1);
    label.textContent = `${Math.round(scale * 100)}%`;
    onChange?.(scale);
  };

  const center = () => {
    const r = stage.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };

  const zoomAt = (next, x, y) => {
    const s = Math.min(Math.max(next, 1), MAX_SCALE);
    const c = center();
    const vx = x - c.x;
    const vy = y - c.y;
    const ratio = s / scale;
    tx = vx - (vx - tx) * ratio;
    ty = vy - (vy - ty) * ratio;
    scale = s;
    apply();
  };

  const zoomBy = (factor) => {
    if (!ready) return;
    const c = center();
    zoomAt(scale * factor, c.x, c.y);
  };

  const toggle = (x, y) => {
    if (!ready) return;
    if (scale > 1) {
      scale = 1;
      apply();
    } else {
      const c = center();
      zoomAt(TAP_SCALE, x ?? c.x, y ?? c.y);
    }
  };

  const dist = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  const mid = () => {
    const [a, b] = [...pointers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };

  const snapBack = () => {
    img.style.transition = "translate .2s";
    img.style.translate = "";
    setTimeout(() => (img.style.transition = ""), 200);
  };

  stage.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    stage.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      drag = {
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        mode: null,
        time: Date.now(),
      };
    } else if (pointers.size === 2) {
      drag = null;
      pinch = { dist: dist(), scale0: scale };
    }
  });

  stage.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size >= 2) {
      const m = mid();
      zoomAt(pinch.scale0 * (dist() / pinch.dist), m.x, m.y);
      return;
    }
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (scale > 1) {
      tx += e.clientX - drag.lastX;
      ty += e.clientY - drag.lastY;
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
      drag.mode = "pan";
      stage.classList.add("dragging");
      apply();
      return;
    }
    if (drag.mode === null && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) drag.mode = "swipe";
    if (drag.mode === "swipe") img.style.translate = `${dx}px 0`;
  });

  const end = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    stage.classList.remove("dragging");
    if (pinch) {
      if (pointers.size < 2) pinch = null;
      if (!pointers.size) drag = null;
      return;
    }
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const done = drag;
    drag = null;

    if (done.mode === "swipe") {
      if (e.type === "pointerup" && Math.abs(dx) >= SWIPE_MIN_PX) {
        img.style.translate = "";
        onSwipe(dx < 0 ? 1 : -1);
      } else snapBack();
      return;
    }

    if (e.type === "pointerup" && Math.hypot(dx, dy) < 10 && Date.now() - done.time < 300) {
      const now = Date.now();
      if (
        now - lastTap.time < DOUBLE_TAP_MS &&
        Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30
      ) {
        toggle(e.clientX, e.clientY);
        lastTap = { time: 0, x: 0, y: 0 };
      } else lastTap = { time: now, x: e.clientX, y: e.clientY };
    }
  };
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", end);

  stage.addEventListener(
    "wheel",
    (e) => {
      if (!ready) return;
      e.preventDefault();
      zoomAt(scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY);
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
