-- Art next to architecture (D-168). An image in a work has its work's domain, so a filter only
-- looks at the image; `roots.domain` is what new images of a folder start as.
ALTER TABLE roots ADD COLUMN domain TEXT NOT NULL DEFAULT 'architecture';
ALTER TABLE assets ADD COLUMN domain TEXT NOT NULL DEFAULT 'architecture';
ALTER TABLE projects ADD COLUMN domain TEXT NOT NULL DEFAULT 'architecture';
CREATE INDEX idx_assets_domain ON assets(domain);

-- What a museum label says of a work of art.
ALTER TABLE projects ADD COLUMN medium TEXT;
ALTER TABLE projects ADD COLUMN dimensions TEXT;
ALTER TABLE projects ADD COLUMN held_at TEXT;
ALTER TABLE projects ADD COLUMN held_at_fold TEXT;
CREATE INDEX idx_projects_held_at ON projects(held_at_fold);

-- The piece in the photo (D-169): JSON {"x","y","w","h"} of the oriented image, or NULL for the
-- whole photo. `crop_by_hand` with no crop means the user wants the whole photo.
ALTER TABLE assets ADD COLUMN crop TEXT;
ALTER TABLE assets ADD COLUMN crop_by_hand INTEGER NOT NULL DEFAULT 0;

-- A file Archilog brought in itself (D-172): the name it had on the card, the import folder it
-- belongs to (relative to the root), and the place Archilog gave it last. Only such a file is
-- ever renamed or moved, and only while it is still in that place: one the user moved is theirs.
ALTER TABLE files ADD COLUMN imported_name TEXT;
ALTER TABLE files ADD COLUMN import_base TEXT;
ALTER TABLE files ADD COLUMN filed_as TEXT;
CREATE INDEX idx_files_imported ON files(asset_id) WHERE imported_name IS NOT NULL;

-- What the user's own Claude made of an image (D-170). One row for each image that was asked
-- about; state of the app, not metadata, so it is not on the undo stack.
CREATE TABLE identifications (
  asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  source TEXT,
  result TEXT,
  error TEXT,
  model TEXT,
  requested_at TEXT NOT NULL,
  finished_at TEXT
) WITHOUT ROWID;
CREATE INDEX idx_identifications_status ON identifications(status, requested_at);

-- Works that were always art move over, with their images.
UPDATE projects SET domain = 'art'
WHERE kind IN ('sculpture', 'statue', 'painting', 'drawing', 'print', 'photograph', 'mural', 'artwork');
UPDATE assets SET domain = 'art'
WHERE id IN (SELECT ap.asset_id FROM asset_projects ap JOIN projects p ON p.id = ap.project_id WHERE p.domain = 'art');
