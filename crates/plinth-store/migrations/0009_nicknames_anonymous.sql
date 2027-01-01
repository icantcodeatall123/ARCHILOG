-- A work's nickname (D-153): when a work has one, `name` is the nickname (shown everywhere) and
-- `official_name` keeps its full name, which search still finds.
ALTER TABLE projects ADD COLUMN official_name TEXT;

-- An image of no named work (D-154): a building with no name or maker worth logging, kept for a
-- feature it shows. Set by hand; it has no work, and is grouped as Anonymous.
ALTER TABLE assets ADD COLUMN anonymous INTEGER NOT NULL DEFAULT 0;
