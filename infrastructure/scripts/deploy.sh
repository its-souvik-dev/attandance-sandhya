#!/usr/bin/env bash
# Builds the code in this folder and puts it live. Goes back to the previous version if the new one is not healthy.
# sudo infrastructure/scripts/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -f .env ] || { echo "There is no .env here. Copy .env.production.example and fill it in."; exit 1; }
docker compose config --quiet

exists() { docker image inspect "attendance-api:$1" "attendance-web:$1" >/dev/null 2>&1; }
retag() { for image in api web; do docker tag "attendance-$image:$1" "attendance-$image:$2"; done; }
setting() { sed -n "s/^$1=//p" .env | tail -n 1; }

docker volume create attendance_postgres >/dev/null
docker volume create attendance_caddy >/dev/null

echo "Building"
docker build -t attendance-api:next server
docker build -t attendance-web:next \
  --build-arg NEXT_PUBLIC_API_BASE_URL="https://$(setting APP_DOMAIN)/api/v1" \
  --build-arg STORAGE_ORIGIN="$(setting S3_ENDPOINT)" frontend

echo "Checking photo storage"
TAG=next docker compose run --rm --no-deps api node dist/check-storage.js

docker compose up -d --wait postgres
if exists current; then
  echo "Backing up before the change"
  infrastructure/scripts/backup.sh
fi

echo "Migrating the database"
TAG=next docker compose run --rm api node dist/migrate.js

if exists current; then retag current previous; fi
retag next current

if docker compose up -d --wait; then
  docker image prune -f >/dev/null
  echo "Live."
  exit 0
fi

docker compose logs --tail 40 api web
if exists previous; then
  echo "The new version is not healthy. Going back to the previous one."
  retag previous current
  docker compose up -d --wait
  echo "The previous version is live again. The database keeps the new migrations."
fi
exit 1
