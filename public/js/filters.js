import { api } from "./api.js";
import { $, fromTemplate, initDismiss } from "./ui.js";

export const NO_FILTERS = { setupIds: [], regimeIds: [], match: "any", symbols: [], timeframes: [], from: "", to: "" };

const list = (value) => value?.split(",").filter(Boolean) ?? [];
const day = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value ?? "") ? value : "");

export const filtersFromParams = (params) => ({
  setupIds: list(params.get("setup")),
  regimeIds: list(params.get("regime")),
  match: params.get("match") === "all" ? "all" : "any",
  symbols: list(params.get("symbol")),
  timeframes: list(params.get("timeframe")),
  from: day(params.get("from")),
  to: day(params.get("to")),
});

// Same names in the address bar and in the API, empty values left out
export const filtersToParams = ({ setupIds, regimeIds, match, symbols, timeframes, from, to }) =>
  Object.fromEntries(
    Object.entries({
      setup: setupIds.join(","),
      match: setupIds.length > 1 && match === "all" ? "all" : "",
      regime: regimeIds.join(","),
      symbol: symbols.join(","),
      timeframe: timeframes.join(","),
      from,
      to,
    }).filter(([, value]) => value),
  );

// Dates are plain YYYY-MM-DD in the viewer's timezone ("sv-SE" formats that way)
const isoDay = (date) => date.toLocaleDateString("sv-SE");
const daysBack = (count) => {
  const date = new Date();
  date.setDate(date.getDate() - count);
  return isoDay(date);
};
const monthRange = (month) => {
  const [year, number] = month.split("-").map(Number);
  return [`${month}-01`, isoDay(new Date(year, number, 0))];
};
const format = (value, options) => new Date(`${value}T00:00`).toLocaleDateString(undefined, options);
const dateLabel = ({ from, to }) => {
  if (from && to && monthRange(from.slice(0, 7)).join() === [from, to].join()) {
    return format(from, { month: "long", year: "numeric" });
  }
  const short = { month: "short", day: "numeric", year: "numeric" };
  if (from && to) return `${format(from, short)} – ${format(to, short)}`;
  return from ? `From ${format(from, short)}` : `Until ${format(to, short)}`;
};

const CLEARED = {
  setupIds: { setupIds: [] },
  regimeIds: { regimeIds: [] },
  symbols: { symbols: [] },
  timeframes: { timeframes: [] },
  date: { from: "", to: "" },
};

// One chip per active group. A single setup is already the page heading, so it gets none
const chipsOf = (filters, setups, regimes) => {
  const names = filters.setupIds.map((id) => setups.find((setup) => setup.id === id)?.name).filter(Boolean);
  const regimeNames = filters.regimeIds.map((id) => regimes.find((regime) => regime.id === id)?.name ?? (id === "none" && "No regime")).filter(Boolean);
  return [
    names.length > 1 && ["setupIds", `Setups: ${names.join(", ")}${filters.match === "all" ? " (all)" : ""}`],
    regimeNames.length && ["regimeIds", `Regime: ${regimeNames.join(", ")}`],
    filters.symbols.length && ["symbols", `Ticker: ${filters.symbols.join(", ")}`],
    filters.timeframes.length && ["timeframes", `Timeframe: ${filters.timeframes.join(", ")}`],
    (filters.from || filters.to) && ["date", dateLabel(filters)],
  ].filter(Boolean);
};

const activeGroups = (filters) =>
  [filters.setupIds.some((id) => id !== "none"), filters.regimeIds.length, filters.symbols.length, filters.timeframes.length, filters.from || filters.to].filter(Boolean).length;

const SYMBOLS_SHOWN = 10; // the rest wait behind "Show all"

export function initFilters({ getFilters, getSetups, getRegimes, onApply }) {
  const dialog = $("#filtersDialog");
  const form = $("#filtersForm");
  let facets;
  let symbolEntries = [];
  let showAllSymbols = false;

  const renderPills = (container, name, entries, isChecked) =>
    container.replaceChildren(
      ...entries.map(({ value, label, count }) => {
        const pill = fromTemplate("#filterPillTemplate", { label, count });
        Object.assign(pill.querySelector("input"), { name, value, checked: isChecked(value) });
        return pill;
      }),
    );

  // The most used tickers first; ticked ones stay visible when the list is short
  const renderSymbols = (selected) => {
    const isChecked = (value) => selected.some((symbol) => symbol.toLowerCase() === value.toLowerCase());
    const shown = symbolEntries.filter(({ value }, position) => showAllSymbols || position < SYMBOLS_SHOWN || isChecked(value));
    renderPills($("#filterSymbols"), "symbol", shown, isChecked);
    $("#toggleSymbols").hidden = symbolEntries.length <= SYMBOLS_SHOWN;
    $("#toggleSymbols").textContent = showAllSymbols ? "Show fewer" : `Show all ${symbolEntries.length} tickers`;
  };

  const setRange = (from, to) => {
    form.elements.from.value = from;
    form.elements.to.value = to;
    form.elements.to.min = from;
  };

  const open = async () => {
    facets ??= api.facets().catch(() => {
      facets = undefined;
      return { symbols: [], timeframes: [] };
    });
    const { symbols, timeframes } = await facets;
    const filters = getFilters();
    const setupEntries = getSetups().map(({ id, name, count }) => ({ value: id, label: name, count }));
    const entries = (rows) => rows.map(({ value, count }) => ({ value, label: value, count }));
    renderPills($("#filterSetups"), "setup", setupEntries, (id) => filters.setupIds.includes(id));
    const regimeEntries = [...getRegimes(), { id: "none", name: "No regime" }].map(({ id, name }) => ({ value: id, label: name, count: "" }));
    renderPills($("#filterRegimes"), "regime", regimeEntries, (id) => filters.regimeIds.includes(id));
    symbolEntries = entries(symbols);
    showAllSymbols = false;
    renderSymbols(filters.symbols);
    renderPills($("#filterTimeframes"), "timeframe", entries(timeframes), (value) =>
      filters.timeframes.includes(value),
    );
    form.elements.match.value = filters.match;
    form.elements.month.value = "";
    setRange(filters.from, filters.to);
    dialog.returnValue = "";
    dialog.showModal();
  };

  dialog.onclose = () => {
    if (dialog.returnValue !== "apply") return;
    const data = new FormData(form);
    onApply({
      setupIds: data.getAll("setup"),
      regimeIds: data.getAll("regime"),
      match: data.get("match"),
      symbols: data.getAll("symbol"),
      timeframes: data.getAll("timeframe"),
      from: data.get("from"),
      to: data.get("to"),
    });
  };
  // Ticks made in this dialog survive the toggle
  $("#toggleSymbols").onclick = () => {
    showAllSymbols = !showAllSymbols;
    renderSymbols(new FormData(form).getAll("symbol"));
  };
  $("#datePresets").onclick = (event) => {
    const back = event.target.closest("[data-days-back]")?.dataset.daysBack;
    if (back !== undefined) setRange(daysBack(Number(back)), daysBack(0));
  };
  form.elements.month.onchange = (event) => event.target.value && setRange(...monthRange(event.target.value));
  form.elements.from.oninput = (event) => (form.elements.to.min = event.target.value);
  initDismiss(dialog);
  $("#filtersButton").onclick = open;

  $("#activeFilters").onclick = (event) => {
    const key = event.target.closest("[data-clear]")?.dataset.clear;
    if (!key) return;
    const filters = getFilters();
    const keepSidebarSetup = filters.setupIds.length > 1 ? [] : filters.setupIds;
    onApply(key === "all" ? { ...NO_FILTERS, setupIds: keepSidebarSetup } : { ...filters, ...CLEARED[key] });
  };

  return {
    invalidate: () => (facets = undefined),
    update() {
      const filters = getFilters();
      const chips = chipsOf(filters, getSetups(), getRegimes()).map(([key, label]) => {
        const chip = fromTemplate("#filterChipTemplate", { label: `${label} ×` });
        chip.dataset.clear = key;
        return chip;
      });
      if (chips.length > 1) {
        const clearAll = fromTemplate("#filterChipTemplate", { label: "Clear all" });
        clearAll.dataset.clear = "all";
        clearAll.classList.add("clear-all");
        chips.push(clearAll);
      }
      $("#activeFilters").replaceChildren(...chips);
      $("#activeFilters").hidden = !chips.length;
      const groups = activeGroups(filters);
      $("#filterCount").textContent = groups;
      $("#filterCount").hidden = !groups;
      $("#filtersButton").classList.toggle("active", groups > 0);
    },
  };
}
