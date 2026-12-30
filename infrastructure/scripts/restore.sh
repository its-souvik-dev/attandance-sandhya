#!/usr/bin/env bash
# Replaces the live database with a decrypted backup. The current one is saved next to it first.
# sudo infrastructure/scripts/restore.sh attendance.dump
set -euo pipefail
[ -f "${1:-}" ] || { echo "Usage: restore.sh attendance.dump"; exit 1; }
dump=$(realpath "$1")
cd "$(dirname "$0")/../.."

echo "This replaces the live database with $dump."
read -r -p "Type RESTORE to continue: " answer
[ "$answer" = RESTORE ] || { echo "Nothing was changed."; exit 1; }

docker compose up -d --wait postgres
docker compose exec -T postgres pg_restore --list < "$dump" > /dev/null
docker compose stop api
umask 077
saved="$(dirname "$dump")/before-restore-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker compose exec -T postgres pg_dump -U attendance -Fc attendance > "$saved"
echo "The current database is saved in $saved"

docker compose exec -T postgres dropdb -U attendance --force attendance
docker compose exec -T postgres createdb -U attendance attendance
docker compose exec -T postgres pg_restore -U attendance -d attendance --exit-on-error < "$dump"
docker compose run --rm api node dist/migrate.js
docker compose up -d --wait
echo "Restored. Check the app, then delete the unencrypted dumps."
