import { env } from "cloudflare:workers";
import { buildFilter } from "./filter";
import { LIMITS } from "./limits";
import { setupsByImage } from "./setup-queries";

// Whole number from a query value, or 0 when it isn't a finite number
const wholeNumber = (value: unknown) => {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) ? number : 0;
};

export const listImages = async (userId: string, q: Record<string, string>) => {
  const { clause, args } = buildFilter(userId, q);

  const requestedLimit = wholeNumber(q.limit) || LIMITS.pageSize;
  const limit = Math.min(Math.max(requestedLimit, 1), LIMITS.maxPageSize);
  const offset = Math.max(wholeNumber(q.offset), 0);

  const [rows, count] = await Promise.all([
    env.DB.prepare(
      `SELECT i.id, i.filename, i.title, i.symbol, i.timeframe, i.regime_id, i.size_bytes, i.width, i.height, i.created_at
       FROM images i WHERE ${clause} ORDER BY i.created_at DESC, i.id LIMIT ? OFFSET ?`,
    )
      .bind(...args, limit, offset)
      .all<{ id: string }>(),
    // Appended pages skip the count; the client keeps the total from the first page
    offset
      ? null
      : env.DB.prepare(`SELECT COUNT(*) AS n FROM images i WHERE ${clause}`)
          .bind(...args)
          .first<{ n: number }>(),
  ]);

  const setupMap = await setupsByImage(rows.results.map((r) => r.id));
  return {
    images: rows.results.map((r) => ({ ...r, setups: setupMap.get(r.id) ?? [] })),
    total: count?.n ?? null,
  };
};
