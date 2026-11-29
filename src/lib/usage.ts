import { env } from "cloudflare:workers";

export const getUsage = (userId: string) =>
  env.DB.prepare(
    "SELECT COUNT(*) AS count, COALESCE(SUM(size_bytes), 0) AS bytes FROM images WHERE user_id = ?",
  )
    .bind(userId)
    .first<{ count: number; bytes: number }>()
    .then((r) => r!);
