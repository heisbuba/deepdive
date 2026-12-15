import "./form-fields.js";
import { redirectIfSignedIn } from "./guest.js";
import { $ } from "./ui.js";

const SITE_KEY = "0x4AAAAAAGar7d-vezU0MzDf";

const container = $(".auth-shell");
const panel = $("#authPanel");
const form = $("#authForm");
const submit = $("#submitButton");
const errorMessage = $("#errorMessage");
const notice = $("#notice");
const newPassword = $("#signupPassword");
const passwordConfirmation = $("#passwordConfirmation");
const params = new URLSearchParams(location.search);
const resetToken = params.get("token");
const isResetLink = params.get("mode") === "reset";
const state = { token: "", widget: null, busy: false, email: "", captchaFailed: false };
const CAPTCHA_FAILED_MESSAGE =
  "The security check could not load. Turn off content blockers for this site and reload, or continue with Google.";

const loadTurnstile = () =>
  new Promise((resolve, reject) => {
    window.onTurnstileLoad = resolve;
    const src = "https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad&render=explicit";
    document.head.append(Object.assign(document.createElement("script"), { src, async: true, onerror: reject }));
  });

const post = async (path, body, withCaptcha = true) => {
  const headers = { "Content-Type": "application/json" };
  if (withCaptcha) headers["x-captcha-response"] = state.token;
  const response = await fetch(`/api/auth${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
};

const resetCaptcha = () => {
  state.token = "";
  if (state.widget !== null) window.turnstile.reset(state.widget);
};

const showError = (message) => ((errorMessage.textContent = message), (notice.hidden = true));

// Notices are written in the HTML; show the one named `kind` and fill in the email
const showNotice = (kind, email = "") => {
  errorMessage.textContent = "";
  state.email = email;
  for (const paragraph of notice.children) paragraph.hidden = paragraph.dataset.notice !== kind;
  for (const target of notice.querySelectorAll("[data-email]")) target.textContent = email;
  notice.hidden = false;
};

// CSS shows the parts for the mode (data-modes)
const setMode = (mode) => {
  container.dataset.mode = mode;
  for (const group of form.querySelectorAll("fieldset[data-modes]")) {
    group.disabled = !group.dataset.modes.includes(mode);
  }
  // Removes the reset token from the address
  if (mode !== "reset" && resetToken) history.replaceState(null, "", "/login");
  panel.hidden = false;
  errorMessage.textContent = "";
  notice.hidden = true;
};

const showExpiredResetLink = () => {
  form.reset();
  setMode("forgot");
  history.replaceState(null, "", "/login");
  showError("This reset link is invalid or has expired. Request a new one.");
};

const friendly = ({ status, data }) => {
  if (status === 429) return "Too many attempts. Please wait a minute and try again.";
  if (data.code === "INVALID_EMAIL_OR_PASSWORD") return "Incorrect email or password.";
  if (data.code === "PASSWORD_TOO_SHORT") return "That password is too short.";
  if (data.code === "VERIFICATION_FAILED" || data.code === "MISSING_RESPONSE") {
    return "The security check failed. Please try again.";
  }
  return data.message || "Something went wrong. Please try again.";
};

form.onsubmit = async (event) => {
  event.preventDefault();
  if (state.busy) return;
  const { name, email, password } = Object.fromEntries(new FormData(form));
  const mode = container.dataset.mode;
  errorMessage.textContent = "";
  if (!state.token) {
    return showError(state.captchaFailed ? CAPTCHA_FAILED_MESSAGE : "Please wait for the security check to finish.");
  }

  state.busy = submit.disabled = true;
  try {
    if (mode === "signin") {
      const result = await post("/sign-in/email", { email, password, callbackURL: "/app" });
      if (result.ok) return void location.replace("/app");
      if (result.data.code === "EMAIL_NOT_VERIFIED") showNotice("verify", email);
      else showError(friendly(result));
    } else if (mode === "signup") {
      const result = await post("/sign-up/email", { name, email, password, callbackURL: "/login" });
      if (result.ok) {
        panel.hidden = true;
        showNotice("signup", email);
      } else showError(friendly(result));
    } else if (mode === "reset") {
      const result = await post("/reset-password", { newPassword: password, token: resetToken });
      if (result.ok) {
        form.reset();
        history.replaceState(null, "", "/login");
        panel.hidden = true;
        showNotice("updated");
      } else if (result.data.code === "INVALID_TOKEN") showExpiredResetLink();
      else showError(friendly(result));
    } else {
      const result = await post("/request-password-reset", { email, redirectTo: "/login?mode=reset" });
      if (result.ok) {
        panel.hidden = true;
        showNotice("reset", email);
      } else showError(friendly(result));
    }
  } finally {
    state.busy = submit.disabled = false;
    resetCaptcha();
  }
};

// Marks the confirmation field invalid until both passwords match
form.oninput = () =>
  passwordConfirmation.setCustomValidity(
    passwordConfirmation.value === newPassword.value ? "" : "Passwords must match",
  );

container.addEventListener("click", (event) => {
  const trigger = event.target.closest("[data-set-mode]");
  if (trigger) setMode(trigger.dataset.setMode);
});

notice.onclick = async (event) => {
  const button = event.target.closest("[data-resend]");
  if (!button) return;
  const result = await post(
    "/send-verification-email",
    { email: state.email, callbackURL: "/login" },
    false,
  );
  if (result.ok) button.textContent = "Sent. Check your inbox.";
  else errorMessage.textContent = friendly(result);
};

$("#googleButton").onclick = async () => {
  const result = await post("/sign-in/social", { provider: "google", callbackURL: "/app" }, false);
  if (result.data.url) location.href = result.data.url;
  else showError("Sign-in failed. Try again.");
};

if (!isResetLink) redirectIfSignedIn();

loadTurnstile().then(() => {
  state.widget = window.turnstile.render("#captcha", {
    sitekey: SITE_KEY,
    theme: document.documentElement.dataset.theme,
    callback: (token) => (state.token = token),
    "expired-callback": () => (state.token = ""),
    "error-callback": () => {
      state.token = "";
      state.captchaFailed = true;
    },
  });
}).catch(() => {
  state.captchaFailed = true;
});

if (isResetLink) {
  if (resetToken && !params.has("error")) setMode("reset");
  else showExpiredResetLink();
} else {
  setMode(params.get("mode") === "signup" ? "signup" : "signin");
  if (params.has("error")) {
    showError("That link is invalid or has expired. Sign in to get a new verification email.");
    history.replaceState(null, "", "/login");
  }
}
