import "./form-fields.js";
import { api } from "./api.js";
import { $, confirmDanger, fromTemplate, showErrors } from "./ui.js";
import { initShell } from "./shell.js";

initShell();

const rows = $("#regimeRows");
const errorMessage = $("#errorMessage");
let regimes = [];
let editingId = null;

const regimeRow = (regime) => {
  const editing = regime.id === editingId;
  const row = fromTemplate(editing ? "#regimeEditTemplate" : "#regimeRowTemplate", {
    name: regime.name,
    count: `${regime.count} chart${regime.count === 1 ? "" : "s"}`,
  });
  row.dataset.id = regime.id;
  if (editing) row.elements.color.value = regime.color;
  else row.querySelector("i").style.background = regime.color;
  return row;
};

const render = () => {
  rows.replaceChildren(...regimes.map(regimeRow));
  rows.hidden = !regimes.length;
  $("#emptyState").hidden = regimes.length > 0;
  const input = rows.querySelector("input[name=name]");
  input?.focus();
  input?.select();
};

const load = async () => {
  regimes = (await api.regimes()).regimes;
  render();
};

const run = (task) =>
  showErrors(errorMessage, async () => {
    await task();
    editingId = null;
    await load();
  });

rows.onclick = async (event) => {
  const button = event.target.closest("button[data-action]");
  const id = button?.closest(".setup-row").dataset.id;
  if (!id) return;
  const { action } = button.dataset;
  if (action === "edit" || action === "cancel") {
    editingId = action === "edit" ? id : null;
    render();
  } else if (action === "delete") {
    const { name } = regimes.find((regime) => regime.id === id);
    const confirmed = await confirmDanger({
      title: `Delete "${name}"?`,
      message: "Its charts stay in your library, without a regime.",
      confirmLabel: "Delete regime",
    });
    if (confirmed) run(() => api.deleteRegime(id));
  }
};

rows.onsubmit = (event) => {
  event.preventDefault();
  const data = new FormData(event.target);
  run(() => api.editRegime(editingId, { name: data.get("name").trim(), color: data.get("color") }));
};

rows.onkeydown = (event) => {
  if (event.key === "Escape" && editingId) {
    editingId = null;
    render();
  }
};

$("#addForm").onsubmit = (event) => {
  event.preventDefault();
  const data = new FormData(event.target);
  run(async () => {
    await api.addRegime(data.get("name").trim(), data.get("color"));
    event.target.querySelector("input[name=name]").value = "";
  });
};

addEventListener("dd:reconnected", load);
addEventListener("dd:library-updated", load);
load();
