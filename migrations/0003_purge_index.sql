-- Lets the nightly purge find expired trash without scanning every user's images.
CREATE INDEX IF NOT EXISTS idx_images_deleted ON images (deleted_at) WHERE deleted_at IS NOT NULL;
