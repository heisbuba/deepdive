import "./form-fields.js";
import { api } from "./api.js";
import { $, confirmDanger, fromTemplate, showErrors } from "./ui.js";
import { initShell } from "./shell.js";

// The Setups and Regimes pages
const PAGES = {
  setups: {
    noun: "setup",
    load: async () => (await api.setups()).setups,
    add: ({ name }) => api.addSetup(name),
    save: (id, { name }) => api.renameSetup(id, name),
    remove: (id) => api.deleteSetup(id),
    keepNote: "Its charts stay in your library.",
  },
  regimes: {
    noun: "regime",
    load: async () => (await api.regimes()).regimes,
    add: ({ name, color }) => api.addRegime(name, color),
    save: (id, { name, color }) => api.editRegime(id, { name, color }),
    remove: (id) => api.deleteRegime(id),
    keepNote: "Its charts stay in your library, without a regime.",
  },
};

initShell();

const page = PAGES[document.body.dataset.manage];
const rows = $("#rows");
const errorMessage = $("#errorMessage");
let items = [];
let editingId = null;

const itemRow = (item) => {
  const editing = item.id === editingId;
  const row = fromTemplate(editing ? "#editTemplate" : "#rowTemplate", {
    name: item.name,
    count: `${item.count} chart${item.count === 1 ? "" : "s"}`,
  });
  row.dataset.id = item.id;
  const dot = row.querySelector("i");
  if (dot) dot.style.background = item.color || "var(--dim)";
  else row.elements.color.value = item.color;
  return row;
};

const render = () => {
  rows.replaceChildren(...items.map(itemRow));
  rows.hidden = !items.length;
  $("#emptyState").hidden = items.length > 0;
  const input = rows.querySelector("input[name=name]");
  input?.focus();
  input?.select();
};

const load = async () => {
  items = await page.load();
  render();
};

const run = (task) =>
  showErrors(errorMessage, async () => {
    await task();
    editingId = null;
    await load();
  });

const stopEditing = () => {
  editingId = null;
  render();
};

rows.onclick = async (event) => {
  const button = event.target.closest("button[data-action]");
  const id = button?.closest(".setup-row").dataset.id;
  if (!id) return;
  const { action } = button.dataset;
  if (action === "edit") {
    editingId = id;
    render();
  } else if (action === "cancel") stopEditing();
  else if (action === "delete") {
    const { name } = items.find((item) => item.id === id);
    const confirmed = await confirmDanger({
      title: `Delete "${name}"?`,
      message: page.keepNote,
      confirmLabel: `Delete ${page.noun}`,
    });
    if (confirmed) run(() => page.remove(id));
  }
};

const formValues = (form) => {
  const { name, color } = Object.fromEntries(new FormData(form));
  return { name: name.trim(), color };
};

rows.onsubmit = (event) => {
  event.preventDefault();
  const values = formValues(event.target);
  if (values.name) run(() => page.save(editingId, values));
};

rows.onkeydown = (event) => {
  if (event.key === "Escape" && editingId) stopEditing();
};

$("#addForm").onsubmit = (event) => {
  event.preventDefault();
  const values = formValues(event.target);
  if (!values.name) return;
  run(async () => {
    await page.add(values);
    event.target.elements.name.value = "";
  });
};

addEventListener("dd:reconnected", load);
addEventListener("dd:library-updated", load);
load();
