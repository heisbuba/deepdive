import { env } from "cloudflare:workers";
import { Hono } from "hono";
import type { Context } from "hono";
import { auth } from "../auth";
import { LIMITS } from "../lib/limits";
import { sniffImage } from "../lib/validate";

const images = new Hono<{ Variables: { userId: string } }>();

images.use("*", async (c, next) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "unauthorized" }, 401);
  c.set("userId", session.user.id);
  await next();
});

const int = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 100000 ? n : null;
};

const text = (v: unknown, max: number) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;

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

  const usage = await env.DB.prepare(
    "SELECT COUNT(*) AS n, COALESCE(SUM(size_bytes), 0) AS bytes FROM images WHERE user_id = ?",
  )
    .bind(userId)
    .first<{ n: number; bytes: number }>();
  if (usage!.n >= LIMITS.maxImages || usage!.bytes + file.size > LIMITS.maxTotalBytes) {
    return c.json({ error: "storage limit reached" }, 403);
  }

  const id = crypto.randomUUID();
  const key = `${userId}/${id}`;
  const thumbKey = thumbBytes ? `${key}.thumb` : null;

  await env.IMAGES.put(key, bytes, { httpMetadata: { contentType: mime } });
  if (thumbKey) {
    await env.IMAGES.put(thumbKey, thumbBytes!, { httpMetadata: { contentType: thumbMime! } });
  }

  try {
    await env.DB.prepare(
      `INSERT INTO images
        (id, user_id, r2_key, thumb_key, filename, mime, size_bytes, width, height, title, symbol, timeframe)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id, userId, key, thumbKey,
        text(file.name, 200) ?? "chart", mime, file.size,
        int(form.get("width")), int(form.get("height")),
        text(form.get("title"), 200), text(form.get("symbol"), 30), text(form.get("timeframe"), 10),
      )
      .run();
  } catch (e) {
    await env.IMAGES.delete(thumbKey ? [key, thumbKey] : [key]);
    throw e;
  }
  return c.json({ id }, 201);
});

images.get("/", async (c) => {
  const limit = Math.min(Number(c.req.query("limit")) || 48, 100);
  const offset = Number(c.req.query("offset")) || 0;
  const { results } = await env.DB.prepare(
    `SELECT id, filename, title, symbol, timeframe, size_bytes, width, height, created_at
     FROM images WHERE user_id = ? AND deleted_at IS NULL
     ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
  )
    .bind(c.get("userId"), limit, offset)
    .all();
  return c.json({ images: results });
});

const serve = (thumb: boolean) => async (c: Context<{ Variables: { userId: string } }>) => {
  const row = await env.DB.prepare(
    "SELECT r2_key, thumb_key, mime FROM images WHERE id = ? AND user_id = ?",
  )
    .bind(c.req.param("id"), c.get("userId"))
    .first<{ r2_key: string; thumb_key: string | null; mime: string }>();
  if (!row) return c.notFound();
  const obj = await env.IMAGES.get(thumb ? (row.thumb_key ?? row.r2_key) : row.r2_key);
  if (!obj) return c.notFound();
  return new Response(obj.body, {
    headers: {
      "Content-Type": obj.httpMetadata?.contentType ?? row.mime,
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      ETag: obj.httpEtag,
    },
  });
};

images.get("/:id/file", serve(false));
images.get("/:id/thumb", serve(true));

export default images;
