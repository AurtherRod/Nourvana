#!/usr/bin/env bash
# Applies pending migrations/*.sql in filename order, each in one transaction.
# Usage: DATABASE_URL=postgresql://... apps/api/migrations/migrate.sh
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL is required}"
dir="$(cd "$(dirname "$0")" && pwd)"
psql_() { psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q "$@"; }

psql_ -c "CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"

for f in "$dir"/[0-9][0-9][0-9][0-9]_*.sql; do
  version="$(basename "$f" .sql)"
  applied="$(psql_ -tA -c "SELECT 1 FROM schema_migrations WHERE version = '$version'")"
  if [ -z "$applied" ]; then
    echo "Applying $version"
    psql_ --single-transaction -f "$f" \
      -c "INSERT INTO schema_migrations (version) VALUES ('$version')"
  fi
done
echo "Migrations up to date"
