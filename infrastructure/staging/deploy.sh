#!/usr/bin/env bash
# Staging release, run by the owner from a checkout: builds the images for HEAD, asks for approval,
# copies them to the server over SSH, takes a backup, migrates, restarts and runs the smoke tests.
#   SMOKE_EMAIL=... SMOKE_PASSWORD=... bash infrastructure/staging/deploy.sh folio@staging-f.jocode.live
# Rollback: FOLIO_TAG=<previous sha> ... up -d --wait api worker web caddy on the server (README "Rollback").
set -euo pipefail
target=${1:?usage: deploy.sh <ssh user@host>}
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
domain=${FOLIO_DOMAIN:-staging-f.jocode.live}
tag=$(git rev-parse --short=12 HEAD)
if ! git diff --quiet HEAD -- . ':(exclude)pnpm-workspace.yaml'; then
  echo "The working tree has uncommitted changes; commit them so the release matches a commit." >&2
  exit 1
fi

echo "== 1. checks: CI must have passed for $tag (see GitHub Actions)"
echo "== 2. build images folio-server:$tag and folio-web:$tag"
docker build -q -f infrastructure/docker/Dockerfile --target server -t "folio-server:$tag" . >/dev/null
docker build -q -f infrastructure/docker/Dockerfile --target web -t "folio-web:$tag" . >/dev/null

echo "== 3. owner approval"
read -r -p "Deploy $tag to $domain via $target? Type 'deploy' to continue: " answer
[ "$answer" = "deploy" ] || { echo "Not deployed."; exit 1; }

echo "== copy images and configuration"
docker save "folio-server:$tag" "folio-web:$tag" | gzip | ssh "$target" 'gunzip | sudo docker load' >/dev/null
ssh "$target" 'sudo install -d -m 0755 /opt/folio/infrastructure/staging /opt/folio/infrastructure/postgres'
scp -q infrastructure/staging/compose.yaml infrastructure/staging/Caddyfile "$target:/tmp/"
scp -q infrastructure/postgres/init.sql infrastructure/postgres/relay-role.sql infrastructure/postgres/erasure-role.sql infrastructure/postgres/operator-role.sql "$target:/tmp/"
ssh "$target" 'sudo mv /tmp/compose.yaml /tmp/Caddyfile /opt/folio/infrastructure/staging/ && sudo mv /tmp/init.sql /tmp/relay-role.sql /tmp/erasure-role.sql /tmp/operator-role.sql /opt/folio/infrastructure/postgres/'

ssh "$target" "FOLIO_TAG=$tag bash -s" <<'REMOTE'
set -euo pipefail
cd /opt/folio/infrastructure/staging
compose() { sudo --preserve-env=FOLIO_TAG docker compose --env-file /etc/folio/staging.env -f compose.yaml "$@"; }
echo "== 4. backup before release"
if [ -n "$(compose ps -q postgres)" ]; then
  db=$(sudo sh -c '. /etc/folio/staging.env && echo "$PGDATABASE"')
  compose exec -T postgres pg_dump -U postgres -Fc "$db" | sudo tee "/var/backups/folio/pre-$FOLIO_TAG.dump" >/dev/null
  sudo chmod 600 "/var/backups/folio/pre-$FOLIO_TAG.dump"
  echo "backup /var/backups/folio/pre-$FOLIO_TAG.dump"
else
  echo "first deploy: no database yet, no backup"
fi
compose up -d --wait postgres redis
echo "== 5. database roles and migrations"
# Initialisation scripts run on a new volume only; these are safe to repeat and add the roles to an older database.
for role in 20-relay-role 30-erasure-role 40-operator-role; do
  compose exec -T postgres sh -c "psql -q -U postgres -d \"\$POSTGRES_DB\" -f /docker-entrypoint-initdb.d/$role.sql"
done
compose run --rm migrate
echo "== 6. restart applications"
compose up -d --wait api worker web caddy
REMOTE

echo "== 7. smoke tests"
node infrastructure/staging/smoke.mjs "https://$domain"
echo "== 8. record in docs/review-log.md: staging release $tag, $(date -u +%Y-%m-%dT%H:%MZ), smoke passed"
