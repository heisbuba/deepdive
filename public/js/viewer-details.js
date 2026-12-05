import { api } from "./api.js";
import { $, formatBytes } from "./ui.js";
import { setupPicker } from "./setup-picker.js";

const AUTOSAVE_MS = 600;

export function initViewerDetails({ getItem, getSetups, createSetup, onSetupsSaved }) {
  const status = $("#saveStatus");
  const fields = {
    title: $("#chartTitle"),
    symbol: $("#chartSymbol"),
    timeframe: $("#chartTimeframe"),
    notes: $("#chartNotes"),
  };
  let saveTimer = null;
  let loadCounter = 0;

  const save = async (body) => {
    const item = getItem();
    if (!item) return;
    status.textContent = "Saving...";
    try {
      await api.update(item.id, body);
      for (const key of ["title", "symbol", "timeframe"]) {
        if (key in body) item[key] = body[key].trim() || null;
      }
      if (body.setups) {
        item.setups = getSetups().filter((setup) => body.setups.includes(setup.id));
        onSetupsSaved();
      }
      status.textContent = "Saved";
    } catch {
      status.textContent = "Could not save";
    }
  };

  const values = () =>
    Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.value]));

  const flush = async () => {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    await save(values());
  };

  const picker = setupPicker($("#viewerSetups"), {
    getSetups,
    onChange: () => save({ setups: picker.selected() }),
    onCreate: createSetup,
  });

  for (const field of Object.values(fields)) {
    field.oninput = () => {
      clearTimeout(saveTimer);
      status.textContent = "";
      saveTimer = setTimeout(() => {
        saveTimer = null;
        save(values());
      }, AUTOSAVE_MS);
    };
  }

  return {
    flush,
    setStatus: (text) => (status.textContent = text),
    async load(id) {
      const request = ++loadCounter;
      status.textContent = "";
      for (const field of Object.values(fields)) field.value = "";
      const detail = await api.image(id);
      if (request !== loadCounter) return;
      fields.title.value = detail.title ?? "";
      fields.symbol.value = detail.symbol ?? "";
      fields.timeframe.value = detail.timeframe ?? "";
      fields.notes.value = detail.notes ?? "";
      picker.render(detail.setups.map((setup) => setup.id));
      $("#chartMeta").textContent = [
        new Date(detail.created_at * 1000).toLocaleDateString(),
        formatBytes(detail.size_bytes),
        detail.width && `${detail.width} x ${detail.height}`,
      ]
        .filter(Boolean)
        .join(" · ");
    },
  };
}
