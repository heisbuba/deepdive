import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { listImages } from "../lib/image-queries";
import { LIMITS } from "../lib/limits";
import { requireUser, type UserEnv } from "../lib/session";
import { getSetupsOverview } from "../lib/setup-queries";
import { getUsageSummary } from "../lib/usage";

type SetupSummary = { id: string; name: string; color: string | null };
type ChartRow = { id: string };
type SetupLink = { image_id: string; setup_id: string };

// Everything the library page needs on load, in one request
const library = new Hono<UserEnv>();
library.use("*", requireUser);

library.get("/", async (c) => {
  const userId = c.get("userId");
  const [{ setups, ...counts }, usage, list] = await Promise.all([
    getSetupsOverview(userId),
    getUsageSummary(userId),
    listImages(userId, c.req.query()),
  ]);
  return c.json({ setups, counts, usage, ...list });
});

// The whole library in one response, for the copy the device keeps for offline use.
// Counts are worked out here from the rows already read, so no extra queries run.
library.get("/snapshot", async (c) => {
  const userId = c.get("userId");
  const [usage, [setupRows, chartRows, linkRows, trashRows]] = await Promise.all([
    getUsageSummary(userId),
    env.DB.batch([
      env.DB.prepare("SELECT id, name, color FROM setups WHERE user_id = ? ORDER BY name").bind(userId),
      env.DB.prepare(
        `SELECT id, filename, title, symbol, timeframe, notes, size_bytes, width, height, created_at, updated_at
         FROM images WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id`,
      ).bind(userId),
      env.DB.prepare(
        `SELECT link.image_id, link.setup_id FROM setup_tags link
         JOIN images i ON i.id = link.image_id
         WHERE i.user_id = ?`,
      ).bind(userId),
      env.DB.prepare(
        `SELECT id, filename, title, symbol, timeframe, notes, size_bytes, width, height, created_at, updated_at, deleted_at
         FROM images WHERE user_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC`,
      ).bind(userId),
    ]),
  ]);

  const setups = setupRows.results as SetupSummary[];
  const charts = chartRows.results as ChartRow[];
  const activeChartIds = new Set(charts.map((chart) => chart.id));
  const setupOrder = new Map(setups.map((setup, position) => [setup.id, position]));
  const setupsByChart = new Map<string, SetupSummary[]>();
  const chartsPerSetup = new Map<string, number>();

  for (const { image_id, setup_id } of linkRows.results as SetupLink[]) {
    const setup = setups[setupOrder.get(setup_id) ?? -1];
    if (!setup) continue;
    setupsByChart.set(image_id, [...(setupsByChart.get(image_id) ?? []), setup]);
    if (activeChartIds.has(image_id)) chartsPerSetup.set(setup_id, (chartsPerSetup.get(setup_id) ?? 0) + 1);
  }
  for (const chartSetups of setupsByChart.values()) {
    chartSetups.sort((a, b) => setupOrder.get(a.id)! - setupOrder.get(b.id)!);
  }

  c.header("Cache-Control", "private, no-store");
  return c.json({
    overview: {
      setups: setups.map((setup) => ({ ...setup, count: chartsPerSetup.get(setup.id) ?? 0 })),
      total: charts.length,
      unassigned: charts.filter((chart) => !setupsByChart.has(chart.id)).length,
      trashed: trashRows.results.length,
    },
    usage,
    images: charts.map((chart) => ({ ...chart, setups: setupsByChart.get(chart.id) ?? [] })),
    trash: {
      images: (trashRows.results as ChartRow[]).map((chart) => ({ ...chart, setups: setupsByChart.get(chart.id) ?? [] })),
      retentionDays: LIMITS.trashDays,
    },
  });
});

export default library;
