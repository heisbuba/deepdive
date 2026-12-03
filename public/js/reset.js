const MIN_PASSWORD = 10;
const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const token = params.get("token");

if (!token || params.get("error")) {
  $("#form").hidden = true;
  $("#err").textContent = "This reset link is invalid or has expired.";
  $("#toLogin").textContent = "Request a new link";
  $("#toLogin").hidden = false;
}

$("#form").onsubmit = async (e) => {
  e.preventDefault();
  const password = $("#password").value;
  $("#err").textContent = "";
  if (password.length < MIN_PASSWORD) {
    return void ($("#err").textContent = `Password must be at least ${MIN_PASSWORD} characters.`);
  }
  if (password !== $("#confirm").value)
    return void ($("#err").textContent = "The passwords do not match.");

  $("#submit").disabled = true;
  const r = await fetch("/api/auth/reset", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ newPassword: password, token }),
  });
  const data = await r.json().catch(() => ({}));
  if (r.ok) {
    $("#form").hidden = true;
    $("#notice").textContent = "Your password has been updated. You can sign in now.";
    $("#notice").hidden = false;
    $("#toLogin").textContent = "Go to sign in";
    $("#toLogin").hidden = false;
    history.replaceState(null, "", "/reset");
  } else {
    $("#submit").disabled = false;
    $("#err").textContent =
      data.code === "INVALID_TOKEN"
        ? "This reset link is invalid or has expired."
        : data.message || "Could not update the password.";
  }
};
