-- App tables: charts (images), setups, the chart-setup link, and per-user usage counters.

CREATE TABLE images (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  r2_key        TEXT NOT NULL,
  thumb_key     TEXT,
  filename      TEXT NOT NULL,
  mime          TEXT NOT NULL,
  size_bytes    INTEGER NOT NULL,
  width         INTEGER,
  height        INTEGER,
  title         TEXT,
  notes         TEXT NOT NULL DEFAULT '',
  symbol        TEXT,
  timeframe     TEXT,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  deleted_at    INTEGER,
  content_hash  TEXT
);

-- Library list, trash list, nightly purge, duplicate check
CREATE INDEX idx_images_user_created ON images (user_id, created_at DESC);
CREATE INDEX idx_images_user_deleted ON images (user_id, deleted_at);
CREATE INDEX idx_images_deleted ON images (deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX idx_images_user_hash ON images (user_id, content_hash);

CREATE TABLE setups (
  id       TEXT PRIMARY KEY,
  user_id  TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  name     TEXT NOT NULL COLLATE NOCASE,
  color    TEXT,
  UNIQUE (user_id, name)
);

CREATE TABLE setup_tags (
  image_id  TEXT NOT NULL REFERENCES images(id) ON DELETE CASCADE,
  setup_id  TEXT NOT NULL REFERENCES setups(id) ON DELETE CASCADE,
  PRIMARY KEY (image_id, setup_id)
);

CREATE INDEX idx_setup_tags_setup ON setup_tags (setup_id);

CREATE TABLE usage (
  user_id      TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  image_count  INTEGER NOT NULL DEFAULT 0,
  bytes        INTEGER NOT NULL DEFAULT 0
);
