import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { listImages } from "../lib/image-queries";
import { LIMITS } from "../lib/limits";
import { requireUser, type UserEnv } from "../lib/session";
import { listRegimes } from "../lib/regime-queries";
import { getSetupsOverview } from "../lib/setup-queries";
import { getUsageSummary } from "../lib/usage";

// More changed items than this and a device downloads the whole library instead
const MAX_CHANGES_PER_SYNC = 500;

type SetupSummary = { id: string; name: string; color: string | null };
type ChartRow = { id: string; regime_id: string | null };
type SetupLink = { image_id: string; setup_id: string };
type ChangeRow = { kind: string; item_id: string };

// Everything the library page needs on load, in one request
const library = new Hono<UserEnv>();
library.use("*", requireUser);

library.get("/", async (c) => {
  const userId = c.get("userId");
  const [{ setups, ...counts }, regimes, usage, list] = await Promise.all([
    getSetupsOverview(userId),
    listRegimes(userId),
    getUsageSummary(userId),
    listImages(userId, c.req.query()),
  ]);
  return c.json({ setups, regimes, counts, usage, ...list });
});

// The whole library in one response, for the copy the device keeps for offline use.
// Counts are worked out here from the rows already read, so no extra queries run.
library.get("/snapshot", async (c) => {
  const userId = c.get("userId");
  const [usage, [markerRows, setupRows, regimeRows, chartRows, linkRows, trashRows]] = await Promise.all([
    getUsageSummary(userId),
    env.DB.batch([
      // Read first, in the same batch, so nothing is missed between this and the data below
      env.DB.prepare("SELECT COALESCE(MAX(seq), 0) AS marker FROM changes WHERE user_id = ?").bind(userId),
      env.DB.prepare("SELECT id, name, color FROM setups WHERE user_id = ? ORDER BY name").bind(userId),
      env.DB.prepare("SELECT id, name, color FROM regimes WHERE user_id = ? ORDER BY name").bind(userId),
      env.DB.prepare(
        `SELECT id, filename, title, symbol, timeframe, chart_date, regime_id, notes, size_bytes, width, height, created_at, updated_at
         FROM images WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id`,
      ).bind(userId),
      env.DB.prepare(
        `SELECT link.image_id, link.setup_id FROM setup_tags link
         JOIN images i ON i.id = link.image_id
         WHERE i.user_id = ?`,
      ).bind(userId),
      env.DB.prepare(
        `SELECT id, filename, title, symbol, timeframe, chart_date, regime_id, notes, size_bytes, width, height, created_at, updated_at, deleted_at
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
    marker: (markerRows.results[0] as { marker: number }).marker,
    overview: {
      setups: setups.map((setup) => ({ ...setup, count: chartsPerSetup.get(setup.id) ?? 0 })),
      regimes: (regimeRows.results as SetupSummary[]).map((regime) => ({
        ...regime,
        count: charts.filter((chart) => chart.regime_id === regime.id).length,
      })),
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

// What changed since a device last looked: the current state of just those charts and setups
library.get("/changes", async (c) => {
  const userId = c.get("userId");
  const since = Number(c.req.query("since"));
  if (!Number.isInteger(since) || since < 0) return c.json({ reset: true });

  const [markerRows, changeRows] = await env.DB.batch([
    env.DB.prepare("SELECT COALESCE(MAX(seq), 0) AS marker FROM changes WHERE user_id = ?").bind(userId),
    env.DB.prepare(
      "SELECT kind, item_id FROM changes WHERE user_id = ? AND seq > ? GROUP BY kind, item_id LIMIT ?",
    ).bind(userId, since, MAX_CHANGES_PER_SYNC + 1),
  ]);
  const marker = (markerRows.results[0] as { marker: number }).marker;
  const changes = changeRows.results as ChangeRow[];

  c.header("Cache-Control", "private, no-store");
  if (since > marker || changes.length > MAX_CHANGES_PER_SYNC) return c.json({ reset: true });
  if (!changes.length) return c.json({ reset: false, marker, charts: [], removedChartIds: [] });

  const changedChartIds = changes.filter((change) => change.kind === "chart").map((change) => change.item_id);
  const setupsChanged = changes.some((change) => change.kind === "setup");
  const regimesChanged = changes.some((change) => change.kind === "regime");
  const chartIdsJson = JSON.stringify(changedChartIds);

  const [usage, [chartRows, linkRows, setupRows, regimeRows]] = await Promise.all([
    getUsageSummary(userId),
    env.DB.batch([
      env.DB.prepare(
        `SELECT id, filename, title, symbol, timeframe, chart_date, regime_id, notes, size_bytes, width, height, created_at, updated_at, deleted_at
         FROM images WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))`,
      ).bind(userId, chartIdsJson),
      env.DB.prepare(
        "SELECT image_id, setup_id FROM setup_tags WHERE image_id IN (SELECT value FROM json_each(?))",
      ).bind(chartIdsJson),
      env.DB.prepare(
        setupsChanged
          ? "SELECT id, name, color FROM setups WHERE user_id = ? ORDER BY name"
          : "SELECT id, name, color FROM setups WHERE 0 AND user_id = ?",
      ).bind(userId),
      env.DB.prepare(
        `SELECT id, name, color FROM regimes WHERE ${regimesChanged ? "" : "0 AND "}user_id = ?`,
      ).bind(userId),
    ]),
  ]);

  const setupIdsByChart = new Map<string, string[]>();
  for (const { image_id, setup_id } of linkRows.results as SetupLink[]) {
    setupIdsByChart.set(image_id, [...(setupIdsByChart.get(image_id) ?? []), setup_id]);
  }
  const charts = (chartRows.results as ChartRow[]).map((chart) => ({
    ...chart,
    setupIds: setupIdsByChart.get(chart.id) ?? [],
  }));
  const foundIds = new Set(charts.map((chart) => chart.id));

  return c.json({
    reset: false,
    marker,
    usage,
    charts,
    removedChartIds: changedChartIds.filter((id) => !foundIds.has(id)),
    // Only sent when a setup changed; otherwise the device keeps the setups it has
    setups: setupsChanged ? setupRows.results : undefined,
    regimes: regimesChanged ? regimeRows.results : undefined,
  });
});

export default library;
