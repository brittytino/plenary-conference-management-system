#!/bin/sh
# Replaces the database with a backup: ./docker/restore.sh backups/plenary-….dump
set -eu
cd "$(dirname "$0")/.."
file="${1:?Name the backup file to restore}"
[ -s "$file" ] || { echo "No such backup: $file" >&2; exit 1; }
printf 'This replaces everything in the current database. Type "restore" to continue: '
read -r answer
[ "$answer" = restore ] || { echo "Nothing was changed."; exit 1; }
docker compose stop app
docker compose exec -T db pg_restore -U plenary -d plenary --clean --if-exists --single-transaction < "$file" || { docker compose start app; echo "The restore failed and nothing was changed." >&2; exit 1; }
docker compose start app
echo "Restored $file"
