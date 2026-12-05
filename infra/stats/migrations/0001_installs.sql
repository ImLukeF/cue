CREATE TABLE IF NOT EXISTS installs (
  install_id TEXT PRIMARY KEY,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  version TEXT NOT NULL,
  os TEXT NOT NULL,
  arch TEXT NOT NULL,
  mode TEXT NOT NULL,
  channel TEXT NOT NULL,
  build_kind TEXT NOT NULL,
  internal INTEGER NOT NULL DEFAULT 0,
  ping_count INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_installs_last_seen ON installs (internal, last_seen_at);
CREATE INDEX IF NOT EXISTS idx_installs_first_seen ON installs (internal, first_seen_at);
