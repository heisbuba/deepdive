import { env } from "cloudflare:workers";
import { Zip, ZipPassThrough } from "fflate";
import { Hono } from "hono";
import { auth } from "../auth";
import { rateLimit } from "../lib/rate-limit";
import { forwardCookies, requireUser, type UserEnv } from "../lib/session";
import { getUsageSummary } from "../lib/usage";

const account = new Hono<UserEnv>();
account.use("*", requireUser);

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
  mime: string;
  title: string | null;
  symbol: string | null;
  timeframe: string | null;
  chart_date: string | null;
  regime: string | null;
  notes: string;
  width: number | null;
  height: number | null;
  created_at: number;
};

const EXTENSIONS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const slug = (text: string | null) => (text ?? "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");

// uid_title_ticker_timeframe_uploadDate.ext, skipping the parts a chart does not have
const exportFileName = (chart: ChartRow & { id: string }) => {
  const parts = [
    chart.id.replaceAll("-", "").slice(0, 12),
    chart.title?.slice(0, 60) ?? null,
    chart.symbol,
    chart.timeframe,
    new Date(chart.created_at * 1000).toISOString().slice(0, 10),
  ];
  return `${parts.map(slug).filter(Boolean).join("_")}.${EXTENSIONS[chart.mime] ?? "img"}`;
};

account.get("/export", rateLimit("EXPORT_LIMITER"), async (c) => {
  const userId = c.get("userId");
  const [{ results: rows }, { results: links }, { results: setups }] = await Promise.all([
    env.DB.prepare(
      `SELECT id, r2_key, filename, mime, title, symbol, timeframe, chart_date,
         (SELECT name FROM regimes WHERE id = images.regime_id) AS regime, notes, width, height, created_at
       FROM images WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at, id`,
    )
      .bind(userId)
      .all<ChartRow & { id: string }>(),
    env.DB.prepare(
      `SELECT link.image_id, setup.name FROM setup_tags link JOIN setups setup ON setup.id = link.setup_id WHERE setup.user_id = ?`,
    )
      .bind(userId)
      .all<{ image_id: string; name: string }>(),
    env.DB.prepare("SELECT name FROM setups WHERE user_id = ? ORDER BY name")
      .bind(userId)
      .all<{ name: string }>(),
  ]);

  const setupMap = new Map<string, string[]>();
  for (const link of links) setupMap.set(link.image_id, [...(setupMap.get(link.image_id) ?? []), link.name]);

  const { readable, writable } = new TransformStream<Uint8Array>();
  const writer = writable.getWriter();
  const zip = new Zip((error, chunk, final) => {
    if (error) return void writer.abort(error);
    writer.write(chunk);
    if (final) writer.close();
  });

  const job = (async () => {
    const exported = [];
    for (const chart of rows) {
      const object = await env.IMAGES.get(chart.r2_key);
      if (!object) continue;
      const file = `charts/${exportFileName(chart)}`;
      const entry = new ZipPassThrough(file);
      zip.add(entry);
      const reader = object.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        await writer.ready;
        entry.push(value, false);
      }
      entry.push(new Uint8Array(0), true);
      exported.push({
        file,
        originalFilename: chart.filename,
        title: chart.title,
        symbol: chart.symbol,
        timeframe: chart.timeframe,
        chartDate: chart.chart_date,
        regime: chart.regime,
        notes: chart.notes,
        setups: setupMap.get(chart.id) ?? [],
        width: chart.width,
        height: chart.height,
        uploadedAt: new Date(chart.created_at * 1000).toISOString(),
      });
    }
    // Written last, so it lists only the charts that made it into the ZIP
    const data = new ZipPassThrough("data.json");
    zip.add(data);
    data.push(
      new TextEncoder().encode(
        JSON.stringify(
          { exportedAt: new Date().toISOString(), setups: setups.map((setup) => setup.name), charts: exported },
          null,
          2,
        ),
      ),
      true,
    );
    zip.end();
  })().catch((error) => writer.abort(error));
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
    if (page.objects.length) await env.IMAGES.delete(page.objects.map((object) => object.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM "user" WHERE id = ?').bind(userId),
    env.DB.prepare("DELETE FROM changes WHERE user_id = ?").bind(userId),
  ]);
  const { headers } = await auth.api.signOut({ headers: c.req.raw.headers, returnHeaders: true });
  forwardCookies(c, headers);
  return c.body(null, 204);
});

export default account;
