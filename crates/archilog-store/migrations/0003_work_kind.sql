-- A work is not always a building: it can be a folly, an installation, a sculpture, or anything
-- else. Free text, lowercase (see archilog_core::model::work_kind).
ALTER TABLE projects ADD COLUMN kind TEXT NOT NULL DEFAULT 'building';
CREATE INDEX projects_kind ON projects (kind);
