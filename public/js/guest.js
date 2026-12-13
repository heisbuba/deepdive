// Redirects to the app when a signed-in user revisit
export function redirectIfSignedIn() {
  addEventListener("pageshow", async (event) => {
    if (!event.persisted) return;
    const response = await fetch("/api/me", { cache: "no-store" }).catch(() => null);
    if (response?.ok) location.replace("/app");
  });
}
