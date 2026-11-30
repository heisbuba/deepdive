import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { LIMITS } from "../lib/limits";
import { purge } from "../lib/purge";
import { requireUser, type UserEnv } from "../lib/session";

const trash = new Hono<UserEnv>();
trash.use("*", requireUser);

trash.get("/", async (c) => {
  const { results } = await env.DB.prepare(
    `SELECT id, filename, title, symbol, timeframe, deleted_at FROM images
     WHERE user_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC`,
  )
    .bind(c.get("userId"))
    .all();
  return c.json({ images: results, retentionDays: LIMITS.trashDays });
});

trash.post("/:id/restore", async (c) => {
  const result = await env.DB.prepare(
    "UPDATE images SET deleted_at = NULL WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL",
  )
    .bind(c.req.param("id"), c.get("userId"))
    .run();
  return result.meta.changes ? c.body(null, 204) : c.notFound();
});

trash.delete("/:id", async (c) => {
  const removed = await purge("user_id = ? AND id = ? AND deleted_at IS NOT NULL", [
    c.get("userId"),
    c.req.param("id"),
  ]);
  return removed ? c.body(null, 204) : c.notFound();
});

trash.delete("/", async (c) => {
  await purge("user_id = ? AND deleted_at IS NOT NULL", [c.get("userId")]);
  return c.body(null, 204);
});

export default trash;
