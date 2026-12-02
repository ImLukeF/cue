#!/usr/bin/env bash
# Applies migrations/postgres/*/migration.sql to RELAY_DATABASE_URL in order,
# each once, recording applied folders in relay_migrations.
set -euo pipefail
: "${RELAY_DATABASE_URL:?set RELAY_DATABASE_URL}"
cd "$(dirname "$0")/../migrations/postgres"

psql "$RELAY_DATABASE_URL" -v ON_ERROR_STOP=1 -q -c \
  "CREATE TABLE IF NOT EXISTS relay_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
applied=$(psql "$RELAY_DATABASE_URL" -At -c "SELECT name FROM relay_migrations")

for dir in */; do
  name=${dir%/}
  grep -qxF "$name" <<<"$applied" && continue
  echo "applying $name"
  { echo "BEGIN;"; cat "$name/migration.sql"; echo ";"
    echo "INSERT INTO relay_migrations (name) VALUES ('$name');"; echo "COMMIT;"; } |
    psql "$RELAY_DATABASE_URL" -v ON_ERROR_STOP=1 -q
done
echo "migrations up to date"
