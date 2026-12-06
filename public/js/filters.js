import { api } from "./api.js";
import { $, fromTemplate, initDismiss } from "./ui.js";

export const NO_FILTERS = { setupIds: [], match: "any", symbols: [], timeframes: [], from: "", to: "" };

const list = (value) => value?.split(",").filter(Boolean) ?? [];
const day = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value ?? "") ? value : "");

export const filtersFromParams = (params) => ({
  setupIds: list(params.get("setup")),
  match: params.get("match") === "all" ? "all" : "any",
  symbols: list(params.get("symbol")),
  timeframes: list(params.get("timeframe")),
  from: day(params.get("from")),
  to: day(params.get("to")),
});

// Same names in the address bar and in the API, empty values left out
export const filtersToParams = ({ setupIds, match, symbols, timeframes, from, to }) =>
  Object.fromEntries(
    Object.entries({
      setup: setupIds.join(","),
      match: setupIds.length > 1 && match === "all" ? "all" : "",
      symbol: symbols.join(","),
      timeframe: timeframes.join(","),
      from,
      to,
    }).filter(([, value]) => value),
  );

// 15m < 1H < 1D. Lowercase m is minutes, uppercase M months; unreadable labels go last
const UNIT_MINUTES = { s: 1 / 60, m: 1, M: 43200, h: 60, d: 1440, w: 10080 };
const durationOf = (label) => {
  const [, amount, unit] = /^(\d+(?:\.\d+)?)\s*([a-z])/i.exec(label) ?? [];
  const minutes = UNIT_MINUTES[unit] ?? UNIT_MINUTES[unit?.toLowerCase()];
  return minutes ? amount * minutes : Infinity;
};
const byDuration = (a, b) => durationOf(a.value) - durationOf(b.value) || a.value.localeCompare(b.value);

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
  symbols: { symbols: [] },
  timeframes: { timeframes: [] },
  date: { from: "", to: "" },
};

// One chip per active group. A single setup is already the page heading, so it gets none
const chipsOf = (filters, setups) => {
  const names = filters.setupIds.map((id) => setups.find((setup) => setup.id === id)?.name).filter(Boolean);
  return [
    names.length > 1 && ["setupIds", `Setups: ${names.join(", ")}${filters.match === "all" ? " (all)" : ""}`],
    filters.symbols.length && ["symbols", `Ticker: ${filters.symbols.join(", ")}`],
    filters.timeframes.length && ["timeframes", `Timeframe: ${filters.timeframes.join(", ")}`],
    (filters.from || filters.to) && ["date", dateLabel(filters)],
  ].filter(Boolean);
};

const activeGroups = (filters) =>
  [filters.setupIds.some((id) => id !== "none"), filters.symbols.length, filters.timeframes.length, filters.from || filters.to].filter(Boolean).length;

export function initFilters({ getFilters, getSetups, onApply }) {
  const dialog = $("#filtersDialog");
  const form = $("#filtersForm");
  let facets;

  const renderPills = (container, name, entries, isChecked) =>
    container.replaceChildren(
      ...entries.map(({ value, label, count }) => {
        const pill = fromTemplate("#filterPillTemplate", { label, count });
        Object.assign(pill.querySelector("input"), { name, value, checked: isChecked(value) });
        return pill;
      }),
    );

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
    renderPills($("#filterSymbols"), "symbol", entries(symbols), (value) =>
      filters.symbols.some((symbol) => symbol.toLowerCase() === value.toLowerCase()),
    );
    renderPills($("#filterTimeframes"), "timeframe", entries([...timeframes].sort(byDuration)), (value) =>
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
      match: data.get("match"),
      symbols: data.getAll("symbol"),
      timeframes: data.getAll("timeframe"),
      from: data.get("from"),
      to: data.get("to"),
    });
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
      const chips = chipsOf(filters, getSetups()).map(([key, label]) => {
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
