#!/usr/bin/env bash
# Database backup: a compressed PostgreSQL dump in ./backups (or BACKUP_DIR), then backups older than BACKUP_KEEP_DAYS
# (default 30) are deleted. Redis is not backed up: the outbox in PostgreSQL is the source of truth, and the worker
# re-queues pending events on start.
#   bash backup.sh                    # from this directory, with the stack running
#   BACKUP_AGE_RECIPIENT=age1... bash backup.sh   # also encrypt with age (https://age-encryption.org) and keep only
#                                                 # the encrypted file; keep the private key off this server
# Nightly on a Linux server (crontab -e):  15 2 * * * cd /opt/folio/infrastructure/release && bash backup.sh
# Copy the files off this server: a backup on the same disk does not survive the loss of the disk.
set -euo pipefail
cd "$(dirname "$0")"
dir=${BACKUP_DIR:-backups}
keep=${BACKUP_KEEP_DAYS:-30}
mkdir -p "$dir"
chmod 700 "$dir" 2>/dev/null || true
umask 077
file="$dir/folio-$(date -u +%Y%m%dT%H%M%SZ).dump"

docker compose exec -T postgres sh -c 'pg_dump -U postgres -d "$POSTGRES_DB" --format=custom --compress=6' > "$file.partial"
# A dump that pg_restore cannot list is not a backup.
docker compose exec -T postgres pg_restore --list < "$file.partial" > /dev/null
mv "$file.partial" "$file"

if [ -n "${BACKUP_AGE_RECIPIENT:-}" ]; then
  age --recipient "$BACKUP_AGE_RECIPIENT" --output "$file.age" "$file"
  rm -f "$file"
  file="$file.age"
fi

find "$dir" -maxdepth 1 -type f \( -name 'folio-*.dump' -o -name 'folio-*.dump.age' \) -mtime +"$keep" -delete
echo "Backup written: $file ($(du -h "$file" | cut -f1))"
