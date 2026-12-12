import { env } from "cloudflare:workers";

const KEEP_DAYS = 60;

// Removes old log entries. The newest entry always stays, so sequence numbers never start over.
export const pruneChangeLog = () =>
  env.DB.prepare(
    "DELETE FROM changes WHERE changed_at < unixepoch() - ? AND seq < (SELECT MAX(seq) FROM changes)",
  )
    .bind(KEEP_DAYS * 86400)
    .run();
