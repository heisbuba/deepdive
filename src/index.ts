import { Hono } from "hono";
import { auth } from "./auth";
import account from "./routes/account";
import images from "./routes/images";
import tags from "./routes/tags";

const app = new Hono<{ Bindings: { ASSETS: { fetch: typeof fetch } } }>();

const getSession = (headers: Headers) => auth.api.getSession({ headers });

app.get("/api/health", (c) => c.json({ ok: true }));

app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));

app.route("/api/images", images);
app.route("/api/tags", tags);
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

export default app;
