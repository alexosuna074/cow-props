-- Cow Props D1 schema (free tier). Apply: wrangler d1 execute cow-props --remote --file=server/schema.sql
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,          -- pbkdf2$iterations$salt_b64$hash_b64
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,      -- SHA-256 of the bearer token, never the token itself
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS slips (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  payload TEXT NOT NULL,            -- JSON {legs:[...], stake:n}
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS shared_cards (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  payload TEXT NOT NULL,            -- JSON card/legs snapshot
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cards_created ON shared_cards(created_at DESC);
CREATE TABLE IF NOT EXISTS results (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  pushes INTEGER NOT NULL DEFAULT 0,
  profit REAL NOT NULL DEFAULT 0,   -- client-reported settled profit, dollars
  staked REAL NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  UNIQUE(user_id)
);
CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alerts_created ON alerts(created_at DESC);
CREATE TABLE IF NOT EXISTS push_subs (
  user_id TEXT NOT NULL REFERENCES users(id),
  endpoint TEXT NOT NULL,
  subscription TEXT NOT NULL,       -- JSON Web Push subscription
  created_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, endpoint)
);
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT PRIMARY KEY,          -- e.g. login:<ip>:<username> or ip:<ip>
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
