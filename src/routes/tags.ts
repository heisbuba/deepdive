import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { LIMITS } from "../lib/limits";
import { requireUser, type UserEnv } from "../lib/session";

const PALETTE = ["#0ecb81", "#f59e0b", "#3b82f6", "#9333ea", "#ec4899", "#14b8a6"];

const tags = new Hono<UserEnv>();
tags.use("*", requireUser);

tags.get("/", async (c) => {
  const userId = c.get("userId");
  const { results } = await env.DB.prepare(
    `SELECT t.id, t.name, t.color,
       (SELECT COUNT(*) FROM image_tags it JOIN images i ON i.id = it.image_id
        WHERE it.tag_id = t.id AND i.deleted_at IS NULL) AS count
     FROM tags t WHERE t.user_id = ? ORDER BY t.name`,
  )
    .bind(userId)
    .all();
  const { n: trashed } = (await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM images WHERE user_id = ? AND deleted_at IS NOT NULL",
  )
    .bind(userId)
    .first<{ n: number }>())!;
  const totals = await env.DB.prepare(
    `SELECT COUNT(*) AS total,
       COALESCE(SUM(NOT EXISTS (SELECT 1 FROM image_tags WHERE image_id = images.id)), 0) AS untagged
     FROM images WHERE user_id = ? AND deleted_at IS NULL`,
  )
    .bind(userId)
    .first<{ total: number; untagged: number }>();
  return c.json({ tags: results, ...totals, trashed });
});

tags.post("/", async (c) => {
  const userId = c.get("userId");
  const body = await c.req.json().catch(() => ({}));
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 30) : "";
  if (!name) return c.json({ error: "name required" }, 400);

  const existing = await env.DB.prepare(
    "SELECT id, name, color FROM tags WHERE user_id = ? AND name = ?",
  )
    .bind(userId, name)
    .first();
  if (existing) return c.json(existing);

  const { n } = (await env.DB.prepare("SELECT COUNT(*) AS n FROM tags WHERE user_id = ?")
    .bind(userId)
    .first<{ n: number }>())!;
  if (n >= LIMITS.maxTags) return c.json({ error: "strategy limit reached" }, 403);

  const tag = { id: crypto.randomUUID(), name, color: PALETTE[n % PALETTE.length] };
  await env.DB.prepare("INSERT INTO tags (id, user_id, name, color) VALUES (?, ?, ?, ?)")
    .bind(tag.id, userId, tag.name, tag.color)
    .run();
  return c.json(tag, 201);
});

tags.patch("/:id", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 30) : "";
  if (!name) return c.json({ error: "name required" }, 400);
  try {
    const result = await env.DB.prepare("UPDATE tags SET name = ? WHERE id = ? AND user_id = ?")
      .bind(name, c.req.param("id"), c.get("userId"))
      .run();
    return result.meta.changes ? c.json({ ok: true }) : c.notFound();
  } catch {
    return c.json({ error: "A strategy with that name already exists" }, 409);
  }
});

tags.delete("/:id", async (c) => {
  const result = await env.DB.prepare("DELETE FROM tags WHERE id = ? AND user_id = ?")
    .bind(c.req.param("id"), c.get("userId"))
    .run();
  return result.meta.changes ? c.body(null, 204) : c.notFound();
});

export default tags;
