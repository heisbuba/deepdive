import { api } from "./api.js";
import { $, confirmDanger, formatBytes } from "./ui.js";
import { setupPicker } from "./setup-picker.js";
import { normalizeTimeframe } from "./chart-fields.js";

export function initViewerDetails({ getItem, getSetups, getRegimes, createSetup, onSetupsSaved }) {
  const status = $("#saveStatus");
  const fields = {
    title: $("#chartTitle"),
    symbol: $("#chartSymbol"),
    timeframe: $("#chartTimeframe"),
    regime_id: $("#chartRegime"),
    chart_date: $("#chartDate"),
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
      renderTickerSuggestions();
    } catch {}
  };

  const picker = setupPicker($("#viewerSetups"), { getSetups, onCreate: createSetup });

  const setEditing = (value) => {
    editing = value;
    for (const field of Object.values(fields)) field.readOnly = !value;
    fields.regime_id.disabled = !value; // a select has no read-only state
    setupsGroup.disabled = !value;
    editButton.hidden = value;
    saveButton.hidden = !value;
    editFooter.hidden = !value;
    trashButton.hidden = value;
    saveButton.disabled = false;
    if (value) fields.title.focus();
  };

  const fill = ({ setupIds, ...values }) => {
    fields.regime_id.replaceChildren(new Option("No regime", ""), ...getRegimes().map(({ id, name }) => new Option(name, id)));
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
    (await confirmDanger({
      title: "Discard changes?",
      message: "You have unsaved edits to this chart.",
      confirmLabel: "Discard",
      cancelLabel: "Keep editing",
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
    // Only the edited fields are sent
    const changes = Object.fromEntries(Object.keys(fields).filter((key) => body[key] !== saved[key]).map((key) => [key, body[key]]));
    if (body.setups.toSorted().join() !== saved.setupIds.toSorted().join()) changes.setups = body.setups;
    if (!Object.keys(changes).length) {
      setEditing(false);
      status.textContent = "";
      return;
    }
    status.textContent = "Saving...";
    saveButton.disabled = true;
    let result;
    try {
      result = await api.update(item.id, changes);
    } catch {
      status.textContent = "Could not save";
      saveButton.disabled = false;
      return;
    }
    for (const key of ["title", "symbol", "timeframe", "chart_date"]) if (key in changes) item[key] = changes[key].trim() || null;
    if ("regime_id" in changes) item.regime_id = changes.regime_id || null;
    if (changes.setups) item.setups = getSetups().filter((setup) => changes.setups.includes(setup.id));
    onSetupsSaved();
    if (knownTickers && body.symbol && !knownTickers.includes(body.symbol)) {
      knownTickers.push(body.symbol);
      renderTickerSuggestions();
    }
    if (item === getItem()) {
      saved = { ...body, setupIds: body.setups };
      setEditing(false);
      status.textContent = result?.queued ? "Saved in queue" : "Saved";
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
        chart_date: detail.chart_date ?? "",
        regime_id: detail.regime_id ?? "",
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
