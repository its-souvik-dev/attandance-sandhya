#!/usr/bin/env bash
# Proves a decrypted backup can be restored, in a throwaway database. Touches nothing live. Works on a Mac too.
# infrastructure/scripts/restore-test.sh attendance.dump
set -euo pipefail
[ -f "${1:-}" ] || { echo "Usage: restore-test.sh attendance.dump"; exit 1; }
name="attendance-restore-test-$$"
docker run -d --rm --name "$name" --network none --tmpfs /var/lib/postgresql -e POSTGRES_PASSWORD=throwaway -e POSTGRES_USER=attendance postgres:18.7-bookworm >/dev/null
trap 'docker stop "$name" >/dev/null' EXIT
for _ in $(seq 60); do docker exec "$name" pg_isready -q -h 127.0.0.1 -U attendance && break; sleep 0.5; done
docker exec -i "$name" pg_restore -U attendance -d attendance --exit-on-error --no-owner < "$1"
docker exec "$name" psql -U attendance -c "select (select count(*) from users) as people, (select count(*) from attendance_days) as days, (select max(created_at) from audit_logs) as last_audit_entry"
echo "The backup restores."
