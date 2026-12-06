// Runs on every page: registers the service worker and keeps the browser's install prompt for the menu button.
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
