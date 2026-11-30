-- Archilog library schema v1.
-- Conventions: ids are UUID v7 TEXT; timestamps are RFC 3339 UTC TEXT; booleans are INTEGER 0/1;
-- JSON arrays/objects are TEXT. Metadata tables carry change_seq (set by triggers, for future
-- sync); deletions of metadata rows write sync_tombstones (DECISIONS.md D-016).

CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

CREATE TABLE counters (
  name  TEXT PRIMARY KEY,
  value INTEGER NOT NULL
) STRICT;
INSERT INTO counters (name, value) VALUES ('change_seq', 0);

-- ---------------------------------------------------------------------------------------------
-- Roots and files (per device; not part of the metadata change feed)
-- ---------------------------------------------------------------------------------------------

CREATE TABLE roots (
  id              TEXT PRIMARY KEY,
  path            TEXT NOT NULL,
  path_lower      TEXT NOT NULL UNIQUE,
  volume_serial   INTEGER,
  label           TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'online',
  watch_mode      TEXT NOT NULL DEFAULT 'events',
  read_cloud_only INTEGER NOT NULL DEFAULT 0,
  exclusions      TEXT NOT NULL DEFAULT '[]',
  file_types      TEXT NOT NULL DEFAULT '[]',
  last_scan_at    TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
) STRICT;

CREATE TABLE assets (
  id              TEXT PRIMARY KEY,
  content_hash    TEXT NOT NULL UNIQUE,
  width           INTEGER NOT NULL DEFAULT 0,
  height          INTEGER NOT NULL DEFAULT 0,
  orientation     INTEGER NOT NULL DEFAULT 1,
  format          TEXT,
  taken_at        TEXT,
  camera          TEXT,
  lens            TEXT,
  gps_lat         REAL,
  gps_lon         REAL,
  phash           TEXT,
  dominant_colors TEXT NOT NULL DEFAULT '[]',
  xmp_keywords    TEXT NOT NULL DEFAULT '[]',
  title           TEXT,
  note            TEXT,
  favorite        INTEGER NOT NULL DEFAULT 0,
  source_url      TEXT,
  source_note     TEXT,
  license_note    TEXT,
  needs_review    INTEGER NOT NULL DEFAULT 0,
  sort_file_name  TEXT NOT NULL DEFAULT '',
  sort_folder     TEXT NOT NULL DEFAULT '',
  added_at        TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  change_seq      INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX assets_added ON assets (added_at);
CREATE INDEX assets_taken ON assets (taken_at);
CREATE INDEX assets_name ON assets (sort_file_name);
CREATE INDEX assets_phash ON assets (phash);

CREATE TABLE files (
  id             TEXT PRIMARY KEY,
  root_id        TEXT NOT NULL REFERENCES roots (id) ON DELETE CASCADE,
  rel_path       TEXT NOT NULL,
  rel_path_lower TEXT NOT NULL,
  size           INTEGER NOT NULL DEFAULT 0,
  mtime          INTEGER NOT NULL DEFAULT 0,
  win_file_id    TEXT,
  volume_serial  INTEGER,
  attributes     INTEGER NOT NULL DEFAULT 0,
  content_hash   TEXT,
  status         TEXT NOT NULL DEFAULT 'pending',
  error_text     TEXT,
  asset_id       TEXT REFERENCES assets (id) ON DELETE SET NULL,
  is_primary     INTEGER NOT NULL DEFAULT 0,
  first_seen_at  TEXT NOT NULL,
  last_seen_at   TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  UNIQUE (root_id, rel_path_lower)
) STRICT;
CREATE INDEX files_asset ON files (asset_id);
CREATE INDEX files_hash ON files (content_hash);
CREATE INDEX files_fileid ON files (volume_serial, win_file_id);
CREATE INDEX files_status ON files (status);

-- ---------------------------------------------------------------------------------------------
-- People and buildings
-- ---------------------------------------------------------------------------------------------

CREATE TABLE people (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  name_fold   TEXT NOT NULL,
  sort_name   TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'person',
  birth_year  INTEGER,
  death_year  INTEGER,
  country     TEXT,
  website     TEXT,
  note        TEXT,
  aliases     TEXT NOT NULL DEFAULT '[]',
  aliases_fold TEXT NOT NULL DEFAULT '',
  professions TEXT NOT NULL DEFAULT '[]',
  is_starter  INTEGER NOT NULL DEFAULT 0,
  seed_key    TEXT UNIQUE,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  change_seq  INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX people_fold ON people (name_fold);

CREATE TABLE firm_members (
  id         TEXT PRIMARY KEY,
  firm_id    TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  person_id  TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  from_year  INTEGER,
  to_year    INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  change_seq INTEGER NOT NULL DEFAULT 0,
  UNIQUE (firm_id, person_id)
) STRICT;

CREATE TABLE projects (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  name_fold     TEXT NOT NULL,
  aliases       TEXT NOT NULL DEFAULT '[]',
  aliases_fold  TEXT NOT NULL DEFAULT '',
  year_start    INTEGER,
  year_end      INTEGER,
  status        TEXT,
  city          TEXT,
  city_fold     TEXT,
  region        TEXT,
  country       TEXT,
  country_fold  TEXT,
  address       TEXT,
  lat           REAL,
  lon           REAL,
  website       TEXT,
  note          TEXT,
  hero_asset_id TEXT REFERENCES assets (id) ON DELETE SET NULL,
  is_starter    INTEGER NOT NULL DEFAULT 0,
  seed_key      TEXT UNIQUE,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  change_seq    INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX projects_fold ON projects (name_fold);
CREATE INDEX projects_city ON projects (city_fold);
CREATE INDEX projects_country ON projects (country_fold);

CREATE TABLE project_credits (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  person_id  TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  role       TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  change_seq INTEGER NOT NULL DEFAULT 0,
  UNIQUE (project_id, person_id, role)
) STRICT;
CREATE INDEX project_credits_person ON project_credits (person_id);

CREATE TABLE asset_projects (
  asset_id   TEXT NOT NULL REFERENCES assets (id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  is_primary INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  change_seq INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (asset_id, project_id)
) STRICT;
CREATE INDEX asset_projects_project ON asset_projects (project_id);

CREATE TABLE asset_credits (
  asset_id   TEXT NOT NULL REFERENCES assets (id) ON DELETE CASCADE,
  person_id  TEXT NOT NULL REFERENCES people (id) ON DELETE CASCADE,
  role       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  change_seq INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (asset_id, person_id, role)
) STRICT;
CREATE INDEX asset_credits_person ON asset_credits (person_id);

-- ---------------------------------------------------------------------------------------------
-- Facets and tags
-- ---------------------------------------------------------------------------------------------

CREATE TABLE facets (
  id            TEXT PRIMARY KEY,
  key           TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  is_system     INTEGER NOT NULL DEFAULT 0,
  hierarchical  INTEGER NOT NULL DEFAULT 0,
  applies_to    TEXT NOT NULL DEFAULT 'any',
  show_in_index INTEGER NOT NULL DEFAULT 1,
  color         TEXT,
  seed_key      TEXT UNIQUE,
  seed_hash     TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  change_seq    INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE tags (
  id           TEXT PRIMARY KEY,
  facet_id     TEXT NOT NULL REFERENCES facets (id) ON DELETE CASCADE,
  parent_id    TEXT REFERENCES tags (id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  name_fold    TEXT NOT NULL,
  slug         TEXT NOT NULL,
  aliases      TEXT NOT NULL DEFAULT '[]',
  aliases_fold TEXT NOT NULL DEFAULT '',
  description  TEXT,
  color        TEXT,
  seed_key     TEXT UNIQUE,
  seed_hash    TEXT,
  is_system    INTEGER NOT NULL DEFAULT 0,
  hidden       INTEGER NOT NULL DEFAULT 0,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  change_seq   INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX tags_facet ON tags (facet_id);
CREATE INDEX tags_parent ON tags (parent_id);
CREATE INDEX tags_fold ON tags (name_fold);
CREATE INDEX tags_slug ON tags (slug);

-- Closure table for the tag hierarchy (D-015): every (ancestor, descendant) pair incl. self.
-- Derived data; rebuilt by the store after tag tree changes.
CREATE TABLE tag_closure (
  ancestor_id   TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  descendant_id TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  depth         INTEGER NOT NULL,
  PRIMARY KEY (ancestor_id, descendant_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX tag_closure_desc ON tag_closure (descendant_id, ancestor_id);

CREATE TABLE seed_tombstones (
  seed_key   TEXT PRIMARY KEY,
  deleted_at TEXT NOT NULL
) STRICT;

CREATE TABLE asset_tags (
  asset_id   TEXT NOT NULL REFERENCES assets (id) ON DELETE CASCADE,
  tag_id     TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  source     TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL,
  change_seq INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (asset_id, tag_id)
) STRICT;
CREATE INDEX asset_tags_tag ON asset_tags (tag_id, asset_id);

CREATE TABLE project_tags (
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  tag_id     TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  change_seq INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, tag_id)
) STRICT;
CREATE INDEX project_tags_tag ON project_tags (tag_id, project_id);

-- ---------------------------------------------------------------------------------------------
-- Boxes (regions)
-- ---------------------------------------------------------------------------------------------

CREATE TABLE regions (
  id           TEXT PRIMARY KEY,
  asset_id     TEXT NOT NULL REFERENCES assets (id) ON DELETE CASCADE,
  shape        TEXT NOT NULL DEFAULT 'rect',
  x            REAL NOT NULL,
  y            REAL NOT NULL,
  w            REAL NOT NULL,
  h            REAL NOT NULL,
  points       TEXT,
  label        TEXT,
  note         TEXT,
  z_index      INTEGER NOT NULL DEFAULT 0,
  version      INTEGER NOT NULL DEFAULT 1,
  needs_review INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  change_seq   INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX regions_asset ON regions (asset_id);

CREATE TABLE region_tags (
  region_id  TEXT NOT NULL REFERENCES regions (id) ON DELETE CASCADE,
  tag_id     TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  change_seq INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (region_id, tag_id)
) STRICT;
CREATE INDEX region_tags_tag ON region_tags (tag_id, region_id);

-- ---------------------------------------------------------------------------------------------
-- Collections, rules, exclusions, keyword mappings
-- ---------------------------------------------------------------------------------------------

CREATE TABLE collections (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  name_fold       TEXT NOT NULL,
  kind            TEXT NOT NULL DEFAULT 'manual',
  query           TEXT,
  cover_asset_id  TEXT REFERENCES assets (id) ON DELETE SET NULL,
  cover_region_id TEXT REFERENCES regions (id) ON DELETE SET NULL,
  note            TEXT,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  change_seq      INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE collection_items (
  id            TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections (id) ON DELETE CASCADE,
  asset_id      TEXT REFERENCES assets (id) ON DELETE CASCADE,
  region_id     TEXT REFERENCES regions (id) ON DELETE CASCADE,
  position      REAL NOT NULL,
  note          TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  change_seq    INTEGER NOT NULL DEFAULT 0,
  CHECK ((asset_id IS NULL) <> (region_id IS NULL))
) STRICT;
CREATE INDEX collection_items_coll ON collection_items (collection_id, position);
CREATE INDEX collection_items_asset ON collection_items (asset_id);
CREATE INDEX collection_items_region ON collection_items (region_id);

CREATE TABLE folder_rules (
  id         TEXT PRIMARY KEY,
  root_id    TEXT NOT NULL REFERENCES roots (id) ON DELETE CASCADE,
  path_glob  TEXT NOT NULL,
  actions    TEXT NOT NULL DEFAULT '{}',
  enabled    INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  change_seq INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE exclusions (
  id         TEXT PRIMARY KEY,
  root_id    TEXT NOT NULL REFERENCES roots (id) ON DELETE CASCADE,
  rel_path_lower TEXT,
  glob       TEXT,
  reason     TEXT NOT NULL,
  created_at TEXT NOT NULL,
  change_seq INTEGER NOT NULL DEFAULT 0,
  CHECK ((rel_path_lower IS NULL) <> (glob IS NULL))
) STRICT;
CREATE INDEX exclusions_path ON exclusions (root_id, rel_path_lower);

CREATE TABLE keyword_mappings (
  id           TEXT PRIMARY KEY,
  keyword      TEXT NOT NULL,
  keyword_fold TEXT NOT NULL UNIQUE,
  tag_id       TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  created_at   TEXT NOT NULL,
  change_seq   INTEGER NOT NULL DEFAULT 0
) STRICT;

-- ---------------------------------------------------------------------------------------------
-- Cache bookkeeping, jobs, settings (per device)
-- ---------------------------------------------------------------------------------------------

CREATE TABLE cache_entries (
  id             TEXT PRIMARY KEY,
  kind           TEXT NOT NULL,
  owner_id       TEXT NOT NULL,
  size           INTEGER NOT NULL,
  source_hash    TEXT NOT NULL,
  region_version INTEGER NOT NULL DEFAULT 0,
  padding        INTEGER NOT NULL DEFAULT 0,
  path           TEXT NOT NULL,
  bytes          INTEGER NOT NULL,
  last_used_at   TEXT NOT NULL,
  UNIQUE (kind, owner_id, size, padding, region_version, source_hash)
) STRICT;
CREATE INDEX cache_lru ON cache_entries (last_used_at);

CREATE TABLE jobs (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,
  payload    TEXT NOT NULL DEFAULT '{}',
  status     TEXT NOT NULL DEFAULT 'queued',
  total      INTEGER NOT NULL DEFAULT 0,
  done       INTEGER NOT NULL DEFAULT 0,
  errors     INTEGER NOT NULL DEFAULT 0,
  error      TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX jobs_status ON jobs (status);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

-- ---------------------------------------------------------------------------------------------
-- Seams: similarity vectors (unused for now), sync tombstones
-- ---------------------------------------------------------------------------------------------

CREATE TABLE embeddings (
  owner_kind TEXT NOT NULL,
  owner_id   TEXT NOT NULL,
  model      TEXT NOT NULL,
  dims       INTEGER NOT NULL,
  vector     BLOB NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner_kind, owner_id, model)
) STRICT;

CREATE TABLE sync_tombstones (
  tbl        TEXT NOT NULL,
  pk         TEXT NOT NULL,
  change_seq INTEGER NOT NULL,
  deleted_at TEXT NOT NULL,
  PRIMARY KEY (tbl, pk)
) STRICT;

-- ---------------------------------------------------------------------------------------------
-- Full-text search: one row per asset (FTS5, accent and case folding)
-- ---------------------------------------------------------------------------------------------

CREATE VIRTUAL TABLE assets_fts USING fts5 (
  asset_id UNINDEXED,
  body,
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '2 3'
);

-- ---------------------------------------------------------------------------------------------
-- Undo capture (D-014). Triggers are generated by the store at startup from table_info.
-- ---------------------------------------------------------------------------------------------

CREATE TABLE capture_state (
  id     INTEGER PRIMARY KEY CHECK (id = 1),
  active INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO capture_state (id, active) VALUES (1, 0);

CREATE TABLE capture_log (
  seq      INTEGER PRIMARY KEY AUTOINCREMENT,
  tbl      TEXT NOT NULL,
  op       TEXT NOT NULL,
  old_row  TEXT,
  new_row  TEXT
) STRICT;
