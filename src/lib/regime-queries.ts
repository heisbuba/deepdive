import { env } from "cloudflare:workers";

const STARTERS = [
  ["Bullish", "#0ecb81"],
  ["Bearish", "#f6465d"],
  ["Sideways", "#f59e0b"],
];

// Every new account starts with these; they can be renamed or deleted like any other regime
export const seedRegimes = (userId: string) =>
  env.DB.batch(
    STARTERS.map(([name, color]) =>
      env.DB.prepare("INSERT OR IGNORE INTO regimes (id, user_id, name, color) VALUES (?, ?, ?, ?)").bind(
        crypto.randomUUID(),
        userId,
        name,
        color,
      ),
    ),
  );

export const listRegimes = async (userId: string) =>
  (
    await env.DB.prepare(
      `SELECT r.id, r.name, r.color,
         (SELECT COUNT(*) FROM images i WHERE i.regime_id = r.id AND i.deleted_at IS NULL) AS count
       FROM regimes r WHERE r.user_id = ? ORDER BY r.name`,
    )
      .bind(userId)
      .all()
  ).results;
