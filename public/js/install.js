import { $ } from "./ui.js";
import { confirmDialog } from "./confirm-dialog.js";

const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

const isInstalled = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

// "Install app" in the account menu. Chrome and Edge give us a prompt; iOS Safari has none, so we explain the steps.
export function initInstall() {
  const button = $("#installButton");
  if (!button || isInstalled()) return;

  const update = () => (button.hidden = !(window.__ddInstall || isIos()));
  update();
  addEventListener("dd:installable", update);
  addEventListener("dd:installed", update);

  button.onclick = async () => {
    $("#accountMenu").hidePopover?.();
    const prompt = window.__ddInstall;
    if (prompt) {
      prompt.prompt();
      await prompt.userChoice;
      window.__ddInstall = null;
      update();
    } else {
      await confirmDialog({
        title: "Install Deepdive",
        message: "Tap the Share button in Safari, then choose “Add to Home Screen”.",
        confirmLabel: "Got it",
        cancelLabel: "Close",
      });
    }
  };
}
