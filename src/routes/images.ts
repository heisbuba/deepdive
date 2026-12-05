import { env } from "cloudflare:workers";
import { Hono } from "hono";
import type { Context } from "hono";
import { LIMITS } from "../lib/limits";
import { requireUser, type UserEnv } from "../lib/session";
import { adjustUsage, getUsage } from "../lib/usage";
import { sniffImage } from "../lib/validate";

type Setup = { id: string; name: string; color: string | null };

const images = new Hono<UserEnv>();
images.use("*", requireUser);

const int = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 100000 ? n : null;
};

const text = (v: unknown, max: number) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;

const placeholders = (n: number) => Array(n).fill("?").join(",");

const ownSetupIds = async (userId: string, ids: unknown): Promise<string[]> => {
  const list = Array.isArray(ids)
    ? ids.filter((i): i is string => typeof i === "string").slice(0, LIMITS.maxSetups)
    : [];
  if (!list.length) return [];
  const { results } = await env.DB.prepare(
    `SELECT id FROM tags WHERE user_id = ? AND id IN (${placeholders(list.length)})`,
  )
    .bind(userId, ...list)
    .all<{ id: string }>();
  return results.map((r) => r.id);
};

const setupsByImage = async (ids: string[]) => {
  const map = new Map<string, Setup[]>();
  if (!ids.length) return map;
  const { results } = await env.DB.prepare(
    `SELECT it.image_id, t.id, t.name, t.color FROM image_tags it
     JOIN tags t ON t.id = it.tag_id
     WHERE it.image_id IN (${placeholders(ids.length)}) ORDER BY t.name`,
  )
    .bind(...ids)
    .all<Setup & { image_id: string }>();
  for (const { image_id, ...setup } of results) {
    map.set(image_id, [...(map.get(image_id) ?? []), setup]);
  }
  return map;
};

images.post("/", async (c) => {
  const userId = c.get("userId");
  const form = await c.req.formData();
  const file = form.get("file");
  const thumb = form.get("thumb");
  if (!(file instanceof File)) return c.json({ error: "file required" }, 400);
  if (file.size > LIMITS.maxFileBytes) return c.json({ error: "file too large" }, 413);

  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffImage(bytes);
  if (!mime) return c.json({ error: "unsupported file type" }, 415);

  let thumbBytes: Uint8Array | null = null;
  let thumbMime: string | null = null;
  if (thumb instanceof File && thumb.size <= LIMITS.maxThumbBytes) {
    thumbBytes = new Uint8Array(await thumb.arrayBuffer());
    thumbMime = sniffImage(thumbBytes);
    if (!thumbMime) thumbBytes = null;
  }

  const usage = await getUsage(userId);
  if (usage.count >= LIMITS.maxImages || usage.bytes + file.size > LIMITS.maxTotalBytes) {
    return c.json({ error: "storage limit reached" }, 403);
  }

  let setupIds: string[] = [];
  try {
    setupIds = await ownSetupIds(userId, JSON.parse(String(form.get("setups") ?? "[]")));
  } catch {}

  const id = crypto.randomUUID();
  const key = `${userId}/${id}`;
  const thumbKey = thumbBytes ? `${key}.thumb` : null;

  await env.IMAGES.put(key, bytes, { httpMetadata: { contentType: mime } });
  if (thumbKey) {
    await env.IMAGES.put(thumbKey, thumbBytes!, { httpMetadata: { contentType: thumbMime! } });
  }

  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO images
          (id, user_id, r2_key, thumb_key, filename, mime, size_bytes, width, height, title, symbol, timeframe)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        id,
        userId,
        key,
        thumbKey,
        text(file.name, 200) ?? "chart",
        mime,
        file.size,
        int(form.get("width")),
        int(form.get("height")),
        text(form.get("title"), 200),
        text(form.get("symbol"), 30),
        text(form.get("timeframe"), 10),
      ),
      adjustUsage(userId, 1, file.size),
      ...setupIds.map((t) =>
        env.DB.prepare("INSERT INTO image_tags (image_id, tag_id) VALUES (?, ?)").bind(id, t),
      ),
    ]);
  } catch (e) {
    await env.IMAGES.delete(thumbKey ? [key, thumbKey] : [key]);
    throw e;
  }
  return c.json({ id }, 201);
});

export const listImages = async (userId: string, q: Record<string, string>) => {
  const where = ["i.user_id = ?", "i.deleted_at IS NULL"];
  const args: unknown[] = [userId];

  if (q.setup === "none") {
    where.push("NOT EXISTS (SELECT 1 FROM image_tags WHERE image_id = i.id)");
  } else if (q.setup) {
    where.push("EXISTS (SELECT 1 FROM image_tags WHERE image_id = i.id AND tag_id = ?)");
    args.push(q.setup);
  }

  const term = q.q?.trim();
  if (term) {
    const like = `%${term.slice(0, 100).replace(/[\\%_]/g, "\\$&")}%`;
    where.push(
      `(i.title LIKE ? ESCAPE '\\' OR i.notes LIKE ? ESCAPE '\\' OR i.symbol LIKE ? ESCAPE '\\'
        OR i.filename LIKE ? ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM image_tags it JOIN tags t ON t.id = it.tag_id
                   WHERE it.image_id = i.id AND t.name LIKE ? ESCAPE '\\'))`,
    );
    args.push(like, like, like, like, like);
  }

  const limit = Math.min(Number(q.limit) || 48, 100);
  const offset = Math.max(Number(q.offset) || 0, 0);
  const order = q.sort === "oldest" ? "ASC" : "DESC";
  const clause = where.join(" AND ");

  const [rows, count] = await Promise.all([
    env.DB.prepare(
      `SELECT i.id, i.filename, i.title, i.symbol, i.timeframe, i.size_bytes, i.width, i.height, i.created_at
       FROM images i WHERE ${clause} ORDER BY i.created_at ${order}, i.id LIMIT ? OFFSET ?`,
    )
      .bind(...args, limit, offset)
      .all<{ id: string }>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM images i WHERE ${clause}`)
      .bind(...args)
      .first<{ n: number }>(),
  ]);

  const setupMap = await setupsByImage(rows.results.map((r) => r.id));
  return {
    images: rows.results.map((r) => ({ ...r, setups: setupMap.get(r.id) ?? [] })),
    total: count!.n,
  };
};

images.get("/", async (c) => c.json(await listImages(c.get("userId"), c.req.query())));

images.get("/:id", async (c) => {
  const row = await env.DB.prepare(
    `SELECT id, filename, title, symbol, timeframe, notes, size_bytes, width, height, created_at, updated_at
     FROM images WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
  )
    .bind(c.req.param("id"), c.get("userId"))
    .first<{ id: string }>();
  if (!row) return c.notFound();
  return c.json({ ...row, setups: (await setupsByImage([row.id])).get(row.id) ?? [] });
});

images.patch("/:id", async (c) => {
  const userId = c.get("userId");
  const id = c.req.param("id");
  const body = await c.req.json().catch(() => ({}));

  const owned = await env.DB.prepare(
    "SELECT 1 FROM images WHERE id = ? AND user_id = ? AND deleted_at IS NULL",
  )
    .bind(id, userId)
    .first();
  if (!owned) return c.notFound();

  const sets = ["updated_at = unixepoch()"];
  const args: unknown[] = [];
  for (const [field, max] of [
    ["title", 200],
    ["symbol", 30],
    ["timeframe", 10],
  ] as const) {
    if (field in body) {
      sets.push(`${field} = ?`);
      args.push(text(body[field], max));
    }
  }
  if ("notes" in body) {
    sets.push("notes = ?");
    args.push(typeof body.notes === "string" ? body.notes.slice(0, 5000) : "");
  }

  const statements = [
    env.DB.prepare(`UPDATE images SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`).bind(
      ...args,
      id,
      userId,
    ),
  ];
  if ("setups" in body) {
    const setupIds = await ownSetupIds(userId, body.setups);
    statements.push(
      env.DB.prepare(
        `DELETE FROM image_tags WHERE image_id = ? AND tag_id NOT IN (${placeholders(setupIds.length)})`,
      ).bind(id, ...setupIds),
      ...setupIds.map((t) =>
        env.DB.prepare("INSERT OR IGNORE INTO image_tags (image_id, tag_id) VALUES (?, ?)").bind(
          id,
          t,
        ),
      ),
    );
  }
  await env.DB.batch(statements);
  return c.json({ ok: true });
});

images.delete("/:id", async (c) => {
  const result = await env.DB.prepare(
    "UPDATE images SET deleted_at = unixepoch() WHERE id = ? AND user_id = ? AND deleted_at IS NULL",
  )
    .bind(c.req.param("id"), c.get("userId"))
    .run();
  return result.meta.changes ? c.body(null, 204) : c.notFound();
});

const UUID = /^[0-9a-f-]{36}$/;

const serve = (thumb: boolean) => async (c: Context<UserEnv>) => {
  const id = c.req.param("id");
  if (!id || !UUID.test(id)) return c.notFound();
  const headers = {
    "Cache-Control": "private, max-age=31536000, immutable",
    ETag: `"${id}${thumb ? "-thumb" : ""}"`,
  };
  if (c.req.header("If-None-Match") === headers.ETag) {
    return new Response(null, { status: 304, headers });
  }
  const key = `${c.get("userId")}/${id}`;
  const obj = (thumb && (await env.IMAGES.get(`${key}.thumb`))) || (await env.IMAGES.get(key));
  if (!obj) return c.notFound();
  return new Response(obj.body, {
    headers: {
      ...headers,
      "Content-Type": obj.httpMetadata?.contentType ?? "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
    },
  });
};

images.get("/:id/file", serve(false));
images.get("/:id/thumb", serve(true));

export default images;
