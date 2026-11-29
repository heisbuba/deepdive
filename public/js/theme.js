try {
  document.documentElement.dataset.theme = localStorage.getItem("tdd-theme") || "dark";
} catch {
  document.documentElement.dataset.theme = "dark";
}
