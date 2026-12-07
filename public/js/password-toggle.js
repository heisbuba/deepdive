// Show or hide the password next to a [data-password-toggle] button
document.addEventListener("click", (event) => {
  const toggle = event.target.closest("[data-password-toggle]");
  if (!toggle) return;
  const input = toggle.closest(".password-field").querySelector("input");
  const isRevealing = input.type === "password";
  input.type = isRevealing ? "text" : "password";
  toggle.setAttribute("aria-pressed", String(isRevealing));
  toggle.setAttribute("aria-label", isRevealing ? "Hide password" : "Show password");
});
