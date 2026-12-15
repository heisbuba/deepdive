import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { LIMITS } from "../lib/limits";
import { requireUser, type UserEnv } from "../lib/session";
import { getSetupsOverview } from "../lib/setup-queries";

const PALETTE = ["#0ecb81", "#f59e0b", "#3b82f6", "#9333ea", "#ec4899", "#14b8a6"];

const isDuplicateNameError = (error: unknown) => error instanceof Error && error.message.includes("UNIQUE constraint failed");

const setups = new Hono<UserEnv>();
setups.use("*", requireUser);

setups.get("/", async (c) => c.json(await getSetupsOverview(c.get("userId"))));

setups.post("/", async (c) => {
  const userId = c.get("userId");
  const body = await c.req.json().catch(() => ({}));
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 30) : "";
  if (!name) return c.json({ error: "name required" }, 400);

  const existing = await env.DB.prepare(
    "SELECT id, name, color FROM setups WHERE user_id = ? AND name = ?",
  )
    .bind(userId, name)
    .first();
  if (existing) return c.json(existing);

  const { n } = (await env.DB.prepare("SELECT COUNT(*) AS n FROM setups WHERE user_id = ?")
    .bind(userId)
    .first<{ n: number }>())!;

  const setup = { id: crypto.randomUUID(), name, color: PALETTE[n % PALETTE.length] };
  try {
    // Inserts only while the user is under the limit, so parallel requests can't exceed it
    const result = await env.DB.prepare(
      `INSERT INTO setups (id, user_id, name, color)
       SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM setups WHERE user_id = ?) < ?`,
    )
      .bind(setup.id, userId, setup.name, setup.color, userId, LIMITS.maxSetups)
      .run();
    if (!result.meta.changes) return c.json({ error: "setup limit reached" }, 403);
  } catch (error) {
    if (!isDuplicateNameError(error)) throw error;
    // A parallel request created the same name first
    const created = await env.DB.prepare("SELECT id, name, color FROM setups WHERE user_id = ? AND name = ?")
      .bind(userId, name)
      .first();
    return c.json(created);
  }
  return c.json(setup, 201);
});

setups.patch("/:id", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 30) : "";
  if (!name) return c.json({ error: "name required" }, 400);
  try {
    const result = await env.DB.prepare("UPDATE setups SET name = ? WHERE id = ? AND user_id = ?")
      .bind(name, c.req.param("id"), c.get("userId"))
      .run();
    return result.meta.changes ? c.json({ ok: true }) : c.notFound();
  } catch (error) {
    if (!isDuplicateNameError(error)) return c.json({ error: "Could not rename the setup" }, 500);
    return c.json({ error: "A setup with that name already exists" }, 409);
  }
});

setups.delete("/:id", async (c) => {
  const result = await env.DB.prepare("DELETE FROM setups WHERE id = ? AND user_id = ?")
    .bind(c.req.param("id"), c.get("userId"))
    .run();
  return result.meta.changes ? c.body(null, 204) : c.notFound();
});

export default setups;
