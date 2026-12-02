const root = document.documentElement;
try {
  root.dataset.theme = localStorage.getItem("tdd-theme") || "dark";
  if (localStorage.getItem("tdd-pane") === "off") root.classList.add("pane-off");
} catch {
  root.dataset.theme = "dark";
}
