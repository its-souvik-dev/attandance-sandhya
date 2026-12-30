#!/usr/bin/env bash
# Builds the code in this folder and puts it live. Goes back to the previous version if the new one is not healthy.
# sudo infrastructure/scripts/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -f .env ] || { echo "There is no .env here. Copy .env.production.example and fill it in."; exit 1; }
docker compose config --quiet

exists() { docker image inspect "attendance-api:$1" >/dev/null 2>&1; }

docker volume create attendance_postgres >/dev/null
docker volume create attendance_caddy >/dev/null

echo "Building"
docker build -t attendance-api:next server

echo "Checking photo storage"
API_TAG=next docker compose run --rm --no-deps api node dist/check-storage.js

docker compose up -d --wait postgres
if exists current; then
  echo "Backing up before the change"
  infrastructure/scripts/backup.sh
fi

echo "Migrating the database"
API_TAG=next docker compose run --rm api node dist/migrate.js

if exists current; then docker tag attendance-api:current attendance-api:previous; fi
docker tag attendance-api:next attendance-api:current

if docker compose up -d --wait; then
  docker image prune -f >/dev/null
  echo "Live."
  exit 0
fi

docker compose logs --tail 40 api
if exists previous; then
  echo "The new version is not healthy. Going back to the previous one."
  docker tag attendance-api:previous attendance-api:current
  docker compose up -d --wait
  echo "The previous version is live again. The database keeps the new migrations."
fi
exit 1
