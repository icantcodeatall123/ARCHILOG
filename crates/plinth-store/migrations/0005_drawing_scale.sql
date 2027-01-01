-- A drawing's scale for measuring on it (D-142): JSON {"px", "meters", "unit"}, or NULL. Set by
-- the user, so it is the image's own data (captured for undo, carried by the export).
ALTER TABLE assets ADD COLUMN drawing_scale TEXT;
