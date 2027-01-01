-- Premium for free, by email address, added by hand (docs/PREMIUM.md). Taking the row away ends it.
CREATE TABLE gifts (
  email    TEXT PRIMARY KEY COLLATE NOCASE,
  given_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);
