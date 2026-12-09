let dialog;
let pending;

const build = () => {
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

// Resolves true only when the confirm button is used; Esc and cancel resolve false.
// One dialog at a time: a call made while it is open shares its answer.
export function confirmDialog({
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
}) {
  if (pending) return pending;
  dialog ??= build();
  const [cancelButton, confirmButton] = dialog.querySelectorAll("button");
  dialog.querySelector("h2").textContent = title;
  dialog.querySelector(".soft-text").textContent = message;
  cancelButton.textContent = cancelLabel;
  confirmButton.textContent = confirmLabel;
  confirmButton.classList.toggle("solid-danger", danger);
  dialog.returnValue = "";
  pending = new Promise((resolve) => {
    dialog.onclose = () => {
      pending = null;
      resolve(dialog.returnValue === "confirm");
    };
  });
  dialog.showModal();
  return pending;
}

// The same dialog for destructive actions: the confirm button is styled as dangerous
export const confirmDanger = (options) => confirmDialog({ ...options, danger: true });
