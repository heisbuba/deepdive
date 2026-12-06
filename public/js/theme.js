// Runs in <head> before first paint: apply the saved theme (dark by default) and side panel state.
const root = document.documentElement;
try {
  root.dataset.theme = localStorage.getItem("tdd-theme") || "dark";
  if (localStorage.getItem("tdd-pane") === "off") root.classList.add("sidebar-collapsed");
} catch {
  root.dataset.theme = "dark";
}

// Browser and installed-app bars follow the theme
const bar = document.querySelector('meta[name="theme-color"]');
const paintBar = () => bar?.setAttribute("content", root.dataset.theme === "light" ? "#f5f7fa" : "#151a1e");
paintBar();
new MutationObserver(paintBar).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
