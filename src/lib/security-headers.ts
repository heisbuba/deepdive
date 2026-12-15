import type { MiddlewareHandler } from "hono";

// Keep the CSP in sync with the /* block in public/_headers (direct asset responses).
const CSP_HEADER = "Content-Security-Policy";

// Cloudflare Web Analytics injects its beacon script into every HTML page
const analytics = "https://static.cloudflareinsights.com";
const analyticsReports = "https://cloudflareinsights.com";

const baseDirectives = {
  "default-src": "'self'",
  "script-src": `'self' ${analytics}`,
  "img-src": "'self' blob: data:",
  "connect-src": `'self' ${analyticsReports}`,
  "frame-src": "'none'",
  "object-src": "'none'",
  "base-uri": "'self'",
  "form-action": "'self'",
  "frame-ancestors": "'none'",
};

// Only the sign-in page embeds the Turnstile widget
const turnstile = "https://challenges.cloudflare.com";
const loginDirectives = {
  ...baseDirectives,
  "script-src": `'self' ${analytics} ${turnstile}`,
  "frame-src": turnstile,
};

const toPolicy = (directives: Record<string, string>) =>
  Object.entries(directives)
    .map(([name, value]) => `${name} ${value}`)
    .join("; ");

const basePolicy = toPolicy(baseDirectives);
const loginPolicy = toPolicy(loginDirectives);

const fixedHeaders = {
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
};

// Responses from ASSETS.fetch have immutable headers, so work on a copy
export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  c.res = new Response(c.res.body, c.res);
  c.res.headers.set(CSP_HEADER, c.req.path === "/login" ? loginPolicy : basePolicy);
  for (const [name, value] of Object.entries(fixedHeaders)) c.res.headers.set(name, value);
};
