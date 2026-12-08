-- Colors are set by hand, as tags of the Color facet (D-146). The palettes and words picked from
-- the pixels (D-141, D-144) are cleared, and the table of words goes.
--
-- The update and change-tracking triggers on assets are dropped first so that clearing a column
-- nothing reads any more is neither an edit to undo nor a change to sync; the store installs
-- every trigger again as soon as the migrations have run (triggers::install).
DROP TRIGGER IF EXISTS cap_u_assets;
DROP TRIGGER IF EXISTS cs_u_assets;
UPDATE assets SET dominant_colors = '[]' WHERE dominant_colors <> '[]';
DROP TABLE IF EXISTS asset_colors;
