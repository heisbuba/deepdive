import { api } from "./api.js";
import { $, confirmDialog, initialOf } from "./ui.js";
import { WaitingChangesError, flashNotice, isOffline } from "./offline.js";

const root = document.documentElement;

// Save to localStorage
const remember = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};

// Detect iOS devices
const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

// Detect installed app
const isInstalled = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

// Switch theme
const toggleTheme = () => {
  const next = root.dataset.theme === "dark" ? "light" : "dark";
  root.dataset.theme = next;
  remember("tdd-theme", next);
};

// Collapse or expand sidebar
const setSidebarCollapsed = (collapsed) => {
  root.classList.toggle("sidebar-collapsed", collapsed);
  $("#sidebarToggle").setAttribute("aria-expanded", String(!collapsed));
  remember("tdd-pane", collapsed ? "off" : "on");
};

// Wire the Install app button
const initInstall = () => {
  const button = $("#installButton");
  if (!button || isInstalled()) return;

  // Show button when installable
  const updateButtonVisibility = () => (button.hidden = !(window.__ddInstall || isIos()));
  updateButtonVisibility();
  addEventListener("dd:installable", updateButtonVisibility);
  addEventListener("dd:installed", updateButtonVisibility);

  // Install, or explain on iOS
  button.onclick = async () => {
    $("#accountMenu").hidePopover?.();
    const installPrompt = window.__ddInstall;
    if (installPrompt) {
      installPrompt.prompt();
      await installPrompt.userChoice;
      window.__ddInstall = null;
      updateButtonVisibility();
    } else {
      await confirmDialog({
        title: "Install Deepdive",
        message: "Tap the Share button in Safari, then choose “Add to Home Screen”.",
        confirmLabel: "Got it",
        cancelLabel: "Close",
      });
    }
  };
};

// Wire library search
const initSearch = () => {
  const searchInput = $("#searchInput");
  if (!searchInput) return;

  const bar = $(".app-bar");
  const openSearch = () => {
    bar.classList.add("searching");
    searchInput.focus();
  };
  $("#searchOpen").onclick = openSearch;
  $("#searchClose").onclick = () => {
    bar.classList.remove("searching");
    if (searchInput.value) {
      searchInput.value = "";
      searchInput.dispatchEvent(new Event("input"));
    }
  };
  document.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
    event.preventDefault();
    openSearch();
  });
};

// Show user in header and menu
export function showUser(user) {
  for (const element of document.querySelectorAll("[data-user-initial]")) {
    element.textContent = initialOf(user);
  }
  $("#menuName").textContent = user.name || user.email;
  $("#menuEmail").textContent = user.name ? user.email : "";
}

// Wire header, menu and tab bar
export function initShell() {
  setSidebarCollapsed(root.classList.contains("sidebar-collapsed"));

  document.addEventListener("click", (event) => {
    if (event.target.closest("[data-theme-toggle]")) toggleTheme();
    if (event.target.closest("[data-sidebar-toggle]")) {
      setSidebarCollapsed(!root.classList.contains("sidebar-collapsed"));
    }
  });

  $("#signOutButton").onclick = async () => {
    if (isOffline()) return flashNotice("Sign out needs a connection");
    try {
      await api.signOut();
    } catch (error) {
      if (error instanceof WaitingChangesError) return flashNotice(error.message);
    }
    location.href = "/login";
  };

  initSearch();
  initInstall();
  api.me().then(showUser);
}
