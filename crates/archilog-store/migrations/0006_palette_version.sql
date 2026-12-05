-- Which way of picking dominant colors made an image's palette (D-144). Rows from before are 1;
-- a palette older than archilog_core::color::PALETTE_VERSION is made again from the cached
-- thumbnail, in the background.
ALTER TABLE asset_colors ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
