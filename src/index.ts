import { Hono, type Context } from "hono";
import { auth } from "./auth";
import account from "./routes/account";
import bulk from "./routes/bulk";
import images from "./routes/images";
import library from "./routes/library";
import setups from "./routes/setups";
import trash from "./routes/trash";
import { backfillHashes } from "./lib/backfill-hash";
import { pruneChangeLog, purgeExpired } from "./lib/purge";
import { securityHeaders } from "./lib/security-headers";
import { hasSessionCookie, requireUser } from "./lib/session";

type Env = { Bindings: { ASSETS: { fetch: typeof fetch } } };

const app = new Hono<Env>();

app.use(securityHeaders);

app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));

app.route("/api/images", images);
app.route("/api/library", library);
app.route("/api/bulk", bulk);
app.route("/api/setups", setups);
app.route("/api/trash", trash);
app.route("/api/account", account);

app.get("/api/me", requireUser, (c) => c.json(c.get("user")));

// Connection check for offline mode; touches no database
app.get("/api/health", (c) => c.body(null, 204));

// Signed-in users skip the landing and sign-in pages entirely. The redirect is
// sent before any HTML, so there is no flash of the marketing page.
const guestPage = async (c: Context<Env>) => {
  const { headers } = c.req.raw;
  if (hasSessionCookie(headers) && (await auth.api.getSession({ headers }))) {
    c.header("Cache-Control", "private, no-store");
    return c.redirect("/app", 302);
  }
  const asset = await c.env.ASSETS.fetch(c.req.raw);
  const page = new Response(asset.body, asset);
  page.headers.append("Vary", "Cookie");
  return page;
};

app.on("GET", ["/", "/login"], guestPage);

// The page carries the signed-in user, so the browser needs no separate /api/me call.
// "<" is escaped so a display name can never close the script tag.
const embedUser = (asset: Response, user: object) =>
  new HTMLRewriter()
    .on("head", {
      element: (head) =>
        head.append(
          `<script id="currentUser" type="application/json">${JSON.stringify(user).replaceAll("<", "\\u003c")}</script>`,
          { html: true },
        ),
    })
    .transform(asset);

app.get("/app/*", async (c) => {
  const { headers, response: session } = await auth.api.getSession({
    headers: c.req.raw.headers,
    returnHeaders: true,
  });
  if (!session) return c.redirect("/login");

  // Personalised page: the asset layer must never answer "304 not modified" for a cached copy
  const request = new Request(c.req.raw);
  request.headers.delete("If-None-Match");
  request.headers.delete("If-Modified-Since");
  const { id, name, email, emailVerified } = session.user;
  const asset = await c.env.ASSETS.fetch(request);
  // Redirects (e.g. a trailing-slash rule) and 404s carry no page to personalise: pass them through untouched
  if (!asset.ok) return asset;
  const rewritten = embedUser(asset, { id, name, email, emailVerified });

  const page = new Response(rewritten.body, rewritten);
  for (const header of ["Content-Length", "ETag", "Last-Modified"]) page.headers.delete(header);
  page.headers.set("Cache-Control", "private, no-store");
  // Send the refreshed session cache cookie so the page's API calls skip the database lookup
  for (const cookie of headers.getSetCookie()) page.headers.append("Set-Cookie", cookie);
  return page;
});

// One failing job never stops the others
const nightlyJobs = async () => {
  for (const job of [purgeExpired, pruneChangeLog, backfillHashes]) {
    await job().catch((error) => console.error(job.name, error));
  }
};

export default {
  fetch: app.fetch,
  scheduled: (_event: unknown, _env: unknown, ctx: { waitUntil(p: Promise<unknown>): void }) =>
    ctx.waitUntil(nightlyJobs()),
};
