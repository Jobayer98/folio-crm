#!/usr/bin/env bash
# Database backup: a compressed PostgreSQL dump and an archive of the file store (BLOB_DIR) side by side in ./backups
# (or BACKUP_DIR), then backups older than BACKUP_KEEP_DAYS
# (default 30) are deleted. Redis is not backed up: the outbox in PostgreSQL is the source of truth, and the worker
# re-queues pending events on start.
#   bash backup.sh                    # from this directory, with the stack running
#   BACKUP_AGE_RECIPIENT=age1... bash backup.sh   # also encrypt with age (https://age-encryption.org) and keep only
#                                                 # the encrypted file; keep the private key off this server
# Nightly on a Linux server (crontab -e):  15 2 * * * cd /opt/folio/infrastructure/release && bash backup.sh
# erasures.jsonl is a copy of the list of erased workspaces. It is never deleted: a restore of any backup needs all of it.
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

# The file store, read through a one-off container so it works whether the apps run or not.
blobs="${file%.dump}-blobs.tar.gz"
docker compose run --rm --no-deps -T --entrypoint sh api -c 'tar -C /data/blobs -czf - .' > "$blobs.partial"
gzip -t "$blobs.partial"
mv "$blobs.partial" "$blobs"

# The list of erased workspaces only grows. One that got shorter was lost or damaged, and must not replace the copy.
erasures="$dir/erasures.jsonl"
docker compose run --rm --no-deps -T --entrypoint sh worker -c 'if [ -f "$ERASURE_LEDGER_FILE" ]; then cat "$ERASURE_LEDGER_FILE"; fi' > "$erasures.partial"
if [ -f "$erasures" ] && [ "$(wc -l < "$erasures.partial")" -lt "$(wc -l < "$erasures")" ]; then
  rm -f "$erasures.partial"
  echo "The server's list of erased workspaces is shorter than $erasures. The database backup is written, but find out why before you go on." >&2
  exit 1
fi
mv "$erasures.partial" "$erasures"

if [ -n "${BACKUP_AGE_RECIPIENT:-}" ]; then
  for part in "$file" "$blobs"; do
    age --recipient "$BACKUP_AGE_RECIPIENT" --output "$part.age" "$part"
    rm -f "$part"
  done
  file="$file.age"
  blobs="$blobs.age"
fi

find "$dir" -maxdepth 1 -type f \( -name 'folio-*.dump' -o -name 'folio-*.dump.age' -o -name 'folio-*-blobs.tar.gz' -o -name 'folio-*-blobs.tar.gz.age' \) -mtime +"$keep" -delete
echo "Backup written: $file ($(du -h "$file" | cut -f1)) and $blobs ($(du -h "$blobs" | cut -f1))"
