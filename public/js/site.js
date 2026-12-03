import { redirectIfSignedIn } from "./guest.js";

redirectIfSignedIn();

const LINKS = [
  ["Features", "/#features"],
  ["How it works", "/#how"],
  ["Privacy", "/privacy"],
];

const icon = (d) =>
  `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const MENU = '<path d="M4 7h16M4 12h16M4 17h16"/>';
const CLOSE = '<path d="M6 6l12 12M18 6 6 18"/>';

const bar = document.querySelector("#siteBar");
bar.innerHTML = `
<a class="logo" href="/">Deep<span>dive</span></a>
<nav class="site-nav" aria-label="Main">${LINKS.map(([t, h]) => `<a href="${h}">${t}</a>`).join("")}</nav>
<div class="site-actions">
<a class="signin-link" href="/login">Sign in</a>
<button id="menuBtn" class="menu-btn" aria-label="Open menu" aria-expanded="false" aria-controls="sheet">${icon(MENU)}</button>
</div>
<div id="sheet" class="sheet" hidden>
${[...LINKS, ["Terms", "/terms"]].map(([t, h]) => `<a class="sheet-link" href="${h}">${t}</a>`).join("")}
<div class="sheet-actions"><a class="btn ghost" href="/login">Sign in</a><a class="btn" href="/login?mode=signup">Get started free</a></div>
</div>`;

const btn = document.querySelector("#menuBtn");
const sheet = document.querySelector("#sheet");
const setOpen = (open) => {
  sheet.hidden = !open;
  btn.setAttribute("aria-expanded", String(open));
  btn.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  btn.innerHTML = icon(open ? CLOSE : MENU);
};
btn.onclick = () => setOpen(sheet.hidden);
sheet.onclick = (e) => e.target.closest("a") && setOpen(false);
document.addEventListener("keydown", (e) => e.key === "Escape" && !sheet.hidden && setOpen(false));
matchMedia("(min-width: 821px)").addEventListener("change", (e) => e.matches && setOpen(false));
