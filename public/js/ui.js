export const $ = (selector) => document.querySelector(selector);

export const formatBytes = (bytes) =>
  bytes >= 1048576
    ? `${(bytes / 1048576).toFixed(bytes >= 10485760 ? 0 : 1)} MB`
    : `${Math.max(1, Math.ceil(bytes / 1024))} KB`;

export const initialOf = (user) => (user.name || user.email || "?").trim()[0].toUpperCase();

export const setMeter = (bar, used, max) => {
  bar.style.width = `${Math.min(100, (used / max) * 100)}%`;
};

// Clone a <template> and fill its [data-field] elements (img gets src, input gets value)
const FIELD_PROPERTY = { IMG: "src", INPUT: "value" };
export function fromTemplate(selector, fields = {}) {
  const node = $(selector).content.firstElementChild.cloneNode(true);
  for (const target of [node, ...node.querySelectorAll("[data-field]")]) {
    const value = fields[target.dataset.field];
    if (value !== undefined) target[FIELD_PROPERTY[target.tagName] ?? "textContent"] = value;
  }
  return node;
}

// Backdrop clicks (the dialog itself is the target there) and [data-close] buttons close a dialog
export const initDismiss = (dialog) =>
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog || event.target.closest("[data-close]")) dialog.close();
  });

// Run a task and show its error message instead of throwing
export async function showErrors(errorElement, task) {
  errorElement.textContent = "";
  try {
    await task();
  } catch (error) {
    errorElement.textContent = error.message;
  }
}

let confirmElement;
let pendingAnswer;

const buildConfirmDialog = () => {
  const element = document.createElement("dialog");
  element.setAttribute("aria-labelledby", "confirmTitle");
  element.innerHTML = `
    <form method="dialog" class="dialog-content small">
      <h2 id="confirmTitle" class="dialog-title"></h2>
      <div class="soft-text"></div>
      <div class="actions">
        <button class="btn ghost" value="cancel"></button>
        <button class="btn" value="confirm"></button>
      </div>
    </form>`;
  document.body.append(element);
  return element;
};

// Opens the confirm dialog and resolves true only when the confirm button is used
export function confirmDialog({
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
}) {
  if (pendingAnswer) return pendingAnswer;
  confirmElement ??= buildConfirmDialog();
  const [cancelButton, confirmButton] = confirmElement.querySelectorAll("button");
  confirmElement.querySelector("h2").textContent = title;
  confirmElement.querySelector(".soft-text").textContent = message;
  cancelButton.textContent = cancelLabel;
  confirmButton.textContent = confirmLabel;
  confirmButton.classList.toggle("solid-danger", danger);
  confirmElement.returnValue = "";
  pendingAnswer = new Promise((resolve) => {
    confirmElement.onclose = () => {
      pendingAnswer = null;
      resolve(confirmElement.returnValue === "confirm");
    };
  });
  confirmElement.showModal();
  return pendingAnswer;
}

// Opens the confirm dialog with a danger-styled button
export const confirmDanger = (options) => confirmDialog({ ...options, danger: true });

// Redirects to the app when a signed-in user revisit
export function redirectIfSignedIn() {
  addEventListener("pageshow", async (event) => {
    if (!event.persisted) return;
    const response = await fetch("/api/me", { cache: "no-store" }).catch(() => null);
    if (response?.ok) location.replace("/app");
  });
}
