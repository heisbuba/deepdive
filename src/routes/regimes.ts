import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { LIMITS } from "../lib/limits";
import { listRegimes } from "../lib/regime-queries";
import { requireUser, type UserEnv } from "../lib/session";

const regimes = new Hono<UserEnv>();
regimes.use("*", requireUser);

// Name (30 characters) and #rrggbb color from a request; whatever is missing or invalid comes back empty
const parse = (body: Record<string, unknown>) => ({
  name: typeof body.name === "string" ? body.name.trim().slice(0, 30) : "",
  color: typeof body.color === "string" && /^#[0-9a-f]{6}$/i.test(body.color) ? body.color : null,
});

const isDuplicate = (error: unknown) => String(error).includes("UNIQUE constraint failed");
const DUPLICATE = { error: "A regime with that name already exists" };

regimes.get("/", async (c) => c.json({ regimes: await listRegimes(c.get("userId")) }));

regimes.post("/", async (c) => {
  const userId = c.get("userId");
  const { name, color } = parse(await c.req.json().catch(() => ({})));
  if (!name) return c.json({ error: "name required" }, 400);
  const regime = { id: crypto.randomUUID(), name, color: color ?? "#94a3b8" };
  try {
    const { meta } = await env.DB.prepare(
      `INSERT INTO regimes (id, user_id, name, color)
       SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM regimes WHERE user_id = ?) < ?`,
    )
      .bind(regime.id, userId, name, regime.color, userId, LIMITS.maxRegimes)
      .run();
    if (!meta.changes) return c.json({ error: `You can have up to ${LIMITS.maxRegimes} regimes` }, 403);
  } catch (error) {
    if (isDuplicate(error)) return c.json(DUPLICATE, 409);
    throw error;
  }
  return c.json(regime, 201);
});

regimes.patch("/:id", async (c) => {
  const { name, color } = parse(await c.req.json().catch(() => ({})));
  if (!name && !color) return c.json({ error: "name or color required" }, 400);
  try {
    const { meta } = await env.DB.prepare(
      "UPDATE regimes SET name = COALESCE(?, name), color = COALESCE(?, color) WHERE id = ? AND user_id = ?",
    )
      .bind(name || null, color, c.req.param("id"), c.get("userId"))
      .run();
    return meta.changes ? c.json({ ok: true }) : c.notFound();
  } catch (error) {
    if (isDuplicate(error)) return c.json(DUPLICATE, 409);
    throw error;
  }
});

// Its charts stay and go back to "no regime" (ON DELETE SET NULL)
regimes.delete("/:id", async (c) => {
  const { meta } = await env.DB.prepare("DELETE FROM regimes WHERE id = ? AND user_id = ?")
    .bind(c.req.param("id"), c.get("userId"))
    .run();
  return meta.changes ? c.body(null, 204) : c.notFound();
});

export default regimes;
