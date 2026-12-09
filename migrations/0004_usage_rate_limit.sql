CREATE TABLE IF NOT EXISTS usage (
  user_id     TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  image_count INTEGER NOT NULL DEFAULT 0,
  bytes       INTEGER NOT NULL DEFAULT 0
);

-- Better Auth rate-limit storage
CREATE TABLE IF NOT EXISTS rateLimit (
  id          TEXT PRIMARY KEY,
  key         TEXT NOT NULL UNIQUE,
  count       INTEGER NOT NULL,
  lastRequest INTEGER NOT NULL
);

-- Counters for existing images
INSERT INTO usage (user_id, image_count, bytes)
SELECT user_id, COUNT(*), SUM(size_bytes) FROM images WHERE true GROUP BY user_id
ON CONFLICT (user_id) DO NOTHING;
