import { Hono } from "hono";
import { auth } from "./auth";
import account from "./routes/account";
import images from "./routes/images";
import tags from "./routes/tags";
import trash from "./routes/trash";
import { purgeExpired } from "./lib/purge";

const app = new Hono<{ Bindings: { ASSETS: { fetch: typeof fetch } } }>();

const getSession = (headers: Headers) => auth.api.getSession({ headers });

app.get("/api/health", (c) => c.json({ ok: true }));

app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));

app.route("/api/images", images);
app.route("/api/tags", tags);
app.route("/api/trash", trash);
app.route("/api/account", account);

app.get("/api/me", async (c) => {
  const session = await getSession(c.req.raw.headers);
  return session ? c.json(session.user) : c.json({ error: "unauthorized" }, 401);
});

app.use("/app/*", async (c, next) => {
  if (!(await getSession(c.req.raw.headers))) return c.redirect("/login");
  await next();
});

app.get("/app/*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch: app.fetch,
  scheduled: (_event: unknown, _env: unknown, ctx: { waitUntil(p: Promise<unknown>): void }) =>
    ctx.waitUntil(purgeExpired()),
};
