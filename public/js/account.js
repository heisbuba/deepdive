import { api } from "./api.js";
import { $, formatBytes, setMeter } from "./ui.js";
import { initShell, showUser } from "./shell.js";

initShell();

const [me, usage] = await Promise.all([api.me(), api.usage()]);

$("#nameValue").textContent = me.name || "—";
$("#email").textContent = me.email;
$("#verified").hidden = !me.emailVerified;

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

$("#signOutAllButton").onclick = async () => {
  await api.signOutAll();
  location.href = "/login";
};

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
