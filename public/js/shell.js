import { api } from "./api.js";
import { $ } from "./ui.js";

const svg = (d) =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

const ICONS = {
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  up: '<path d="M12 16V4m0 0-4 4m4-4 4 4M4 20h16"/>',
};

export function initShell({ search = false, onUpload } = {}) {
  $("#bar").innerHTML = `
<a class="logo" href="/app/">Trading<span>DeepDive</span></a>
${search ? `<div class="search">${svg(ICONS.search)}<input id="q" type="search" placeholder="Search notes, symbols, tags" aria-label="Search charts"></div>` : ""}
<div class="spacer"></div>
<button id="upload" class="btn" aria-label="Upload charts">${svg(ICONS.up)}<span>Upload</span></button>
<button id="theme" class="icon-btn"></button>
<div class="user">
<button id="avatar" class="icon-btn" aria-label="Account menu" aria-haspopup="menu">?</button>
<div id="userMenu" class="menu" hidden>
<div id="who" class="dim"></div>
<a class="btn ghost" href="/app/strategies">Strategies</a>
<a class="btn ghost" href="/app/account">Account</a>
<button id="signout" class="btn ghost">Sign out</button>
</div>
</div>`;

  $("#upload").onclick = onUpload ?? (() => (location.href = "/app/#upload"));

  const paintTheme = () => {
    const dark = document.documentElement.dataset.theme === "dark";
    $("#theme").innerHTML = svg(dark ? ICONS.moon : ICONS.sun);
    $("#theme").setAttribute("aria-label", `Switch to ${dark ? "light" : "dark"} theme`);
  };
  $("#theme").onclick = () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("tdd-theme", next); } catch {}
    paintTheme();
  };
  paintTheme();

  const menu = $("#userMenu");
  $("#avatar").onclick = (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
  };
  document.addEventListener("click", () => (menu.hidden = true));
  menu.onclick = (e) => e.stopPropagation();
  $("#signout").onclick = async () => {
    await api.signOut().catch(() => {});
    location.href = "/login";
  };

  api.me().then((u) => {
    $("#avatar").textContent = (u.name || u.email || "?").trim()[0].toUpperCase();
    $("#who").textContent = u.name || u.email;
  });
}
