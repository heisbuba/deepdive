import "./validation.js";
import "./password-toggle.js";
import { api } from "./api.js";
import { confirmDialog } from "./confirm-dialog.js";
import { $, formatBytes, initDismiss, setMeter, showErrors } from "./ui.js";
import { initShell, showUser } from "./shell.js";

initShell();

const [me, usage, accounts] = await Promise.all([api.me(), api.usage(), api.accounts()]);
const providers = new Set(accounts.map((account) => account.providerId));

$("#nameValue").textContent = me.name || "—";
$("#email").textContent = me.email;
$("#verified").hidden = !me.emailVerified;
$("#googleMethod").hidden = !providers.has("google");
$("#passwordMethod").hidden = $("#passwordRow").hidden = !providers.has("credential");

$("#chartsText").textContent = `${usage.count} of ${usage.maxImages}`;
setMeter($("#chartsBar"), usage.count, usage.maxImages);
$("#spaceText").textContent = `${formatBytes(usage.bytes)} of ${formatBytes(usage.maxBytes)}`;
setMeter($("#spaceBar"), usage.bytes, usage.maxBytes);

const nameRow = $("#nameRow");
const nameForm = $("#nameForm");
const nameInput = $("#displayName");
const nameStatus = $("#nameStatus");
const saveButton = $("#saveNameButton");

// Switch between the name row and the edit form
const editName = (editing) => {
  nameRow.hidden = editing;
  nameForm.hidden = !editing;
  nameStatus.textContent = "";
  if (editing) {
    nameInput.value = me.name || "";
    nameInput.focus();
    nameInput.select();
  } else {
    $("#editNameButton").focus();
  }
};
$("#editNameButton").onclick = () => editName(true);
$("#cancelNameButton").onclick = () => editName(false);
nameForm.onkeydown = (event) => {
  if (event.key === "Escape") editName(false);
};
nameForm.onsubmit = async (event) => {
  event.preventDefault();
  const name = nameInput.value.trim();
  if (!name) return (nameStatus.textContent = "Enter a name.");
  nameStatus.textContent = "Saving...";
  saveButton.disabled = true;
  try {
    await api.updateProfile(name);
    me.name = name;
    $("#nameValue").textContent = name;
    showUser(me);
    editName(false);
  } catch (error) {
    nameStatus.textContent = error.message;
  } finally {
    saveButton.disabled = false;
  }
};

// Dialog form: closes on success, shows the error otherwise, and resets when closed
function bindDialogForm(dialog, task) {
  const form = dialog.querySelector("form");
  const errorMessage = form.querySelector(".error-message");
  const submitButton = form.querySelector("[type=submit]");
  initDismiss(dialog);
  dialog.onclose = () => {
    form.reset();
    errorMessage.textContent = "";
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    submitButton.disabled = true;
    await showErrors(errorMessage, async () => {
      await task();
      dialog.close();
    });
    submitButton.disabled = false;
  };
}

const emailDialog = $("#emailDialog");
$("#editEmailButton").onclick = () => emailDialog.showModal();
bindDialogForm(emailDialog, async () => {
  const newEmail = $("#newEmail").value.trim();
  await api.changeEmail(newEmail);
  $("#emailNotice").textContent =
    `Verification link sent to ${newEmail}. Your email changes after you confirm it.`;
  $("#emailNotice").hidden = false;
});

const passwordDialog = $("#passwordDialog");
const newPassword = $("#newPassword");
const repeatPassword = $("#repeatPassword");
// Native checks cover required and length; the match needs a custom validity message
newPassword.oninput = repeatPassword.oninput = () =>
  repeatPassword.setCustomValidity(
    repeatPassword.value === newPassword.value ? "" : "Passwords must match",
  );
$("#editPasswordButton").onclick = () => passwordDialog.showModal();
bindDialogForm(passwordDialog, () =>
  api.changePassword($("#currentPassword").value, newPassword.value, $("#signOutOthers").checked),
);

$("#signOutAllButton").onclick = async () => {
  await api.signOutAll();
  location.href = "/login";
};

// Libraries over one part's size download as several ZIP files, one request each
const exportDialog = $("#exportDialog");
initDismiss(exportDialog);

const exportData = async () => {
  const confirmed = await confirmDialog({
    title: "Export your data?",
    message:
      "We’ll build ZIP files of your charts, setups and notes. Larger libraries are split into several files.",
    confirmLabel: "Export data",
  });
  if (!confirmed) return;
  const { charts, partSize, parts } = await api.exportInfo();
  if (parts === 1) {
    location.href = "/api/account/export";
    return;
  }
  $("#exportParts").replaceChildren(
    ...Array.from({ length: parts }, (_, index) => {
      const part = index + 1;
      const row = document.createElement("li");
      row.className = "detail-row";
      row.innerHTML = `<a href="/api/account/export?part=${part}" download>Part ${part} of ${parts}</a>
        <span class="dim">Charts ${index * partSize + 1}–${Math.min(part * partSize, charts)}</span>`;
      return row;
    }),
  );
  exportDialog.showModal();
};
$("#exportButton").onclick = exportData;
$("#exportFirstButton").onclick = exportData;

// Delete dialog: the Delete button unlocks once the input matches its `pattern`
const dialog = $("#deleteDialog");
const form = $("#deleteForm");
const confirmButton = $("#confirmDeleteButton");
$("#deleteButton").onclick = () => dialog.showModal();
$("#cancelDeleteButton").onclick = () => dialog.close();
dialog.onclose = () => {
  form.reset();
  confirmButton.disabled = true;
  $("#deleteError").textContent = "";
};
form.oninput = () => {
  confirmButton.disabled = !form.checkValidity();
};
form.onsubmit = async (event) => {
  event.preventDefault();
  confirmButton.disabled = true;
  try {
    await api.deleteAccount();
    location.href = "/";
  } catch (error) {
    $("#deleteError").textContent = error.message;
    confirmButton.disabled = false;
  }
};
