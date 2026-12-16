import { api } from "./api.js";
import { $, confirmDanger, fromTemplate, initDismiss, showErrors } from "./ui.js";

const LONG_PRESS_MS = 450;
const plural = (count) => `${count} chart${count === 1 ? "" : "s"}`;

// Select mode: pick charts on the grid, then edit (regime, setups) or trash them together
export function initSelection({ getItems, getTotal, getSetups, getRegimes, getFilterParams, createSetup, onChanged }) {
  const grid = $("#chartGrid");
  const tagDialog = $("#tagDialog");
  const tagRows = $("#tagRows");
  const selectedIds = new Set();
  let allMatching = false; // every chart the filters match, loaded or not
  let longPressTimer;
  let longPressFired = false;

  const isActive = () => document.body.classList.contains("selecting");
  const count = () => (allMatching ? getTotal() : selectedIds.size);
  const target = () => (allMatching ? { filter: getFilterParams() } : { ids: [...selectedIds] });
  const allLoadedSelected = () => getItems().length > 0 && getItems().every(({ id }) => selectedIds.has(id));

  const refresh = () => {
    const selecting = isActive();
    for (const card of grid.children) {
      const picked = selecting && (allMatching || selectedIds.has(card.dataset.id));
      const open = card.querySelector(".card-open");
      card.classList.toggle("selected", picked);
      if (selecting) open.setAttribute("aria-pressed", String(picked));
      else open.removeAttribute("aria-pressed");
    }
    $("#selectionCount").textContent = `${count()} selected`;
    $("#selectionAll").textContent = allLoadedSelected() ? "Clear" : "Select all";
    for (const button of document.querySelectorAll(".selection-actions button")) button.disabled = !count();
    const offerAll = allLoadedSelected() && getTotal() > getItems().length;
    $("#selectionBanner").hidden = !(selecting && (allMatching || offerAll));
    $("#selectionBannerText").textContent = allMatching
      ? `All ${plural(getTotal())} matching are selected.`
      : `All ${getItems().length} loaded charts are selected.`;
    $("#selectionBannerAction").textContent = allMatching ? "Clear selection" : `Select all ${getTotal()} matching`;
  };

  const setActive = (active) => {
    document.body.classList.toggle("selecting", active);
    $("#selectButton").setAttribute("aria-pressed", String(active));
    if (!active) {
      selectedIds.clear();
      allMatching = false;
      $("#selectionStatus").textContent = "";
    }
    refresh();
  };

  const toggle = (id) => {
    if (allMatching) for (const item of getItems()) selectedIds.add(item.id);
    allMatching = false;
    selectedIds.delete(id) || selectedIds.add(id);
    refresh();
  };

  const finish = () => {
    setActive(false);
    onChanged();
  };

  // Capture phase: in select mode a click picks the card instead of opening it
  grid.addEventListener(
    "click",
    (event) => {
      const card = event.target.closest(".chart-card");
      if (!card || !(isActive() || longPressFired)) return;
      event.stopPropagation();
      if (!longPressFired) toggle(card.dataset.id);
      longPressFired = false;
    },
    true,
  );
  grid.addEventListener("pointerdown", (event) => {
    const card = event.target.closest(".chart-card");
    longPressFired = false;
    if (!card || isActive() || event.pointerType !== "touch") return;
    longPressTimer = setTimeout(() => {
      longPressFired = true;
      setActive(true);
      toggle(card.dataset.id);
    }, LONG_PRESS_MS);
  });
  for (const type of ["pointerup", "pointercancel"]) {
    grid.addEventListener(type, () => clearTimeout(longPressTimer));
  }
  grid.addEventListener("contextmenu", (event) => longPressFired && event.preventDefault());
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isActive() && !document.querySelector("dialog[open]")) setActive(false);
  });

  $("#selectButton").onclick = () => setActive(!isActive());
  $("#selectionCancel").onclick = () => setActive(false);
  $("#selectionAll").onclick = () => {
    const clear = allLoadedSelected();
    allMatching = false;
    for (const { id } of getItems()) clear ? selectedIds.delete(id) : selectedIds.add(id);
    refresh();
  };
  $("#selectionBannerAction").onclick = () => {
    if (allMatching) selectedIds.clear();
    allMatching = !allMatching;
    refresh();
  };

  $("#trashSelectedButton").onclick = async () => {
    const confirmed = await confirmDanger({
      title: `Move ${plural(count())} to trash?`,
      message: "You can restore them from the trash.",
      confirmLabel: "Move to trash",
    });
    if (confirmed) await showErrors($("#selectionStatus"), async () => (await api.bulkTrash(target()), finish()));
  };

  // Tag sheet: ticked = every selected chart has the setup, dash = only some do
  const tagRow = (setup, { state, note, checked = state === "all" }) => {
    const row = fromTemplate("#tagRowTemplate", { name: setup.name, note });
    const box = row.querySelector("input");
    Object.assign(box, { value: setup.id, checked, indeterminate: state === "some" });
    box.dataset.initial = state;
    row.querySelector("i").style.background = setup.color || "var(--dim)";
    return row;
  };

  $("#tagButton").onclick = () => {
    const chosen = allMatching ? null : getItems().filter(({ id }) => selectedIds.has(id));
    $("#tagTitle").textContent = `Edit ${plural(count())}`;
    $("#tagHint").textContent = chosen
      ? "Pick a regime, and tick or untick setups. A dash means only some of the charts have that setup."
      : "Pick a regime, and tick setups to add them to every matching chart.";
    // "keep" leaves every chart's regime as it is
    $("#tagRegime").replaceChildren(
      new Option("No change", "keep"),
      new Option("No regime", ""),
      ...getRegimes().map(({ id, name }) => new Option(name, id)),
    );
    tagRows.replaceChildren(
      ...getSetups().map((setup) => {
        const have = chosen?.filter(({ setups }) => setups.some(({ id }) => id === setup.id)).length ?? 0;
        const state = chosen && have === chosen.length ? "all" : have ? "some" : "none";
        return tagRow(setup, { state, note: chosen ? `${have} of ${chosen.length}` : "" });
      }),
    );
    $("#tagError").textContent = "";
    tagDialog.showModal();
  };

  $("#tagForm").onsubmit = (event) => {
    event.preventDefault();
    const changes = { add: [], remove: [] };
    for (const box of tagRows.querySelectorAll("input")) {
      if (box.indeterminate) continue;
      if (box.checked && box.dataset.initial !== "all") changes.add.push(box.value);
      if (!box.checked && box.dataset.initial !== "none") changes.remove.push(box.value);
    }
    const regime = $("#tagRegime").value;
    if (regime !== "keep") changes.regime_id = regime;
    if (!changes.add.length && !changes.remove.length && !("regime_id" in changes)) return tagDialog.close();
    showErrors($("#tagError"), async () => {
      await api.bulkEdit(target(), changes);
      tagDialog.close();
      finish();
    });
  };
  initDismiss(tagDialog);

  const newSetupName = $("#tagNewSetupName");
  $("#tagNewSetup").onclick = () => {
    newSetupName.hidden = false;
    newSetupName.focus();
  };
  newSetupName.onkeydown = async (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const name = newSetupName.value.trim();
    newSetupName.value = "";
    newSetupName.hidden = true;
    if (!name) return;
    await showErrors($("#tagError"), async () => {
      const note = allMatching ? "" : `0 of ${count()}`;
      tagRows.append(tagRow(await createSetup(name), { state: "none", note, checked: true }));
    });
  };

  return {
    refresh,
    // The list was replaced (new filter or search): forget picks that are no longer on screen
    prune() {
      const loaded = new Set(getItems().map(({ id }) => id));
      for (const id of selectedIds) loaded.has(id) || selectedIds.delete(id);
      allMatching = false;
    },
  };
}
