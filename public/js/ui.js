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
