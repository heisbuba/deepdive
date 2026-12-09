import { env } from "cloudflare:workers";
import { buildFilter } from "./filter";
import { LIMITS } from "./limits";
import { setupsByImage } from "./setup-queries";

export const listImages = async (userId: string, q: Record<string, string>) => {
  const { clause, args } = buildFilter(userId, q);

  const limit = Math.min(Number(q.limit) || LIMITS.pageSize, LIMITS.maxPageSize);
  const offset = Math.max(Number(q.offset) || 0, 0);

  const [rows, count] = await Promise.all([
    env.DB.prepare(
      `SELECT i.id, i.filename, i.title, i.symbol, i.timeframe, i.size_bytes, i.width, i.height, i.created_at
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
