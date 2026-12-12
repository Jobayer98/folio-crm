#!/usr/bin/env bash
# Local rehearsal of the staging stack: the same images, Compose file and Caddyfile as staging, served at
# https://localhost:8443 with Caddy's internal CA. Builds the images, migrates, creates the
# smoke account with the operator command, starts the stack, runs the smoke tests, and checks trusted-proxy handling through Caddy.
# Uses throwaway secrets and removes everything afterwards (KEEP=1 keeps the stack running).
set -euo pipefail
cd "$(dirname "$0")"
root=$(cd ../.. && pwd)
work=$(mktemp -d)
project=folio-rehearsal
secret() { node -e "console.log(require('node:crypto').randomBytes(24).toString('base64url'))"; }
smoke_password=$(secret)
cat > "$work/env" <<ENV
FOLIO_DOMAIN=localhost
CADDY_TLS=tls internal
HTTP_PORT=8080
HTTPS_PORT=8443
WEB_ORIGIN=https://localhost:8443
FOLIO_TAG=rehearsal
PGDATABASE=folio
POSTGRES_PASSWORD=$(secret)
MIGRATION_PASSWORD=$(secret)
APP_DB_PASSWORD=$(secret)
RELAY_DB_PASSWORD=$(secret)
REDIS_PASSWORD=$(secret)
SMOKE_NAME=Smoke Test
SMOKE_EMAIL=smoke@example.test
SMOKE_PASSWORD=$smoke_password
ENV
compose() { docker compose -p "$project" --env-file "$work/env" -f compose.yaml "$@"; }
cleanup() {
  if [ "${KEEP:-0}" != "1" ]; then compose --profile tools down --volumes --remove-orphans >/dev/null 2>&1 || true; fi
  rm -rf "$work"
}
trap cleanup EXIT

echo "== build images"
docker build -q -f "$root/infrastructure/docker/Dockerfile" --target server -t folio-server:rehearsal "$root" >/dev/null
docker build -q -f "$root/infrastructure/docker/Dockerfile" --target web -t folio-web:rehearsal "$root" >/dev/null
echo "== database and queue"
compose up -d --wait postgres redis
echo "== relay role again, as a release does on an existing database"
compose exec -T postgres sh -c 'psql -q -U postgres -d "$POSTGRES_DB" -f /docker-entrypoint-initdb.d/20-relay-role.sql'
echo "== migrations (one-off job)"
compose run --rm migrate
echo "== migrations again (idempotent)"
compose run --rm migrate
echo "== smoke account (operator command), twice"
compose run --rm operator create-smoke-account
compose run --rm operator create-smoke-account
echo "== application, worker and HTTPS front door"
compose up -d --wait api worker web caddy
compose cp caddy:/data/caddy/pki/authorities/local/root.crt "$work/root.crt" >/dev/null
echo "== published ports: only Caddy"
published=$(docker ps --filter "label=com.docker.compose.project=$project" --format '{{.Names}} {{.Ports}}' | grep -- '->' | awk '{print $1}' | tr '\n' ' ')
echo "$published"
case "$published" in *caddy*) ;; *) echo "Caddy publishes no port"; exit 1 ;; esac
for name in $published; do case "$name" in *caddy*) ;; *) echo "unexpected published port on $name"; exit 1 ;; esac; done
echo "== smoke tests"
SMOKE_EMAIL=smoke@example.test SMOKE_PASSWORD="$smoke_password" NODE_EXTRA_CA_CERTS="$work/root.crt" \
  node smoke.mjs https://localhost:8443
echo "== D23 through Caddy: a forged X-Forwarded-For does not choose the rate-limit key"
compose exec -T redis sh -c 'redis-cli SET auth:public:login:203.0.113.5 10 EX 900 >/dev/null'
NODE_EXTRA_CA_CERTS="$work/root.crt" node --input-type=module -e '
  const base = "https://localhost:8443";
  const csrf = await fetch(`${base}/api/v1/auth/csrf`);
  const cookie = csrf.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const token = (await csrf.json()).data.token;
  const res = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { Cookie: cookie, Origin: base, "Content-Type": "application/json", "X-CSRF-Token": token,
      "X-Forwarded-For": "203.0.113.5" },
    body: JSON.stringify({ email: "nobody@example.test", password: "wrong-password-123" }),
  });
  console.log(`forged-header login answered ${res.status} (429 would mean the header chose the key)`);
  if (res.status !== 401) process.exit(1);
'
keys=$(compose exec -T redis sh -c 'redis-cli --scan --pattern "auth:public:login:*"')
echo "rate-limit keys: $(echo "$keys" | tr '\n' ' ')"
# Besides the key set above, exactly one key exists: the real peer as Caddy saw it, never the forged address.
echo "$keys" | grep -v '^auth:public:login:203\.0\.113\.5$' | grep -qE '^auth:public:login:[0-9a-f.:]+$' || { echo "expected a key for the real peer"; exit 1; }
# The API trusts Caddy (172.30.0.10), so the key is the client Caddy saw, never Caddy's own address.
if echo "$keys" | grep -q '^auth:public:login:172\.30\.0\.10$'; then echo "the API keyed on the proxy, not the client"; exit 1; fi
echo "== memory use"
docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' $(docker ps -q --filter "label=com.docker.compose.project=$project")
echo "REHEARSAL PASSED"
