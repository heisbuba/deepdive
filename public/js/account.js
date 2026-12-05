import { api } from "./api.js";
import { $, formatBytes, setMeter } from "./ui.js";
import { initShell, showUser } from "./shell.js";

initShell();

const [me, usage] = await Promise.all([api.me(), api.usage()]);

$("#displayName").value = me.name || "";
$("#email").textContent = me.email;
$("#verified").hidden = !me.emailVerified;

$("#chartsText").textContent = `${usage.count} of ${usage.maxImages}`;
setMeter($("#chartsBar"), usage.count, usage.maxImages);
$("#spaceText").textContent = `${formatBytes(usage.bytes)} of ${formatBytes(usage.maxBytes)}`;
setMeter($("#spaceBar"), usage.bytes, usage.maxBytes);

$("#saveNameButton").onclick = async () => {
  const status = $("#nameStatus");
  const name = $("#displayName").value.trim();
  if (!name) return (status.textContent = "Enter a name.");
  status.textContent = "Saving...";
  try {
    await api.updateProfile(name);
    status.textContent = "Saved";
    showUser({ ...me, name });
  } catch (error) {
    status.textContent = error.message;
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
