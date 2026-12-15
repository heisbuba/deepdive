import { env } from "cloudflare:workers";
import { placeholders } from "./filter";
import { LIMITS } from "./limits";

type Setup = { id: string; name: string; color: string | null };

export const ownSetupIds = async (userId: string, ids: unknown): Promise<string[]> => {
  const list = Array.isArray(ids)
    ? ids.filter((i): i is string => typeof i === "string").slice(0, LIMITS.maxSetups)
    : [];
  if (!list.length) return [];
  const { results } = await env.DB.prepare(
    `SELECT id FROM setups WHERE user_id = ? AND id IN (${placeholders(list.length)})`,
  )
    .bind(userId, ...list)
    .all<{ id: string }>();
  return results.map((r) => r.id);
};

export const setupsByImage = async (ids: string[]) => {
  const map = new Map<string, Setup[]>();
  if (!ids.length) return map;
  const { results } = await env.DB.prepare(
    `SELECT link.image_id, setup.id, setup.name, setup.color FROM setup_tags link
     JOIN setups setup ON setup.id = link.setup_id
     WHERE link.image_id IN (${placeholders(ids.length)}) ORDER BY setup.name`,
  )
    .bind(...ids)
    .all<Setup & { image_id: string }>();
  for (const { image_id, ...setup } of results) {
    map.set(image_id, [...(map.get(image_id) ?? []), setup]);
  }
  return map;
};

export const getSetupsOverview = async (userId: string) => {
  const [setupRows, counts] = await env.DB.batch([
    env.DB.prepare(
      `SELECT setup.id, setup.name, setup.color,
         (SELECT COUNT(*) FROM setup_tags link JOIN images i ON i.id = link.image_id
          WHERE link.setup_id = setup.id AND i.deleted_at IS NULL) AS count
       FROM setups setup WHERE setup.user_id = ? ORDER BY setup.name`,
    ).bind(userId),
    env.DB.prepare(
      `SELECT COUNT(*) FILTER (WHERE deleted_at IS NULL) AS total,
         COUNT(*) FILTER (WHERE deleted_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM setup_tags WHERE image_id = images.id)) AS unassigned,
         COUNT(*) FILTER (WHERE deleted_at IS NOT NULL) AS trashed
       FROM images WHERE user_id = ?`,
    ).bind(userId),
  ]);
  return { setups: setupRows.results, ...(counts.results[0] as { total: number; unassigned: number; trashed: number }) };
};
