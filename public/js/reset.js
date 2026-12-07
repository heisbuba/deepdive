import "./validation.js";
import "./password-toggle.js";
import { $ } from "./ui.js";

const params = new URLSearchParams(location.search);
const token = params.get("token");
const form = $("#resetForm");
const errorMessage = $("#errorMessage");
const password = $("#password");
const confirmation = $("#confirm");

if (!token || params.get("error")) {
  form.hidden = true;
  errorMessage.textContent = "This reset link is invalid or has expired.";
  $("#toLogin").textContent = "Request a new link";
  $("#toLogin").hidden = false;
}

// Native checks cover required and length; the match needs a custom validity message
const checkMatch = () =>
  confirmation.setCustomValidity(confirmation.value === password.value ? "" : "Passwords must match");
password.oninput = confirmation.oninput = checkMatch;

form.onsubmit = async (event) => {
  event.preventDefault();
  errorMessage.textContent = "";
  $("#submitButton").disabled = true;
  const response = await fetch("/api/auth/reset", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ newPassword: password.value, token }),
  });
  const data = await response.json().catch(() => ({}));
  if (response.ok) {
    form.hidden = true;
    $("#notice").textContent = "Your password has been updated. You can sign in now.";
    $("#notice").hidden = false;
    $("#toLogin").textContent = "Go to sign in";
    $("#toLogin").hidden = false;
    history.replaceState(null, "", "/reset");
  } else {
    $("#submitButton").disabled = false;
    errorMessage.textContent =
      data.code === "INVALID_TOKEN"
        ? "This reset link is invalid or has expired."
        : data.message || "Could not update the password.";
  }
};
