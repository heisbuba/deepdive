export const $ = (selector) => document.querySelector(selector);

export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const fmtBytes = (b) =>
  b >= 1048576
    ? `${(b / 1048576).toFixed(b >= 10485760 ? 0 : 1)} MB`
    : `${Math.max(1, Math.ceil(b / 1024))} KB`;

export const tagChip = (t) =>
  `<span class="tag" style="--c:${esc(t.color || "var(--dim)")}">${esc(t.name)}</span>`;

export function tagPicker(el, { getTags, selected, onChange, onCreate }) {
  const render = () => {
    el.innerHTML =
      getTags()
        .map(
          (t) =>
            `<button type="button" class="pill${selected.has(t.id) ? " on" : ""}" data-id="${esc(t.id)}" aria-pressed="${selected.has(t.id)}">${esc(t.name)}</button>`,
        )
        .join("") + `<button type="button" class="pill add">Add</button>`;
  };

  const create = async (name) => {
    if (!name.trim()) return render();
    try {
      const tag = await onCreate(name.trim());
      selected.add(tag.id);
      render();
      onChange();
    } catch {
      render();
    }
  };

  el.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.id) {
      if (!selected.delete(b.dataset.id)) selected.add(b.dataset.id);
      render();
      onChange();
      return;
    }
    b.outerHTML = `<input class="pill-input" maxlength="30" placeholder="Name" aria-label="New strategy name">`;
    const input = el.querySelector(".pill-input");
    input.focus();
    input.onkeydown = (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        input.onblur = null;
        create(input.value);
      } else if (ev.key === "Escape") render();
    };
    input.onblur = render;
  };

  render();
  return { render };
}
