#!/usr/bin/env bash
# Restores a backup made by backup.sh. This REPLACES every row in the database, and every stored file when the backup's
# file archive (folio-...-blobs.tar.gz, next to the dump) exists, with the backup's contents.
#   bash restore.sh backups/folio-20261218T021500Z.dump
#   bash restore.sh backups/folio-....dump.age   # decrypted with AGE_IDENTITY=<path to the private key file>
# Steps: stop the apps, take a safety backup of the current data, restore, run migrations (when restoring onto newer
# code), erase again every workspace that was erased since the backup, start everything, wait until healthy. When a step
# fails the apps stay stopped: fix the cause and run it again. Type "restore" to confirm, or set CONFIRM=restore.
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

echo "== the list of erased workspaces"
# On a new server the list comes from the copy next to the dump; on this one both hold the same lines.
erasures="$(dirname "$src")/erasures.jsonl"
if [ -f "$erasures" ]; then
  docker compose run --rm --no-deps -T --entrypoint sh worker -c \
    'touch "$ERASURE_LEDGER_FILE" && awk "!seen[\$0]++" "$ERASURE_LEDGER_FILE" - > "$ERASURE_LEDGER_FILE.new" && mv "$ERASURE_LEDGER_FILE.new" "$ERASURE_LEDGER_FILE"' < "$erasures"
else
  echo "No $erasures: only this server's own list is used."
fi

echo "== safety backup of the current data"
BACKUP_KEEP_DAYS=${BACKUP_KEEP_DAYS:-30} bash backup.sh

echo "== restore"
# Everything goes first, tables that the backup does not know included, in one transaction with the restore: a failure
# leaves the database as it was. The dump is unpacked beforehand, so that half of it can never be committed.
docker compose exec -T postgres sh -c '
  set -e
  trap "rm -f /tmp/restore.sql" EXIT
  cat > /tmp/restore.dump
  { echo "SET client_min_messages = warning; DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE;"
    echo "CREATE SCHEMA public AUTHORIZATION pg_database_owner; GRANT USAGE ON SCHEMA public TO PUBLIC;"; } > /tmp/restore.sql
  pg_restore --file=- /tmp/restore.dump >> /tmp/restore.sql
  rm -f /tmp/restore.dump
  psql -q -o /dev/null -U postgres -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 --single-transaction -f /tmp/restore.sql' < "$dump"
# A backup may be older than a role, or carry no rights for it.
for role in 20-relay-role 30-erasure-role 40-operator-role; do
  docker compose exec -T postgres sh -c "psql -q -U postgres -d \"\$POSTGRES_DB\" -f /docker-entrypoint-initdb.d/$role.sql"
done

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

echo "== migrations"
docker compose up -d --wait redis
docker compose run --rm migrate

echo "== erase again what was erased since the backup"
docker compose run --rm --no-deps -T worker node apps/worker/dist/reapply-erasures.js

echo "== start everything"
docker compose up -d --wait

echo "Restore finished in $(( $(date +%s) - start )) seconds. Sign in and check recent records."
