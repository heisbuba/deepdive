import { env } from "cloudflare:workers";
import { Zip, ZipPassThrough } from "fflate";
import { Hono } from "hono";
import { auth } from "../auth";
import { LIMITS } from "../lib/limits";
import { forwardCookies, requireUser, type UserEnv } from "../lib/session";
import { setupsByImage } from "../lib/setup-queries";
import { getUsageSummary } from "../lib/usage";

const account = new Hono<UserEnv>();
account.use("*", requireUser);

const safeName = (name: string) => name.replace(/[^\w.-]+/g, "_").slice(0, 100) || "chart";

account.get("/usage", async (c) => c.json(await getUsageSummary(c.get("userId"))));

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

// Exports come in parts so a single request never exceeds the Worker's subrequest limit
const countCharts = async (userId: string) =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM images WHERE user_id = ? AND deleted_at IS NULL")
    .bind(userId)
    .first<{ n: number }>())!.n;
const partsFor = (charts: number) => Math.max(1, Math.ceil(charts / LIMITS.exportPartSize));

account.get("/export/info", async (c) => {
  const charts = await countCharts(c.get("userId"));
  return c.json({ charts, partSize: LIMITS.exportPartSize, parts: partsFor(charts) });
});

account.get("/export", async (c) => {
  const userId = c.get("userId");
  const part = Math.floor(Number(c.req.query("part"))) || 1;
  const offset = (part - 1) * LIMITS.exportPartSize;
  const [charts, { results: rows }, { results: setups }] = await Promise.all([
    countCharts(userId),
    env.DB.prepare(
      `SELECT id, r2_key, filename, title, symbol, timeframe, notes, width, height, created_at
       FROM images WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at, id LIMIT ? OFFSET ?`,
    )
      .bind(userId, LIMITS.exportPartSize, offset)
      .all<ChartRow & { id: string }>(),
    env.DB.prepare("SELECT name FROM tags WHERE user_id = ? ORDER BY name")
      .bind(userId)
      .all<{ name: string }>(),
  ]);
  const parts = partsFor(charts);
  if (part < 1 || part > parts) return c.json({ error: "no such part" }, 404);
  const setupMap = await setupsByImage(rows.map((r) => r.id));

  const { readable, writable } = new TransformStream<Uint8Array>();
  const writer = writable.getWriter();
  const zip = new Zip((err, chunk, final) => {
    if (err) return void writer.abort(err);
    writer.write(chunk);
    if (final) writer.close();
  });

  const job = (async () => {
    const exported = [];
    for (const [i, r] of rows.entries()) {
      const obj = await env.IMAGES.get(r.r2_key);
      if (!obj) continue;
      const file = `charts/${String(offset + i + 1).padStart(4, "0")}-${safeName(r.filename)}`;
      const entry = new ZipPassThrough(file);
      zip.add(entry);
      const reader = obj.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        await writer.ready;
        entry.push(value, false);
      }
      entry.push(new Uint8Array(0), true);
      exported.push({
        file,
        title: r.title,
        symbol: r.symbol,
        timeframe: r.timeframe,
        notes: r.notes,
        setups: (setupMap.get(r.id) ?? []).map((setup) => setup.name),
        width: r.width,
        height: r.height,
        uploadedAt: new Date(r.created_at * 1000).toISOString(),
      });
    }
    // Written last, so it lists only the charts that made it into this part
    const data = new ZipPassThrough(`data-part-${String(part).padStart(2, "0")}.json`);
    zip.add(data);
    data.push(
      new TextEncoder().encode(
        JSON.stringify(
          { exportedAt: new Date().toISOString(), part, parts, setups: setups.map((s) => s.name), charts: exported },
          null,
          2,
        ),
      ),
      true,
    );
    zip.end();
  })().catch((e) => writer.abort(e));
  c.executionCtx.waitUntil(job);

  const filename = parts > 1 ? `deepdive-export-part-${part}-of-${parts}.zip` : "deepdive-userdata-export.zip";
  return new Response(readable, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${filename}"`,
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
