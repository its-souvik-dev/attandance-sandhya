#!/usr/bin/env bash
# Encrypts a database dump and sends it to the backup bucket. Old copies are removed by the bucket's lifecycle rules.
set -euo pipefail
cd "$(dirname "$0")/../.."

exec 9>/tmp/attendance-backup.lock
flock -n 9 || { echo "Another backup is running."; exit 1; }

setting() { sed -n "s/^$1=//p" .env | tail -n 1; }
need() { local value; value=$(setting "$1"); [ -n "$value" ] || { echo "$1 is missing in .env" >&2; exit 1; }; printf '%s' "$value"; }

export RCLONE_CONFIG=/dev/null RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare RCLONE_CONFIG_R2_REGION=auto RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
RCLONE_CONFIG_R2_ENDPOINT=$(need BACKUP_ENDPOINT); export RCLONE_CONFIG_R2_ENDPOINT
RCLONE_CONFIG_R2_ACCESS_KEY_ID=$(need BACKUP_ACCESS_KEY_ID); export RCLONE_CONFIG_R2_ACCESS_KEY_ID
RCLONE_CONFIG_R2_SECRET_ACCESS_KEY=$(need BACKUP_SECRET_ACCESS_KEY); export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY
bucket=$(need BACKUP_BUCKET)
recipient=$(need AGE_RECIPIENT)

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
umask 077
name="attendance-$(date -u +%Y%m%dT%H%M%SZ).dump.age"

docker compose exec -T postgres pg_dump -U attendance -Fc attendance > "$work/dump"
# A dump that cannot be listed cannot be restored.
docker compose exec -T postgres pg_restore --list < "$work/dump" > /dev/null
age -r "$recipient" -o "$work/$name" "$work/dump"

rclone copyto "$work/$name" "r2:$bucket/recent/$name"
# The first backup of each week and month is also kept for longer.
for kept in "weekly/$(date -u +%G-W%V)" "monthly/$(date -u +%Y-%m)"; do
  if [ -z "$(rclone lsf "r2:$bucket/$kept/" 2>/dev/null)" ]; then rclone copyto "$work/$name" "r2:$bucket/$kept/$name"; fi
done
sent=$(rclone size --json "r2:$bucket/recent/$name" | sed -E 's/.*"bytes":([0-9]+).*/\1/')
[ "$sent" = "$(wc -c < "$work/$name" | tr -d ' ')" ] || { echo "The uploaded backup has the wrong size."; exit 1; }

ping=$(setting BACKUP_PING_URL)
if [ -n "$ping" ]; then curl -fsS -m 10 --retry 3 -o /dev/null "$ping"; fi
echo "Backed up: recent/$name"
