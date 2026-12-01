#!/bin/sh
set -eu

cd /app

PRISMA="/app/node_modules/.bin/prisma"
DATABASE_URL_MIGRATE="${DATABASE_URL_MIGRATE:?DATABASE_URL_MIGRATE is required}"
PSQL_URL="${DATABASE_URL_MIGRATE%%\?*}"

echo "▶ Waiting for PostgreSQL to accept connections (max 60s)..."
i=0
until psql "$PSQL_URL" -c '\q' 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -ge 30 ]; then
    echo "❌ PostgreSQL did not respond after 60s."
    psql "$PSQL_URL" -c '\q' || true
    exit 1
  fi
  sleep 2
done
echo "✓ PostgreSQL is ready"

echo "▶ Checking role aidm_app exists..."
if ! psql "$PSQL_URL" -tAc "SELECT 1 FROM pg_roles WHERE rolname='aidm_app'" | grep -q 1; then
  echo "❌ Role aidm_app is missing. Run 'docker compose down -v' to reset."
  exit 1
fi
echo "✓ Role aidm_app exists"

# ⬇️ NOUVEAU : synchronisation du mot de passe depuis .env
echo "▶ Syncing aidm_app password..."
if [ -z "${APP_DB_PASSWORD:-}" ]; then
  echo "❌ APP_DB_PASSWORD is not set in .env"
  exit 1
fi
ESCAPED_PASSWORD=$(printf '%s' "$APP_DB_PASSWORD" | sed "s/'/''/g")
psql "$PSQL_URL" -c "ALTER ROLE aidm_app WITH PASSWORD '$ESCAPED_PASSWORD';"
echo "✓ aidm_app password synced"

echo "▶ Applying migrations..."
"$PRISMA" migrate deploy --schema apps/api/prisma/schema.prisma

echo "▶ Applying RLS..."
psql "$PSQL_URL" -f apps/api/prisma/rls.sql

echo "▶ Seeding..."
/app/node_modules/.bin/tsx apps/api/prisma/seed.ts

echo "✅ Migrations + RLS + seed done."