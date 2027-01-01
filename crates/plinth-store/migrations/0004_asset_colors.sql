-- The plain words for an image's colors and tone (" gray red dark cool "), derived from
-- assets.dominant_colors for `color:` and `tone:` (D-141). Derived data: kept apart from
-- the image's own row so filling it is not an edit (no undo capture, no change_seq), and
-- rebuilt on open for any image that has colors but no row here.
CREATE TABLE asset_colors (
  asset_id TEXT PRIMARY KEY NOT NULL REFERENCES assets (id) ON DELETE CASCADE,
  words TEXT NOT NULL
) WITHOUT ROWID;
