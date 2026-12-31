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
tls=$work/tls
if command -v cygpath >/dev/null; then tls=$(cygpath -m "$tls"); fi # Docker on Windows needs a drive path.
mkdir -p "$tls"
node --input-type=module -e '
  import { writeFileSync } from "node:fs";
  import { pathToFileURL } from "node:url";
  const { selfSignedCertificate } = await import(pathToFileURL(process.argv[1]));
  const { certificate, key } = selfSignedCertificate("mailpit");
  writeFileSync(`${process.argv[2]}/tls.crt`, certificate);
  writeFileSync(`${process.argv[2]}/tls.key`, key);
' "$root/apps/api/tests/certificate.mjs" "$tls"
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
ERASURE_DB_PASSWORD=$(secret)
REDIS_PASSWORD=$(secret)
SECRET_KEYS=1:$(node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))")
SECRET_KEY_CURRENT=1
SMTP_HOST=mailpit
SMTP_PORT=1025
SMTP_USER=folio
SMTP_PASSWORD=$(secret)
MAIL_FROM_ADDRESS=crm@example.test
REHEARSAL_TLS=$tls
SMOKE_NAME=Smoke Test
SMOKE_EMAIL=smoke@example.test
SMOKE_PASSWORD=$smoke_password
ENV
compose() { docker compose -p "$project" --env-file "$work/env" -f compose.yaml -f rehearsal.compose.yaml "$@"; }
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
echo "== relay, erasure and operator roles again, as a release does on an existing database"
for role in 20-relay-role 30-erasure-role 40-operator-role; do
  compose exec -T postgres sh -c "psql -q -U postgres -d \"\$POSTGRES_DB\" -f /docker-entrypoint-initdb.d/$role.sql"
done
echo "== migrations (one-off job)"
compose run --rm migrate
echo "== migrations again (idempotent)"
compose run --rm migrate
echo "== smoke account (operator command), twice"
compose run --rm operator create-smoke-account
compose run --rm operator create-smoke-account
echo "== application, worker and HTTPS front door"
compose up -d --wait mailpit api worker web caddy || { compose logs --tail 40 api worker; exit 1; }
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
echo "== email: a sign-up through HTTPS reaches the mail server over an encrypted connection"
NODE_EXTRA_CA_CERTS="$work/root.crt" node --input-type=module -e '
  const base = "https://localhost:8443";
  const csrf = await fetch(`${base}/api/v1/auth/csrf`);
  const cookie = csrf.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const token = (await csrf.json()).data.token;
  const res = await fetch(`${base}/api/v1/auth/register`, {
    method: "POST",
    headers: { Cookie: cookie, Origin: base, "Content-Type": "application/json", "X-CSRF-Token": token },
    body: JSON.stringify({ name: "New Person", email: "new.person@example.test", password: crypto.randomUUID() }),
  });
  console.log(`sign-up answered ${res.status}`);
  if (res.status !== 201) process.exit(1);
'
delivered=""
for _ in $(seq 1 30); do
  delivered=$(compose exec -T mailpit wget -qO- http://127.0.0.1:8025/api/v1/messages)
  case "$delivered" in *new.person@example.test*) break ;; esac
  sleep 1
done
case "$delivered" in *new.person@example.test*) echo "verification email delivered" ;; *) echo "no verification email arrived"; compose logs --tail 20 worker; exit 1 ;; esac
echo "== failed-event command in the worker container"
compose exec -T worker node apps/api/dist/operations/events-command.js list | tee "$work/events"
grep -q '^No failed events\.$' "$work/events"
echo "== erasure command in the worker container: its file is on a volume it can write"
compose exec -T worker sh -c 'touch /data/erasures/check && rm /data/erasures/check'
compose exec -T worker node apps/worker/dist/reapply-erasures.js | tail -1 | grep -qx 'No erasures are listed\.'
echo "== memory use"
docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' $(docker ps -q --filter "label=com.docker.compose.project=$project")
echo "REHEARSAL PASSED"
