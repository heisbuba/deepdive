import { env } from "cloudflare:workers";
import { LIMITS } from "./limits";
import { adjustUsage } from "./usage";

const BATCH = 90;

type ImageRow = { id: string; user_id: string; r2_key: string; thumb_key: string | null; size_bytes: number };

export async function purge(where: string, args: unknown[]): Promise<number> {
  let total = 0;
  for (;;) {
    const { results } = await env.DB.prepare(
      `SELECT id, user_id, r2_key, thumb_key, size_bytes FROM images WHERE ${where} LIMIT ${BATCH}`,
    )
      .bind(...args)
      .all<ImageRow>();
    if (!results.length) return total;
    await env.IMAGES.delete(
      results.flatMap((row) => (row.thumb_key ? [row.r2_key, row.thumb_key] : [row.r2_key])),
    );
    const freed = new Map<string, { count: number; bytes: number }>();
    for (const { user_id, size_bytes } of results) {
      const { count, bytes } = freed.get(user_id) ?? { count: 0, bytes: 0 };
      freed.set(user_id, { count: count + 1, bytes: bytes + size_bytes });
    }
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM images WHERE id IN (${results.map(() => "?").join(",")})`).bind(
        ...results.map((row) => row.id),
      ),
      ...[...freed].map(([userId, { count, bytes }]) => adjustUsage(userId, -count, -bytes)),
    ]);
    total += results.length;
  }
}

export const purgeExpired = () =>
  purge("deleted_at IS NOT NULL AND deleted_at < unixepoch() - ?", [LIMITS.trashDays * 86400]);

const CHANGE_LOG_DAYS = 60;

// Each user's newest entry stays, so a device's marker never ends up ahead of the server's
export const pruneChangeLog = () =>
  env.DB.prepare(
    `DELETE FROM changes WHERE changed_at < unixepoch() - ?
     AND seq NOT IN (SELECT MAX(seq) FROM changes GROUP BY user_id)`,
  )
    .bind(CHANGE_LOG_DAYS * 86400)
    .run();
