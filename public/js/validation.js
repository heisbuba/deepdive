// Native form validation, styled by CSS (:user-invalid). Replace the browser's own bubble:
// cancel it and move focus to the first invalid field instead.
document.addEventListener(
  "invalid",
  (event) => {
    event.preventDefault();
    event.target.form.querySelector("input:invalid").focus();
  },
  true,
);
