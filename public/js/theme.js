// Runs in <head> before first paint: apply the saved theme (dark by default) and side panel state.
const root = document.documentElement;
try {
  root.dataset.theme = localStorage.getItem("tdd-theme") || "dark";
  if (localStorage.getItem("tdd-pane") === "off") root.classList.add("sidebar-collapsed");
} catch {
  root.dataset.theme = "dark";
}
