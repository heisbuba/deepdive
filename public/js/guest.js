// Signed-in visitors have no business on the landing or sign-in pages.
// The Worker redirects them before any HTML is sent (see src/index.ts), so in
// normal use they never get here. This is the safety net: it also covers pages
// restored from the back/forward cache, where no request reaches the Worker.
export function redirectIfSignedIn() {
  const check = () =>
    fetch("/api/me", { cache: "no-store" })
      .then((response) => response.ok && location.replace("/app/"))
      .catch(() => {});

  check();
  addEventListener("pageshow", (event) => event.persisted && check());
}
