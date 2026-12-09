import { env } from "cloudflare:workers";
import { Hono } from "hono";
import type { Context } from "hono";
import { placeholders } from "../lib/filter";
import { listImages } from "../lib/image-queries";
import { LIMITS } from "../lib/limits";
import { requireUser, type UserEnv } from "../lib/session";
import { ownSetupIds, setupsByImage } from "../lib/setup-queries";
import { normalizeTimeframe, parseTimeframe } from "../lib/timeframe";
import { adjustUsage, getUsage } from "../lib/usage";
import { isSha256, sniffImage } from "../lib/validate";

const images = new Hono<UserEnv>();
images.use("*", requireUser);

const positiveInt = (value: unknown) => {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 && number < 100000 ? number : null;
};

// Trimmed text cut to `max` characters; null when the value is not text or is blank
const cleanText = (value: unknown, max: number) =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;

const ticker = (value: unknown) => cleanText(value, 30)?.toUpperCase() ?? null;

// Which of these file hashes are already in the library (trash excluded)
images.post("/check", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const hashes: string[] = Array.isArray(body.hashes)
    ? body.hashes.filter(isSha256).slice(0, LIMITS.maxHashChecks)
    : [];
  if (!hashes.length) return c.json({ duplicates: [] });
  const { results } = await env.DB.prepare(
    `SELECT DISTINCT content_hash FROM images
     WHERE user_id = ? AND deleted_at IS NULL AND content_hash IN (${placeholders(hashes.length)})`,
  )
    .bind(c.get("userId"), ...hashes)
    .all<{ content_hash: string }>();
  return c.json({ duplicates: results.map((row) => row.content_hash) });
});

images.post("/", async (c) => {
  const userId = c.get("userId");
  const form = await c.req.formData();
  const file = form.get("file");
  const thumb = form.get("thumb");
  const hash = form.get("hash"); // SHA-256 computed by the browser; only feeds this user's duplicate check
  if (!(file instanceof File)) return c.json({ error: "file required" }, 400);
  if (file.size > LIMITS.maxFileBytes) return c.json({ error: "file too large" }, 413);

  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffImage(bytes);
  if (!mime) return c.json({ error: "unsupported file type" }, 415);

  const thumbBytes =
    thumb instanceof File && thumb.size <= LIMITS.maxThumbBytes
      ? new Uint8Array(await thumb.arrayBuffer())
      : null;
  const thumbMime = thumbBytes && sniffImage(thumbBytes); // a thumbnail that is not an image is dropped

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
  const thumbKey = thumbMime ? `${key}.thumb` : null;

  await env.IMAGES.put(key, bytes, { httpMetadata: { contentType: mime } });
  if (thumbKey) {
    await env.IMAGES.put(thumbKey, thumbBytes!, { httpMetadata: { contentType: thumbMime! } });
  }

  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO images
          (id, user_id, r2_key, thumb_key, filename, mime, size_bytes, width, height, title, symbol, timeframe, content_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        id,
        userId,
        key,
        thumbKey,
        cleanText(file.name, 200) ?? "chart",
        mime,
        file.size,
        positiveInt(form.get("width")),
        positiveInt(form.get("height")),
        cleanText(form.get("title"), 200),
        ticker(form.get("symbol")),
        normalizeTimeframe(form.get("timeframe")) || null,
        isSha256(hash) ? hash : null,
      ),
      adjustUsage(userId, 1, file.size),
      ...setupIds.map((setupId) =>
        env.DB.prepare("INSERT INTO setup_tags (image_id, setup_id) VALUES (?, ?)").bind(id, setupId),
      ),
    ]);
  } catch (error) {
    await env.IMAGES.delete(thumbKey ? [key, thumbKey] : [key]);
    throw error;
  }
  return c.json({ id }, 201);
});

images.get("/", async (c) => c.json(await listImages(c.get("userId"), c.req.query())));

// Values the filter panel offers, with how many charts use each
images.get("/facets", async (c) => {
  const facet = (column: string, collate = "") =>
    env.DB.prepare(
      `SELECT ${column} AS value, COUNT(*) AS count FROM images
       WHERE user_id = ? AND deleted_at IS NULL AND ${column} IS NOT NULL
       GROUP BY ${column}${collate} ORDER BY count DESC`,
    ).bind(c.get("userId"));
  const [symbols, timeframes] = await env.DB.batch([
    facet("symbol", " COLLATE NOCASE"),
    facet("timeframe"),
  ]);
  const secondsOf = (label: string) => parseTimeframe(label) ?? Infinity;
  const shortestFirst = (timeframes.results as { value: string; count: number }[]).toSorted(
    (a, b) => secondsOf(a.value) - secondsOf(b.value) || a.value.localeCompare(b.value),
  );
  return c.json({ symbols: symbols.results, timeframes: shortestFirst });
});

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
  for (const [field, parse] of [
    ["title", (v: unknown) => cleanText(v, 200)],
    ["symbol", ticker],
  ] as const) {
    if (field in body) {
      sets.push(`${field} = ?`);
      args.push(parse(body[field]));
    }
  }
  if ("timeframe" in body) {
    const label = cleanText(body.timeframe, 10);
    const normalized = label === null ? null : normalizeTimeframe(label) || null;
    if (label !== null && normalized === null) return c.json({ error: "Unrecognized timeframe" }, 400);
    sets.push("timeframe = ?");
    args.push(normalized);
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
        `DELETE FROM setup_tags WHERE image_id = ? AND setup_id NOT IN (${placeholders(setupIds.length)})`,
      ).bind(id, ...setupIds),
      ...setupIds.map((setupId) =>
        env.DB.prepare("INSERT OR IGNORE INTO setup_tags (image_id, setup_id) VALUES (?, ?)").bind(
          id,
          setupId,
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

const serveImage = (thumb: boolean) => async (c: Context<UserEnv>) => {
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
  const object = (thumb && (await env.IMAGES.get(`${key}.thumb`))) || (await env.IMAGES.get(key));
  if (!object) return c.notFound();
  return new Response(object.body, {
    headers: {
      ...headers,
      "Content-Type": object.httpMetadata?.contentType ?? "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
    },
  });
};

images.get("/:id/file", serveImage(false));
images.get("/:id/thumb", serveImage(true));

export default images;
