import { api } from "./api.js";
import { $, formatBytes } from "./ui.js";
import { setupPicker } from "./setup-picker.js";
import { confirmDialog } from "./confirm-dialog.js";
import { normalizeTimeframe } from "./timeframe.js";

export function initViewerDetails({ getItem, getSetups, createSetup, onSetupsSaved }) {
  const status = $("#saveStatus");
  const fields = {
    title: $("#chartTitle"),
    symbol: $("#chartSymbol"),
    timeframe: $("#chartTimeframe"),
    notes: $("#chartNotes"),
  };
  const setupsGroup = $("#viewerSetups").closest("fieldset");
  const editButton = $("#editDetailsButton");
  const cancelButton = $("#cancelEditButton");
  const saveButton = $("#saveEditButton");
  const editFooter = $("#editFooter");
  const trashButton = $("#moveToTrashButton");
  let saved = null;
  let editing = false;
  let loadCounter = 0;

  const tickerSuggestions = $("#tickerSuggestions");
  let knownTickers = null;

  const renderTickerSuggestions = () =>
    tickerSuggestions.replaceChildren(
      ...knownTickers.map((ticker) => Object.assign(document.createElement("option"), { value: ticker })),
    );

  // Offers the tickers already used in the library; fetched once, then kept in memory
  const loadTickerSuggestions = async () => {
    if (knownTickers) return;
    try {
      const { symbols } = await api.facets();
      knownTickers = [...new Set(symbols.map(({ value }) => value.toUpperCase()))];
    } catch {
      return;
    }
    renderTickerSuggestions();
  };

  const picker = setupPicker($("#viewerSetups"), {
    getSetups,
    onChange: () => {},
    onCreate: createSetup,
  });

  const setEditing = (value) => {
    editing = value;
    for (const field of Object.values(fields)) field.readOnly = !value;
    setupsGroup.disabled = !value;
    editButton.hidden = value;
    saveButton.hidden = !value;
    editFooter.hidden = !value;
    trashButton.hidden = value;
    saveButton.disabled = false;
    if (value) fields.title.focus();
  };

  const fill = ({ setupIds, ...values }) => {
    for (const [key, field] of Object.entries(fields)) field.value = values[key];
    picker.render(setupIds);
  };

  const isDirty = () =>
    editing &&
    (Object.entries(fields).some(([key, field]) => field.value !== saved[key]) ||
      picker.selected().toSorted().join() !== saved.setupIds.toSorted().join());

  // Resolves true when it is safe to leave this chart: nothing unsaved, or the user chose to discard
  const confirmLeave = async () =>
    !isDirty() ||
    (await confirmDialog({
      title: "Discard changes?",
      message: "You have unsaved edits to this chart.",
      confirmLabel: "Discard",
      cancelLabel: "Keep editing",
      danger: true,
    }));

  const cancel = () => {
    if (!editing) return;
    fill(saved);
    setEditing(false);
    status.textContent = "";
  };

  const save = async () => {
    const item = getItem();
    if (!item) return;
    const body = Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.value]));
    body.symbol = body.symbol.trim().toUpperCase();
    fields.symbol.value = body.symbol;
    const normalizedTimeframe = normalizeTimeframe(body.timeframe);
    if (body.timeframe.trim() && !normalizedTimeframe) {
      status.textContent = "Unrecognized timeframe (try 15m, 4h, 1D)";
      return;
    }
    body.timeframe = normalizedTimeframe;
    fields.timeframe.value = body.timeframe;
    body.setups = picker.selected();
    status.textContent = "Saving...";
    saveButton.disabled = true;
    try {
      await api.update(item.id, body);
    } catch {
      status.textContent = "Could not save";
      saveButton.disabled = false;
      return;
    }
    for (const key of ["title", "symbol", "timeframe"]) item[key] = body[key].trim() || null;
    item.setups = getSetups().filter((setup) => body.setups.includes(setup.id));
    onSetupsSaved();
    if (knownTickers && body.symbol && !knownTickers.includes(body.symbol)) {
      knownTickers.push(body.symbol);
      renderTickerSuggestions();
    }
    if (item === getItem()) {
      saved = { ...body, setupIds: body.setups };
      setEditing(false);
      status.textContent = "Saved";
    }
  };

  editButton.onclick = () => {
    status.textContent = "";
    loadTickerSuggestions();
    setEditing(true);
  };
  cancelButton.onclick = cancel;
  saveButton.onclick = save;
  for (const field of Object.values(fields)) {
    field.onkeydown = (event) => {
      if (event.key !== "Escape" || !editing) return;
      event.preventDefault();
      cancel();
    };
  }

  return {
    isDirty,
    confirmLeave,
    discard: cancel,
    setStatus: (text) => (status.textContent = text),
    async load(id) {
      const request = ++loadCounter;
      status.textContent = "";
      setEditing(false);
      for (const field of Object.values(fields)) field.value = "";
      editButton.disabled = true;
      const detail = await api.image(id);
      if (request !== loadCounter) return;
      saved = {
        title: detail.title ?? "",
        symbol: detail.symbol ?? "",
        timeframe: detail.timeframe ?? "",
        notes: detail.notes ?? "",
        setupIds: detail.setups.map((setup) => setup.id),
      };
      fill(saved);
      editButton.disabled = false;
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
