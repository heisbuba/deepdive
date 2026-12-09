import { fromTemplate } from "./ui.js";

// Setup chooser: a checkbox pill per setup plus an inline "Add" field. The checkboxes hold the selection.
export function setupPicker(container, { getSetups, onChange = () => {}, onCreate }) {
  const addButton = container.querySelector(".pill.add");
  const nameInput = container.querySelector(".pill-input");

  const selected = () => [...container.querySelectorAll("input:checked")].map((box) => box.value);

  // Swap between the "Add" pill and its name field
  const setAdding = (adding) => {
    addButton.hidden = adding;
    nameInput.hidden = !adding;
    nameInput.value = "";
    if (adding) nameInput.focus();
  };

  const render = (checkedIds = []) => {
    for (const pill of container.querySelectorAll("label.pill")) pill.remove();
    addButton.before(
      ...getSetups().map((setup) => {
        const pill = fromTemplate("#setupPillTemplate", { name: setup.name });
        const checkbox = pill.querySelector("input");
        checkbox.value = setup.id;
        checkbox.checked = checkedIds.includes(setup.id);
        return pill;
      }),
    );
    setAdding(false);
  };

  const create = async () => {
    const name = nameInput.value.trim();
    setAdding(false);
    if (!name) return;
    try {
      const setup = await onCreate(name);
      render([...selected(), setup.id]);
      onChange();
    } catch {
      render(selected());
    }
  };

  container.addEventListener("change", (event) => event.target.type === "checkbox" && onChange());
  addButton.onclick = () => setAdding(true);
  nameInput.onkeydown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      create();
    } else if (event.key === "Escape") setAdding(false);
  };
  nameInput.onblur = () => setAdding(false);

  return { render, selected };
}
