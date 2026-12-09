import { env } from "cloudflare:workers";
import { LIMITS } from "./limits";

export const getUsage = async (userId: string) =>
  (await env.DB.prepare("SELECT image_count AS count, bytes FROM usage WHERE user_id = ?")
    .bind(userId)
    .first<{ count: number; bytes: number }>()) ?? { count: 0, bytes: 0 };

export const getUsageSummary = async (userId: string) => ({
  ...(await getUsage(userId)),
  maxImages: LIMITS.maxImages,
  maxBytes: LIMITS.maxTotalBytes,
  maxFileBytes: LIMITS.maxFileBytes,
  maxRequestFiles: LIMITS.maxRequestFiles,
  maxRequestBytes: LIMITS.maxRequestBytes,
});

// Signed delta, meant to run in the same batch as the image write it mirrors
export const adjustUsage = (userId: string, count: number, bytes: number) =>
  env.DB.prepare(
    `INSERT INTO usage (user_id, image_count, bytes) VALUES (?, MAX(?, 0), MAX(?, 0))
     ON CONFLICT (user_id) DO UPDATE
       SET image_count = MAX(image_count + ?, 0), bytes = MAX(bytes + ?, 0)`,
  ).bind(userId, count, bytes, count, bytes);
