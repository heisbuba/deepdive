import { redirectIfSignedIn } from "./guest.js";

const SITE_KEY = "0x4AAAAAAGar7d-vezU0MzDf";
const MIN_PASSWORD = 10;

const $ = (s) => document.querySelector(s);
const state = { mode: "signin", token: "", widget: null, busy: false };

const COPY = {
  signin: { button: "Sign in" },
  signup: { button: "Create account" },
  forgot: { button: "Send reset link" },
};

const loadTurnstile = () =>
  new Promise((resolve) => {
    window.onTurnstileLoad = resolve;
    const s = document.createElement("script");
    s.src =
      "https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad&render=explicit";
    s.async = true;
    document.head.append(s);
  });

const post = async (path, body, withCaptcha = true) => {
  const headers = { "Content-Type": "application/json" };
  if (withCaptcha) headers["x-captcha-response"] = state.token;
  const r = await fetch(`/api/auth${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
};

const resetCaptcha = () => {
  state.token = "";
  if (state.widget !== null) window.turnstile.reset(state.widget);
};

const showError = (msg) => {
  $("#err").textContent = msg;
  $("#notice").hidden = true;
};

const showNotice = (html) => {
  $("#err").textContent = "";
  $("#notice").innerHTML = html;
  $("#notice").hidden = false;
};

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const setMode = (mode) => {
  state.mode = mode;
  const forgot = mode === "forgot";
  $("#tabIn").setAttribute("aria-selected", String(mode === "signin"));
  $("#tabUp").setAttribute("aria-selected", String(mode === "signup"));
  document.querySelector(".tabs").hidden = forgot;
  $("#heading").hidden = !forgot;
  $("#nameField").hidden = mode !== "signup";
  $("#pwField").hidden = forgot;
  $("#pwHint").hidden = mode !== "signup";
  $("#password").autocomplete = mode === "signup" ? "new-password" : "current-password";
  $("#forgot").hidden = mode !== "signin";
  $("#back").hidden = !forgot;
  $("#social").hidden = forgot;
  $("#form").hidden = false;
  $("#submit").textContent = COPY[mode].button;
  $("#err").textContent = "";
  $("#notice").hidden = true;
};

const friendly = (res) => {
  const code = res.data.code;
  if (res.status === 429) return "Too many attempts. Please wait a minute and try again.";
  if (code === "EMAIL_NOT_VERIFIED") return null;
  if (code === "INVALID_EMAIL_OR_PASSWORD") return "Incorrect email or password.";
  if (code === "PASSWORD_TOO_SHORT") return `Password must be at least ${MIN_PASSWORD} characters.`;
  if (code === "VERIFICATION_FAILED" || code === "MISSING_RESPONSE")
    return "The security check failed. Please try again.";
  return res.data.message || "Something went wrong. Please try again.";
};

const resendLink = (email) =>
  `<a href="#" id="resend" data-email="${esc(email)}">Resend the email</a>`;

const submit = async (e) => {
  e.preventDefault();
  if (state.busy) return;
  const email = $("#email").value.trim();
  const password = $("#password").value;
  const name = $("#name").value.trim();
  $("#err").textContent = "";

  if (!email) return showError("Enter your email address.");
  if (state.mode !== "forgot" && !password) return showError("Enter your password.");
  if (state.mode === "signup" && !name) return showError("Enter your name.");
  if (state.mode === "signup" && password.length < MIN_PASSWORD) {
    return showError(`Password must be at least ${MIN_PASSWORD} characters.`);
  }
  if (!state.token) return showError("Please wait for the security check to finish.");

  state.busy = true;
  $("#submit").disabled = true;
  try {
    if (state.mode === "signin") {
      const res = await post("/sign-in/email", { email, password, callbackURL: "/app/" });
      if (res.ok) return void location.replace("/app/");
      if (res.data.code === "EMAIL_NOT_VERIFIED") {
        showNotice(
          `Please verify your email first. We just sent you a new link. ${resendLink(email)}`,
        );
      } else showError(friendly(res));
    } else if (state.mode === "signup") {
      const res = await post("/sign-up/email", { name, email, password, callbackURL: "/login" });
      if (res.ok) {
        $("#form").hidden = true;
        showNotice(
          `Check your email. We sent a verification link to <strong>${esc(email)}</strong>. Open it to finish creating your account. ${resendLink(email)}`,
        );
      } else showError(friendly(res));
    } else {
      const res = await post("/request-password-reset", { email, redirectTo: "/reset-password" });
      if (res.ok) {
        $("#form").hidden = true;
        showNotice(
          `If an account exists for <strong>${esc(email)}</strong>, we sent a link to reset the password.`,
        );
      } else showError(friendly(res));
    }
  } finally {
    state.busy = false;
    $("#submit").disabled = false;
    resetCaptcha();
  }
};

$("#form").onsubmit = submit;
$("#tabIn").onclick = () => setMode("signin");
$("#tabUp").onclick = () => setMode("signup");
$("#forgot").onclick = (e) => (e.preventDefault(), setMode("forgot"));
$("#back").onclick = (e) => (e.preventDefault(), setMode("signin"));

$("#notice").onclick = async (e) => {
  const a = e.target.closest("#resend");
  if (!a) return;
  e.preventDefault();
  const res = await post(
    "/send-verification-email",
    { email: a.dataset.email, callbackURL: "/login" },
    false,
  );
  if (res.ok) a.textContent = "Sent. Check your inbox.";
  else $("#err").textContent = friendly(res);
};

$("#google").onclick = async () => {
  const res = await post("/sign-in/social", { provider: "google", callbackURL: "/app/" }, false);
  if (res.data.url) location.href = res.data.url;
  else showError("Sign-in failed. Try again.");
};

redirectIfSignedIn();

loadTurnstile().then(() => {
  state.widget = window.turnstile.render("#captcha", {
    sitekey: SITE_KEY,
    theme: "dark",
    callback: (t) => (state.token = t),
    "expired-callback": () => (state.token = ""),
    "error-callback": () => (state.token = ""),
  });
});

setMode("signin");

const params = new URLSearchParams(location.search);
if (params.get("mode") === "signup") setMode("signup");
if (params.get("error")) {
  showError("That link is invalid or has expired. Sign in to get a new verification email.");
  history.replaceState(null, "", "/login");
}
