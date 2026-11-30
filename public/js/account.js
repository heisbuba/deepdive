import { api } from "./api.js";
import { $, fmtBytes } from "./ui.js";
import { initShell } from "./shell.js";

initShell();

const [me, usage] = await Promise.all([api.me(), api.usage()]);

const initial = (name) => (name || me.email || "?").trim()[0].toUpperCase();
$("#name").value = me.name || "";
$("#email").textContent = me.email;
$("#verified").hidden = !me.emailVerified;
$("#bigAvatar").textContent = initial(me.name);

$("#chartsText").textContent = `${usage.count} of ${usage.maxImages}`;
$("#chartsBar").style.width = `${Math.min(100, (usage.count / usage.maxImages) * 100)}%`;
$("#spaceText").textContent = `${fmtBytes(usage.bytes)} of ${fmtBytes(usage.maxBytes)}`;
$("#spaceBar").style.width = `${Math.min(100, (usage.bytes / usage.maxBytes) * 100)}%`;

$("#saveName").onclick = async () => {
  const status = $("#nameStatus");
  const name = $("#name").value.trim();
  if (!name) return (status.textContent = "Enter a name.");
  status.textContent = "Saving...";
  try {
    await api.updateProfile(name);
    status.textContent = "Saved";
    $("#bigAvatar").textContent = initial(name);
    $("#avatar").textContent = initial(name);
    $("#who").textContent = name;
  } catch (e) {
    status.textContent = e.message;
  }
};

$("#signOutAll").onclick = async () => {
  await api.signOutAll();
  location.href = "/login";
};

const dlg = $("#delDlg");
const confirmInput = $("#confirm");
$("#delBtn").onclick = () => {
  confirmInput.value = "";
  $("#delGo").disabled = true;
  $("#delErr").textContent = "";
  dlg.showModal();
};
$("#delCancel").onclick = () => dlg.close();
confirmInput.oninput = () => ($("#delGo").disabled = confirmInput.value !== "DELETE");
$("#delGo").onclick = async () => {
  $("#delGo").disabled = true;
  try {
    await api.deleteAccount();
    location.href = "/";
  } catch (e) {
    $("#delErr").textContent = e.message;
    $("#delGo").disabled = false;
  }
};

for (const a of document.querySelectorAll("aside a.row")) {
  a.onclick = () => {
    document.querySelectorAll("aside a.row").forEach((x) => x.classList.toggle("on", x === a));
  };
}
