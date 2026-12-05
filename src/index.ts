import { Hono, type Context } from "hono";
import { auth } from "./auth";
import account from "./routes/account";
import images from "./routes/images";
import setups from "./routes/setups";
import trash from "./routes/trash";
import { purgeExpired } from "./lib/purge";
import { hasSessionCookie } from "./lib/session";

type Env = { Bindings: { ASSETS: { fetch: typeof fetch } } };

const app = new Hono<Env>();

const getSession = (headers: Headers) => auth.api.getSession({ headers });

app.get("/api/health", (c) => c.json({ ok: true }));

app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));

app.route("/api/images", images);
app.route("/api/setups", setups);
app.route("/api/trash", trash);
app.route("/api/account", account);

app.get("/api/me", async (c) => {
  const session = await getSession(c.req.raw.headers);
  return session ? c.json(session.user) : c.json({ error: "unauthorized" }, 401);
});

// Signed-in users skip the landing and sign-in pages entirely. The redirect is
// sent before any HTML, so there is no flash of the marketing page.
const guestPage = async (c: Context<Env>) => {
  const { headers } = c.req.raw;
  if (hasSessionCookie(headers) && (await getSession(headers))) {
    c.header("Cache-Control", "private, no-store");
    return c.redirect("/app/", 302);
  }
  const asset = await c.env.ASSETS.fetch(c.req.raw);
  const page = new Response(asset.body, asset);
  page.headers.append("Vary", "Cookie");
  return page;
};

app.on("GET", ["/", "/login"], guestPage);

app.use("/app/*", async (c, next) => {
  if (!(await getSession(c.req.raw.headers))) return c.redirect("/login");
  await next();
});

app.get("/app/strategies", (c) => c.redirect("/app/setups", 301));
app.get("/app/*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch: app.fetch,
  scheduled: (_event: unknown, _env: unknown, ctx: { waitUntil(p: Promise<unknown>): void }) =>
    ctx.waitUntil(purgeExpired()),
};
