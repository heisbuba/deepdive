import { env } from "cloudflare:workers";

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const layout = (heading: string, intro: string, button: string, url: string) => `<!doctype html>
<html><body style="margin:0;background:#f5f7fa;font-family:Arial,sans-serif;color:#1a1f24">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table width="480" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:12px;padding:32px"><tr><td>
<div style="font-size:20px;font-weight:900">Deep<span style="color:#10b981">dive</span></div>
<h1 style="font-size:20px;margin:24px 0 8px">${escapeHtml(heading)}</h1>
<p style="font-size:15px;line-height:1.5;margin:0 0 24px">${escapeHtml(intro)}</p>
<a href="${escapeHtml(url)}" style="display:inline-block;background:#10b981;color:#000;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px">${escapeHtml(button)}</a>
<p style="font-size:13px;color:#566070;margin:24px 0 0">If the button does not work, copy this link into your browser:<br>${escapeHtml(url)}</p>
<p style="font-size:13px;color:#566070">If you did not request this, you can ignore this email.</p>
</td></tr></table></td></tr></table></body></html>`;

export async function sendEmail(
  to: string,
  subject: string,
  heading: string,
  intro: string,
  button: string,
  url: string,
) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [to],
      subject,
      html: layout(heading, intro, button, url),
      text: `${heading}\n\n${intro}\n\n${url}\n\nIf you did not request this, you can ignore this email.`,
    }),
  });
  if (!response.ok) console.error("email failed", response.status, await response.text());
}

export const verificationEmail = (to: string, url: string) =>
  sendEmail(
    to,
    "Verify your email for Deepdive",
    "Verify your email",
    "Confirm this email address to use it with your Deepdive account.",
    "Verify email",
    url,
  );

export const resetEmail = (to: string, url: string) =>
  sendEmail(
    to,
    "Reset your Deepdive password",
    "Reset your password",
    "Use the button below to choose a new password. The link works for one hour.",
    "Reset password",
    url,
  );

export const changeEmailConfirmation = (to: string, newEmail: string, url: string) =>
  sendEmail(
    to,
    "Confirm your email change for Deepdive",
    "Confirm your email change",
    `Someone asked to change the email on your Deepdive account to ${newEmail}. Approve it only if this was you.`,
    "Approve change",
    url,
  );
