#!/bin/sh
# One database backup. Run it now with: docker compose exec backup sh /backup.sh
set -eu
umask 077
file="/backups/plenary-$(date -u +%Y%m%d-%H%M%S).dump"
PGPASSWORD="$POSTGRES_PASSWORD" pg_dump -h db -U "$POSTGRES_USER" -Fc "$POSTGRES_DB" > "$file.part"
mv "$file.part" "$file"
find /backups -name 'plenary-*.dump' -mtime +14 -delete
echo "Saved $file"
