import { normalizeTimeframe } from "../../public/js/chart-fields.js";

export const placeholders = (count: number) => Array(count).fill("?").join(",");

const csv = (value?: string) =>
  [...new Set(value?.split(",").map((part) => part.trim()).filter(Boolean))].slice(0, 20);

// "YYYY-MM-DD" as unix seconds at local midnight, given the browser's Date.getTimezoneOffset()
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayStart = (day: string | undefined, offsetMinutes: number) => {
  const seconds = DAY.test(day ?? "") ? Date.parse(`${day}T00:00:00Z`) / 1000 : NaN;
  return Number.isFinite(seconds) ? seconds + offsetMinutes * 60 : null;
};

// Up to four lowercase words from the search box; the app's saved copy uses the same rule
const searchWords = (term?: string) =>
  [...new Set(term?.toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 4).map((word) => word.slice(0, 50));

const inList = (column: string, values: string[]) =>
  `${column} IN (${placeholders(values.length)})`;

// WHERE clause (alias `i` for images) shared by the chart list and the bulk actions
export const buildFilter = (userId: string, q: Record<string, string>) => {
  const where = ["i.user_id = ?", "i.deleted_at IS NULL"];
  const args: unknown[] = [userId];

  const setupIds = csv(q.setup);
  if (setupIds[0] === "none") {
    where.push("NOT EXISTS (SELECT 1 FROM setup_tags WHERE image_id = i.id)");
  } else if (setupIds.length) {
    const tagged = `FROM setup_tags WHERE image_id = i.id AND ${inList("setup_id", setupIds)}`;
    const matchAll = q.match === "all";
    where.push(matchAll ? `(SELECT COUNT(*) ${tagged}) = ?` : `EXISTS (SELECT 1 ${tagged})`);
    args.push(...setupIds, ...(matchAll ? [setupIds.length] : []));
  }

  // Regime ids; "none" is charts without one
  const regimeIds = csv(q.regime);
  if (regimeIds.length) {
    where.push(inList("COALESCE(i.regime_id, 'none')", regimeIds));
    args.push(...regimeIds);
  }

  const symbols = csv(q.symbol);
  if (symbols.length) {
    where.push(inList("i.symbol COLLATE NOCASE", symbols));
    args.push(...symbols);
  }
  // "4H" in a link matches charts saved as "4h"; labels that cannot be read are matched as typed
  const timeframes = csv(q.timeframe).map((label) => normalizeTimeframe(label) || label);
  if (timeframes.length) {
    where.push(inList("i.timeframe", timeframes));
    args.push(...timeframes);
  }

  const offset = Math.max(-840, Math.min(840, Math.trunc(Number(q.tz)) || 0));
  // A chart with a chart date is compared by that day, any other by when it was added
  const from = dayStart(q.from, offset);
  const to = dayStart(q.to, offset);
  if (from !== null) {
    where.push("(CASE WHEN i.chart_date IS NOT NULL THEN i.chart_date >= ? ELSE i.created_at >= ? END)");
    args.push(q.from, from);
  }
  if (to !== null) {
    where.push("(CASE WHEN i.chart_date IS NOT NULL THEN i.chart_date <= ? ELSE i.created_at < ? END)");
    args.push(q.to, to + 86400);
  }

  // Every word must appear in the title, notes, ticker, file name or a setup name
  for (const word of searchWords(q.q)) {
    where.push(
      `(instr(lower(i.title), ?) > 0 OR instr(lower(i.notes), ?) > 0 OR instr(lower(i.symbol), ?) > 0
        OR instr(lower(i.filename), ?) > 0
        OR EXISTS (SELECT 1 FROM setup_tags link JOIN setups setup ON setup.id = link.setup_id
                   WHERE link.image_id = i.id AND instr(lower(setup.name), ?) > 0))`,
    );
    args.push(word, word, word, word, word);
  }
  return { clause: where.join(" AND "), args };
};
