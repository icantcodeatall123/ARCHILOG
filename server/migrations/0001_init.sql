-- Times are Unix milliseconds. Tokens and one-time codes are stored only as SHA-256 hashes.
CREATE TABLE accounts (
  id         TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,  -- Google's own id: an email address can change hands
  email      TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE purchases (
  id          TEXT PRIMARY KEY,     -- Stripe's payment intent, or the checkout session when nothing was due
  account_id  TEXT NOT NULL REFERENCES accounts(id),
  paid_at     INTEGER NOT NULL,
  revoked_at  INTEGER               -- refunded in full, or a dispute was lost
);
CREATE INDEX purchases_account ON purchases(account_id);

CREATE TABLE devices (
  id         TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  token_hash TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  platform   TEXT NOT NULL,
  linked_at  INTEGER NOT NULL,
  seen_at    INTEGER NOT NULL
);
CREATE INDEX devices_account ON devices(account_id);

-- Google said who it is, and the app has not collected it yet.
CREATE TABLE grants (
  code_hash  TEXT PRIMARY KEY,
  device_id  TEXT NOT NULL UNIQUE,  -- the id the device gets, so one grant can never make two
  account_id TEXT NOT NULL REFERENCES accounts(id),
  challenge  TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
