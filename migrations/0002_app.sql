-- App tables: charts (images), setups, the chart-setup link, per-user usage counters, and the change log.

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
-- Nightly hash backfill: finds charts still without a hash without scanning the table
CREATE INDEX idx_images_unhashed ON images (id) WHERE content_hash IS NULL;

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

-- Change log: one row each time a chart or setup changes, written by the triggers below.
-- Devices ask "what changed since sequence N?" instead of downloading the whole library again.
-- user_id has no foreign key on purpose: the log is only read per user, and the delete triggers
-- skip logging when the owner is already gone (account deletion).
CREATE TABLE changes (
  seq         INTEGER PRIMARY KEY,
  user_id     TEXT NOT NULL,
  kind        TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  changed_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX idx_changes_user_seq ON changes (user_id, seq);

-- Charts: added, edited, moved to or restored from the trash, deleted for good.
-- Only columns the app shows are listed, so the nightly content_hash backfill logs nothing.
-- If a shown column is added to images, add it here too.
CREATE TRIGGER images_logged_insert AFTER INSERT ON images
BEGIN
  INSERT INTO changes (user_id, kind, item_id) VALUES (NEW.user_id, 'chart', NEW.id);
END;

CREATE TRIGGER images_logged_update AFTER UPDATE OF title, symbol, timeframe, notes, deleted_at, updated_at ON images
BEGIN
  INSERT INTO changes (user_id, kind, item_id) VALUES (NEW.user_id, 'chart', NEW.id);
END;

CREATE TRIGGER images_logged_delete AFTER DELETE ON images
WHEN EXISTS (SELECT 1 FROM "user" WHERE id = OLD.user_id)
BEGIN
  INSERT INTO changes (user_id, kind, item_id) VALUES (OLD.user_id, 'chart', OLD.id);
END;

-- A chart's setups changed. Nothing is logged when the chart is already gone, or when the tag
-- disappeared because its setup was deleted (devices drop the setup from every chart themselves).
CREATE TRIGGER setup_tags_logged_insert AFTER INSERT ON setup_tags
BEGIN
  INSERT INTO changes (user_id, kind, item_id)
  SELECT user_id, 'chart', id FROM images WHERE id = NEW.image_id;
END;

CREATE TRIGGER setup_tags_logged_delete AFTER DELETE ON setup_tags
WHEN EXISTS (SELECT 1 FROM setups WHERE id = OLD.setup_id)
BEGIN
  INSERT INTO changes (user_id, kind, item_id)
  SELECT user_id, 'chart', id FROM images WHERE id = OLD.image_id;
END;

-- Setups: created, renamed or recolored, deleted
CREATE TRIGGER setups_logged_insert AFTER INSERT ON setups
BEGIN
  INSERT INTO changes (user_id, kind, item_id) VALUES (NEW.user_id, 'setup', NEW.id);
END;

CREATE TRIGGER setups_logged_update AFTER UPDATE ON setups
BEGIN
  INSERT INTO changes (user_id, kind, item_id) VALUES (NEW.user_id, 'setup', NEW.id);
END;

CREATE TRIGGER setups_logged_delete AFTER DELETE ON setups
WHEN EXISTS (SELECT 1 FROM "user" WHERE id = OLD.user_id)
BEGIN
  INSERT INTO changes (user_id, kind, item_id) VALUES (OLD.user_id, 'setup', OLD.id);
END;
