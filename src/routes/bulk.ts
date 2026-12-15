import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { buildFilter } from "../lib/filter";
import { LIMITS } from "../lib/limits";
import { rateLimit } from "../lib/rate-limit";
import { requireUser, type UserEnv } from "../lib/session";
import { ownSetupIds } from "../lib/setup-queries";

const bulk = new Hono<UserEnv>();
bulk.use("*", requireUser, rateLimit("WRITE_LIMITER"));

// The request names charts either by id or by the filter that selects them; both end as own, active ids
const targetIds = async (userId: string, { ids, filter }: { ids?: unknown; filter?: unknown }) => {
  if (Array.isArray(ids)) {
    const listed = ids.filter((id) => typeof id === "string").slice(0, LIMITS.maxImages);
    const { results } = await env.DB.prepare(
      `SELECT id FROM images WHERE user_id = ? AND deleted_at IS NULL
       AND id IN (SELECT value FROM json_each(?))`,
    )
      .bind(userId, JSON.stringify(listed))
      .all<{ id: string }>();
    return results.map((row) => row.id);
  }
  const query = Object.fromEntries(Object.entries(Object(filter)).map(([k, v]) => [k, String(v)]));
  const { clause, args } = buildFilter(userId, query);
  const { results } = await env.DB.prepare(`SELECT i.id FROM images i WHERE ${clause}`)
    .bind(...args)
    .all<{ id: string }>();
  return results.map((row) => row.id);
};

bulk.post("/trash", async (c) => {
  const userId = c.get("userId");
  const ids = await targetIds(userId, await c.req.json().catch(() => ({})));
  if (ids.length) {
    await env.DB.prepare(
      `UPDATE images SET deleted_at = unixepoch()
       WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))`,
    )
      .bind(userId, JSON.stringify(ids))
      .run();
  }
  return c.json({ affected: ids.length });
});

bulk.post("/setups", async (c) => {
  const userId = c.get("userId");
  const body = await c.req.json().catch(() => ({}));
  const [ids, add, remove] = await Promise.all([
    targetIds(userId, body),
    ownSetupIds(userId, body.add),
    ownSetupIds(userId, body.remove),
  ]);
  if (ids.length && (add.length || remove.length)) {
    const chartIds = JSON.stringify(ids);
    await env.DB.batch([
      ...add.map((setupId) =>
        env.DB.prepare(
          "INSERT OR IGNORE INTO setup_tags (image_id, setup_id) SELECT value, ? FROM json_each(?)",
        ).bind(setupId, chartIds),
      ),
      ...remove.map((setupId) =>
        env.DB.prepare(
          "DELETE FROM setup_tags WHERE setup_id = ? AND image_id IN (SELECT value FROM json_each(?))",
        ).bind(setupId, chartIds),
      ),
    ]);
  }
  return c.json({ affected: ids.length });
});

export default bulk;
