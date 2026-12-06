import { api } from "./api.js";
import { initInstall } from "./install.js";
import { $, initialOf } from "./ui.js";

const root = document.documentElement;
const remember = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};

// Header, menu and tab bar are plain HTML in each page; this only wires them up.
const toggleTheme = () => {
  const next = root.dataset.theme === "dark" ? "light" : "dark";
  root.dataset.theme = next;
  remember("tdd-theme", next);
};

const setSidebarCollapsed = (collapsed) => {
  root.classList.toggle("sidebar-collapsed", collapsed);
  $("#sidebarToggle").setAttribute("aria-expanded", String(!collapsed));
  remember("tdd-pane", collapsed ? "off" : "on");
};

export function showUser(user) {
  for (const element of document.querySelectorAll("[data-user-initial]")) {
    element.textContent = initialOf(user);
  }
  $("#menuName").textContent = user.name || user.email;
  $("#menuEmail").textContent = user.name ? user.email : "";
}

export function initShell() {
  setSidebarCollapsed(root.classList.contains("sidebar-collapsed"));

  document.addEventListener("click", (event) => {
    if (event.target.closest("[data-theme-toggle]")) toggleTheme();
    if (event.target.closest("[data-sidebar-toggle]")) {
      setSidebarCollapsed(!root.classList.contains("sidebar-collapsed"));
    }
  });

  $("#signOutButton").onclick = async () => {
    await api.signOut().catch(() => {});
    location.href = "/login";
  };

  // Search exists on the library page only
  const searchInput = $("#searchInput");
  if (searchInput) {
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
  }

  initInstall();
  api.me().then(showUser);
}
