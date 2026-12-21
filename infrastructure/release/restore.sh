#!/usr/bin/env bash
# Restores a backup made by backup.sh. This REPLACES every row in the database, and every stored file when the backup's
# file archive (folio-...-blobs.tar.gz, next to the dump) exists, with the backup's contents.
#   bash restore.sh backups/folio-20261218T021500Z.dump
#   bash restore.sh backups/folio-....dump.age   # decrypted with AGE_IDENTITY=<path to the private key file>
# Steps: stop the apps, take a safety backup of the current data, restore, run migrations (when restoring onto newer
# code), start everything, wait until healthy. Type "restore" to confirm, or set CONFIRM=restore.
set -euo pipefail
cd "$(dirname "$0")"
src=${1:?usage: bash restore.sh <backup file>}
[ -f "$src" ] || { echo "No such file: $src"; exit 2; }

if [ "${CONFIRM:-}" != "restore" ]; then
  read -r -p "Replace ALL current data with $src? Type restore to continue: " answer
  [ "$answer" = "restore" ] || { echo "Cancelled."; exit 1; }
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
dump=$src
case "$src" in
  *.age)
    age --decrypt --identity "${AGE_IDENTITY:?set AGE_IDENTITY to the private key file}" --output "$work/restore.dump" "$src"
    dump="$work/restore.dump"
    ;;
esac

start=$(date +%s)
echo "== check the backup"
docker compose up -d --wait postgres
docker compose exec -T postgres pg_restore --list < "$dump" > /dev/null

echo "== stop the apps"
docker compose stop caddy web api worker

echo "== safety backup of the current data"
BACKUP_KEEP_DAYS=${BACKUP_KEEP_DAYS:-30} bash backup.sh

echo "== restore"
# --clean drops each object before recreating it, inside one transaction: a failure leaves the database as it was.
docker compose exec -T postgres sh -c \
  'pg_restore -U postgres -d "$POSTGRES_DB" --clean --if-exists --single-transaction --exit-on-error' < "$dump"

# The file store archive made with this dump, if any (backups from before the file store have none).
base=${src%.age}
blobs="${base%.dump}-blobs.tar.gz"
[ -f "$blobs" ] || { [ -f "$blobs.age" ] && blobs="$blobs.age"; } || true
if [ -f "$blobs" ]; then
  echo "== restore files"
  if [ "${blobs%.age}" != "$blobs" ]; then
    age --decrypt --identity "${AGE_IDENTITY:?set AGE_IDENTITY to the private key file}" --output "$work/blobs.tar.gz" "$blobs"
    blobs="$work/blobs.tar.gz"
  fi
  gzip -t "$blobs"
  docker compose run --rm --no-deps -T --entrypoint sh api -c 'find /data/blobs -mindepth 1 -delete && tar -C /data/blobs -xzf -' < "$blobs"
else
  echo "== no file archive next to the dump; stored files are left as they are"
fi

echo "== migrations, then start everything"
docker compose up -d --wait

echo "Restore finished in $(( $(date +%s) - start )) seconds. Sign in and check recent records."
