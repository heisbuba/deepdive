-- SHA-256 (hex) of the uploaded file
ALTER TABLE images ADD COLUMN content_hash TEXT;

CREATE INDEX idx_images_user_hash ON images (user_id, content_hash);

-- Lets the nightly backfill find unhashed charts; stays empty once they are all done.
CREATE INDEX idx_images_unhashed ON images (id) WHERE content_hash IS NULL;
