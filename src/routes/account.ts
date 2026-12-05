import { env } from "cloudflare:workers";
import { Zip, ZipPassThrough } from "fflate";
import { Hono } from "hono";
import { LIMITS } from "../lib/limits";
import { auth } from "../auth";
import { forwardCookies, requireUser, type UserEnv } from "../lib/session";
import { getUsage } from "../lib/usage";

const account = new Hono<UserEnv>();
account.use("*", requireUser);

const safeName = (name: string) => name.replace(/[^\w.-]+/g, "_").slice(0, 100) || "chart";

account.get("/usage", async (c) =>
  c.json({
    ...(await getUsage(c.get("userId"))),
    maxImages: LIMITS.maxImages,
    maxBytes: LIMITS.maxTotalBytes,
    maxFileBytes: LIMITS.maxFileBytes,
  }),
);

account.patch("/profile", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
  if (!name) return c.json({ error: "name required" }, 400);
  const { headers } = await auth.api.updateUser({
    headers: c.req.raw.headers,
    body: { name },
    returnHeaders: true,
  });
  forwardCookies(c, headers);
  return c.json({ ok: true });
});

account.post("/sign-out-all", async (c) => {
  const { headers } = await auth.api.signOut({ headers: c.req.raw.headers, returnHeaders: true });
  await env.DB.prepare("DELETE FROM session WHERE userId = ?").bind(c.get("userId")).run();
  forwardCookies(c, headers);
  return c.body(null, 204);
});

type ChartRow = {
  r2_key: string;
  filename: string;
  title: string | null;
  symbol: string | null;
  timeframe: string | null;
  notes: string;
  width: number | null;
  height: number | null;
  created_at: number;
};

account.get("/export", async (c) => {
  const userId = c.get("userId");
  const { results: rows } = await env.DB.prepare(
    `SELECT id, r2_key, filename, title, symbol, timeframe, notes, width, height, created_at
     FROM images WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at`,
  )
    .bind(userId)
    .all<ChartRow & { id: string }>();
  const { results: links } = await env.DB.prepare(
    `SELECT it.image_id, t.name FROM image_tags it JOIN tags t ON t.id = it.tag_id WHERE t.user_id = ?`,
  )
    .bind(userId)
    .all<{ image_id: string; name: string }>();
  const { results: setups } = await env.DB.prepare(
    "SELECT name FROM tags WHERE user_id = ? ORDER BY name",
  )
    .bind(userId)
    .all<{ name: string }>();

  const setupMap = new Map<string, string[]>();
  for (const l of links) setupMap.set(l.image_id, [...(setupMap.get(l.image_id) ?? []), l.name]);
  const files = rows.map(
    (r, i) => `charts/${String(i + 1).padStart(3, "0")}-${safeName(r.filename)}`,
  );

  const { readable, writable } = new TransformStream<Uint8Array>();
  const writer = writable.getWriter();
  const zip = new Zip((err, chunk, final) => {
    if (err) return void writer.abort(err);
    writer.write(chunk);
    if (final) writer.close();
  });

  const job = (async () => {
    const data = new ZipPassThrough("data.json");
    zip.add(data);
    data.push(
      new TextEncoder().encode(
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            setups: setups.map((s) => s.name),
            charts: rows.map((r, i) => ({
              file: files[i],
              title: r.title,
              symbol: r.symbol,
              timeframe: r.timeframe,
              notes: r.notes,
              setups: setupMap.get(r.id) ?? [],
              width: r.width,
              height: r.height,
              uploadedAt: new Date(r.created_at * 1000).toISOString(),
            })),
          },
          null,
          2,
        ),
      ),
      true,
    );
    for (const [i, r] of rows.entries()) {
      const obj = await env.IMAGES.get(r.r2_key);
      if (!obj) continue;
      const file = new ZipPassThrough(files[i]);
      zip.add(file);
      const reader = obj.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        await writer.ready;
        file.push(value, false);
      }
      file.push(new Uint8Array(0), true);
    }
    zip.end();
  })().catch((e) => writer.abort(e));
  c.executionCtx.waitUntil(job);

  return new Response(readable, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="deepdive-userdata-export.zip"',
      "Cache-Control": "no-store",
    },
  });
});

account.delete("/", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  if (body.confirm !== "DELETE") return c.json({ error: "confirmation required" }, 400);
  const userId = c.get("userId");
  let cursor: string | undefined;
  do {
    const page = await env.IMAGES.list({ prefix: `${userId}/`, cursor, limit: 1000 });
    if (page.objects.length) await env.IMAGES.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  await env.DB.prepare('DELETE FROM "user" WHERE id = ?').bind(userId).run();
  const { headers } = await auth.api.signOut({ headers: c.req.raw.headers, returnHeaders: true });
  forwardCookies(c, headers);
  return c.body(null, 204);
});

export default account;
