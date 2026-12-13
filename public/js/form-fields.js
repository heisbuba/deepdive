// Replaces the browser error bubble with focus on the first invalid field
document.addEventListener(
  "invalid",
  (event) => {
    event.preventDefault();
    event.target.form.querySelector("input:invalid").focus();
  },
  true,
);

// Shows or hides the password next to a toggle button
document.addEventListener("click", (event) => {
  const toggle = event.target.closest("[data-password-toggle]");
  if (!toggle) return;
  const input = toggle.closest(".password-field").querySelector("input");
  const isRevealing = input.type === "password";
  input.type = isRevealing ? "text" : "password";
  toggle.setAttribute("aria-pressed", String(isRevealing));
  toggle.setAttribute("aria-label", isRevealing ? "Hide password" : "Show password");
});
