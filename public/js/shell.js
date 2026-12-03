import { api } from "./api.js";
import { $ } from "./ui.js";

const svg = (d, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

const I = {
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  up: '<path d="M12 16V4m0 0-4 4m4-4 4 4M4 20h16"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  library:
    '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  tag: '<path d="M20 12 12 20 4 12V4h8z"/><circle cx="8.5" cy="8.5" r="1.2"/>',
  bin: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
};

const NAV = [
  { href: "/app/", label: "Library", icon: I.library },
  { href: "/app/strategies", label: "Strategies", icon: I.tag },
  { href: "/app/trash", label: "Trash", icon: I.bin },
  { href: "/app/account", label: "Account", icon: I.user },
];

const here = (href) => location.pathname.replace(/\/$/, "") === href.replace(/\/$/, "");

export function initShell({ search = false, onUpload } = {}) {
  const root = document.documentElement;
  const upload = onUpload ?? (() => (location.href = "/app/#upload"));

  $("#bar").innerHTML = `
<div class="bar-left">
<button id="paneToggle" class="icon-btn flat desktop-only" aria-controls="pane" aria-expanded="true" aria-label="Hide side panel">${svg(I.panel, 22)}</button>
<a class="logo" href="/app">Deep<span>dive</span></a>
</div>
<div class="mid">${search ? `<button id="searchClose" class="icon-btn flat mobile-only" aria-label="Close search">${svg(I.left, 22)}</button><div class="search">${svg(I.search)}<input id="q" type="search" placeholder="Search notes, symbols, strategies" aria-label="Search charts"><kbd class="desktop-only" aria-hidden="true">/</kbd></div>` : ""}</div>
<div class="bar-right">
${search ? `<button id="searchBtn" class="icon-btn flat mobile-only" aria-label="Search">${svg(I.search, 22)}</button>` : ""}
<button id="upload" class="btn desktop-only" aria-label="Upload charts">${svg(I.up)}<span>Upload</span></button>
<button id="theme" class="icon-btn desktop-only"></button>
<div class="user">
<button id="avatar" class="icon-btn" aria-label="Account menu" aria-haspopup="menu" aria-expanded="false">?</button>
<div id="userMenu" class="menu" role="menu" hidden>
<div class="menu-head"><div class="icon-btn" aria-hidden="true" id="menuAvatar">?</div><div><div id="who" class="who-name"></div><div id="whoMail" class="dim"></div></div></div>
<div class="sep"></div>
${NAV.map((n) => `<a class="mi" role="menuitem" href="${n.href}">${svg(n.icon)}<span>${n.label === "Account" ? "Account settings" : n.label}</span></a>`).join("")}
<button id="themeMenu" class="mi mobile-only" role="menuitem"></button>
<div class="sep"></div>
<button id="signout" class="mi danger" role="menuitem">${svg(I.out)}<span>Sign out</span></button>
</div>
</div>
</div>`;

  document.body.insertAdjacentHTML(
    "beforeend",
    `<button id="paneTab" class="pane-tab" aria-label="Show side panel">${svg(I.right, 14)}</button>
<nav class="tabbar" aria-label="Main">
${NAV.slice(0, 2)
  .map(
    (n) =>
      `<a class="tab${here(n.href) ? " on" : ""}" href="${n.href}">${svg(n.icon, 22)}<span>${n.label}</span></a>`,
  )
  .join("")}
<div class="tab-up"><button id="tabUpload" aria-label="Upload charts">${svg(I.plus, 24)}</button></div>
${NAV.slice(2)
  .map(
    (n) =>
      `<a class="tab${here(n.href) ? " on" : ""}" href="${n.href}">${svg(n.icon, 22)}<span>${n.label}</span></a>`,
  )
  .join("")}
</nav>`,
  );
  document.body.classList.add("has-tabbar");

  $("#upload").onclick = upload;
  $("#tabUpload").onclick = upload;

  const paintTheme = () => {
    const dark = root.dataset.theme === "dark";
    const label = `Switch to ${dark ? "light" : "dark"} theme`;
    $("#theme").innerHTML = svg(dark ? I.moon : I.sun);
    $("#theme").setAttribute("aria-label", label);
    $("#themeMenu").innerHTML =
      `${svg(dark ? I.sun : I.moon)}<span>${dark ? "Light theme" : "Dark theme"}</span>`;
  };
  const toggleTheme = () => {
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try {
      localStorage.setItem("tdd-theme", next);
    } catch {}
    paintTheme();
  };
  $("#theme").onclick = toggleTheme;
  $("#themeMenu").onclick = toggleTheme;
  paintTheme();

  const paintPane = () => {
    const off = root.classList.contains("pane-off");
    $("#paneToggle").setAttribute("aria-expanded", String(!off));
    $("#paneToggle").setAttribute("aria-label", off ? "Show side panel" : "Hide side panel");
  };
  const setPane = (off) => {
    root.classList.toggle("pane-off", off);
    try {
      localStorage.setItem("tdd-pane", off ? "off" : "on");
    } catch {}
    paintPane();
  };
  $("#paneToggle").onclick = () => setPane(!root.classList.contains("pane-off"));
  $("#paneTab").onclick = () => setPane(false);
  paintPane();

  const menu = $("#userMenu");
  const avatar = $("#avatar");
  const closeMenu = () => {
    menu.hidden = true;
    avatar.setAttribute("aria-expanded", "false");
  };
  avatar.onclick = (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    avatar.setAttribute("aria-expanded", String(!menu.hidden));
  };
  document.addEventListener("click", closeMenu);
  menu.onclick = (e) => e.stopPropagation();
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !menu.hidden) {
      closeMenu();
      avatar.focus();
    }
  });
  $("#signout").onclick = async () => {
    await api.signOut().catch(() => {});
    location.href = "/login";
  };

  if (search) {
    const bar = $("#bar");
    const input = $("#q");
    $("#searchBtn").onclick = () => {
      bar.classList.add("searching");
      input.focus();
    };
    $("#searchClose").onclick = () => {
      bar.classList.remove("searching");
      if (input.value) {
        input.value = "";
        input.dispatchEvent(new Event("input"));
      }
    };
    document.addEventListener("keydown", (e) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
      e.preventDefault();
      bar.classList.add("searching");
      input.focus();
    });
  }

  api.me().then((u) => {
    const initial = (u.name || u.email || "?").trim()[0].toUpperCase();
    avatar.textContent = initial;
    $("#menuAvatar").textContent = initial;
    $("#who").textContent = u.name || u.email;
    $("#whoMail").textContent = u.name ? u.email : "";
  });
}
