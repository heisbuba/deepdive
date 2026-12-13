// Applies the saved theme and side panel state before first paint
const root = document.documentElement;
try {
  root.dataset.theme = localStorage.getItem("tdd-theme") || "dark";
  if (localStorage.getItem("tdd-pane") === "off") root.classList.add("sidebar-collapsed");
} catch {
  root.dataset.theme = "dark";
}

// Matches the browser and installed-app bars to the theme
const themeColorMeta = document.querySelector('meta[name="theme-color"]');
const paintThemeColor = () => themeColorMeta?.setAttribute("content", root.dataset.theme === "light" ? "#f5f7fa" : "#151a1e");
paintThemeColor();
new MutationObserver(paintThemeColor).observe(root, { attributes: true, attributeFilter: ["data-theme"] });

// Registers the service worker and saves the install prompt for the menu button
if ("serviceWorker" in navigator) {
  addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  window.__ddInstall = event;
  dispatchEvent(new Event("dd:installable"));
});
addEventListener("appinstalled", () => {
  window.__ddInstall = null;
  dispatchEvent(new Event("dd:installed"));
});
