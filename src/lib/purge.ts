import { env } from "cloudflare:workers";
import { LIMITS } from "./limits";

const BATCH = 90;

type Row = { id: string; r2_key: string; thumb_key: string | null };

export async function purge(where: string, args: unknown[]): Promise<number> {
  let total = 0;
  for (;;) {
    const { results } = await env.DB.prepare(
      `SELECT id, r2_key, thumb_key FROM images WHERE ${where} LIMIT ${BATCH}`,
    )
      .bind(...args)
      .all<Row>();
    if (!results.length) return total;
    await env.IMAGES.delete(
      results.flatMap((r) => (r.thumb_key ? [r.r2_key, r.thumb_key] : [r.r2_key])),
    );
    await env.DB.prepare(`DELETE FROM images WHERE id IN (${results.map(() => "?").join(",")})`)
      .bind(...results.map((r) => r.id))
      .run();
    total += results.length;
  }
}

export const purgeExpired = () =>
  purge("deleted_at IS NOT NULL AND deleted_at < unixepoch() - ?", [LIMITS.trashDays * 86400]);
