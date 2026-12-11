import "./validation.js";
import { api } from "./api.js";
import { $, fromTemplate, showErrors } from "./ui.js";
import { initShell } from "./shell.js";
import { confirmDanger } from "./confirm-dialog.js";

initShell();

const rows = $("#setupRows");
const errorMessage = $("#errorMessage");
let setups = [];
let editingId = null;
let shouldFocusEdit = false;

const setupRow = (setup) => {
  const row = fromTemplate(setup.id === editingId ? "#setupEditTemplate" : "#setupRowTemplate", {
    name: setup.name,
    count: `${setup.count} chart${setup.count === 1 ? "" : "s"}`,
  });
  row.dataset.id = setup.id;
  const color = setup.color || "var(--dim)";
  row.style.setProperty("--card-color", color);
  const swatch = row.querySelector(".setup-swatch");
  if (swatch) swatch.style.background = color;
  return row;
};

const render = () => {
  rows.replaceChildren(...setups.map(setupRow));
  rows.hidden = !setups.length;
  $("#emptyState").hidden = setups.length > 0;

  if (shouldFocusEdit) {
    const input = rows.querySelector("input");
    input?.focus();
    input?.select();
    shouldFocusEdit = false;
  }
};

const load = async () => {
  setups = (await api.setups()).setups;
  render();
};

const run = (task) =>
  showErrors(errorMessage, async () => {
    await task();
    editingId = null;
    shouldFocusEdit = false;
    await load();
  });

const stopEditing = () => {
  editingId = null;
  render();
};

rows.onclick = async (event) => {
  const button = event.target.closest("button[data-action]");
  const id = button?.closest(".setup-card")?.dataset.id;
  if (!id) return;
  const { action } = button.dataset;
  if (action === "rename") {
    editingId = id;
    shouldFocusEdit = true;
    render();
  } else if (action === "cancel") stopEditing();
  else if (action === "delete") {
    const { name } = setups.find((setup) => setup.id === id);
    const confirmed = await confirmDanger({
      title: `Delete "${name}"?`,
      message: "Its charts stay in your library.",
      confirmLabel: "Delete setup",
    });
    if (confirmed) run(() => api.deleteSetup(id));
  }
};

rows.onsubmit = (event) => {
  event.preventDefault();
  const name = new FormData(event.target).get("name").trim();
  if (name) run(() => api.renameSetup(editingId, name));
};

rows.onkeydown = (event) => {
  if (event.key === "Escape" && editingId) stopEditing();
};

$("#addForm").onsubmit = (event) => {
  event.preventDefault();
  const name = $("#newSetupName").value.trim();
  if (!name) return;
  run(async () => {
    await api.addSetup(name);
    event.target.reset();
  });
};

load();
