# Release stack (Docker)

Folio runs as one Docker Compose stack: PostgreSQL, Redis, the API, the background worker, the web app and Caddy
(HTTPS). [Choose local, staging or production](../../README.md#local-staging-and-production) once per host.
Only Caddy publishes public ports. The database and queue stay inside the stack.

Requirements: Docker with Compose v2.20 or later, and Node 22 to run `init-env.mjs` (or write `.env` by hand from it).
A server needs about 4 GiB of memory, of which the malware scanner takes up to 1.5 GiB, and 10 GiB of disk plus the
files people attach. On a 2 GiB server set `CLAMAV_HOST=` (empty) and start with
`--scale clamav=0`: files are then not offered. The worker may use 448 MiB: about 80 at rest and up to 135 more while it makes a quote PDF.
To measure that on your server, see the first lines of `scripts/spike-pdf.mjs`.

Run every command below from this directory (`infrastructure/release`).

## On your machine

```sh
node init-env.mjs --env local          # once per fresh install
docker compose up -d --build --wait    # build images, run migrations, start everything
```

Then open **https://localhost**, register, and confirm the email from the mail catcher at **http://localhost:8025**.

- If ports 80 or 443 are busy, set `HTTPS_PORT=8443`, `HTTP_PORT=8080` and `WEB_ORIGIN=https://localhost:8443`
  in the existing `.env` before starting. Open https://localhost:8443.
- The browser warns about the certificate because it comes from Caddy's own local authority. Either accept the warning,
  or trust that authority once:
  ```sh
  docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./caddy-root.crt
  # Windows:  certutil -addstore -user Root caddy-root.crt
  # macOS:    sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain caddy-root.crt
  # Linux:    sudo cp caddy-root.crt /usr/local/share/ca-certificates/ && sudo update-ca-certificates
  ```
- Stop with `docker compose down` (data is kept). `docker compose down --volumes` deletes all data.

## Platform admin

The console for your own staff is a site of its own and off by default. It has no default password: the first Super Admin is invited by email.

1. Point a DNS A record, for example `admin.example.com`, at the server. Locally `admin.localhost` needs none.
2. In `.env`, set:

   | Setting | Value |
   |---|---|
   | `COMPOSE_FILE` | Add `:compose.admin.yaml` at the end |
   | `OPERATOR_DB_PASSWORD` | A new random secret; `init-env.mjs` writes one, commented out |
   | `ADMIN_DOMAIN` | The host name, never the CRM's |
   | `ADMIN_ORIGIN` | Only when the HTTPS port is not 443: the exact URL, with the port |
   | `OPERATOR_BOOTSTRAP_EMAIL` | The first administrator's address |
   | `OPERATOR_EMAIL_DOMAINS` | Domains more administrators may be invited from. Empty allows none |

3. Only on an existing database, give the console's role its password:
   ```sh
   docker compose up -d --wait postgres
   docker compose exec postgres sh -c 'psql -U postgres -d "$POSTGRES_DB" -f /docker-entrypoint-initdb.d/40-operator-role.sql'
   ```
4. `docker compose up -d --build --wait`. The first administrator gets one invitation, valid for 72 hours. On local and staging it is in Mailpit.
5. Open the link, choose a password and enrol an authenticator. Then remove `OPERATOR_BOOTSTRAP_EMAIL`.

The admin sign-in page accepts connections from any network. Anyone can attempt sign-in and repeated failures can lock a staff account. Use **Platform Settings ? Security ? Allowed networks** to restrict access in the application.

For an existing installation, remove the unused `ADMIN_ALLOWED_IPS` entry from the release `.env`. After updating the release files, run `docker compose up -d --no-deps --force-recreate caddy` to load the new proxy configuration. Existing application network settings still apply.

To switch the site off, remove `:compose.admin.yaml`, `OPERATOR_DB_PASSWORD` and `OPERATOR_BOOTSTRAP_EMAIL` (the API refuses to start with the last one alone), then run `docker compose up -d --remove-orphans`. Background: [deployment §4.1](../../docs/architecture/deployment.md#41-operator-console).

**Locked out by the platform settings.** When the allowed networks or another security setting keep every administrator out, put the security settings back to their defaults on the server. Accounts and sessions stay, and the log keeps your reason:

```sh
docker compose exec -e OPERATOR_REASON="why this is needed" api node apps/api/dist/operator-console/super-admin-command.js reset-security
```

A Super Admin who lost the password or the authenticator uses `recover` instead, with `OPERATOR_EMAIL` as well.

## Demo data

```sh
docker compose run --rm demo
```

This loads **Fernhill & Wren**, a fictional London design agency, in about 30 seconds: 12 companies, 22 contacts,
12 leads (two converted, two disqualified), 17 deals across the pipeline (four won, two lost), about 75 activities
over the last eight weeks, tasks that are overdue, due today and upcoming, 10 meetings and 8 support tickets with
working hours and targets. Sign in with `DEMO_EMAIL` and
`DEMO_PASSWORD` from `.env` (by default `alex.morgan@fernhillwren.example`, the Owner).

- On your machine three teammates also join, through the invitation emails that Mailpit catches: Priya Nandakumar
  (Manager), Tomás Reyes and Hannah Becker (Reps), in two teams. They sign in with the same password, so you can see
  what each role sees.
- On a server with a real email provider no invitations are sent (they would go to invented addresses), and the Owner
  holds every record.
- Everything goes through the API, so the audit log, deal history, reports and background jobs show it like any other
  work. Afterwards the dates of deals, leads, companies and contacts are spread over the past weeks. Deal history can't
  be changed by anyone, so on a deal's page its entries keep the day of loading.
- To keep the demo looking fresh, move its dates forward every day (`crontab -e`). The deal won last is then won that
  day, so the dashboard's current month is never empty. A second run on the same day changes nothing:
  `10 0 * * * cd /opt/folio/infrastructure/release && docker compose run --rm --no-deps -T --entrypoint node demo packages/database/dist/demo-dates.js >> /var/log/folio-demo-dates.log 2>&1 </dev/null`
- Every name, address, email domain (`.example`) and phone number (the UK drama range 020 7946 0xxx) is invented.
- **"Try the demo" button.** Set `DEMO_VISITOR_EMAIL` to an address nobody uses (for example
  `visitor@fernhillwren.example`), run the command above, then `docker compose up -d --wait`. The home page and the
  sign-in page then let anyone look around the demo workspace without an account; the server refuses every change. Empty
  the setting and run `up` again to turn it off.
- Running it again adds only the meetings and tickets a workspace from before them lacks, and nothing else. A plan
  without the calendar or support gets none. It also brings the demo visitor's rights up to date, so run it after an
  update. To start over on a demo-only stack:
  `docker compose down --volumes`, `docker compose up -d --wait`, then run the demo again.
- Keep demo data off an instance that real customers use.

## On a server

For staging, follow the [environment guide](../../README.md#local-staging-and-production). The steps below use production email.

Step by step for Azure, AWS, Google Cloud and other hosts, with troubleshooting: [DEPLOY.md](../../DEPLOY.md). In short:

1. Point a DNS A record (for example `crm.example.com`) at the server, and open ports 80 and 443. Caddy needs both to
   obtain the certificate.
2. Copy this repository to the server (for example `git clone` into `/opt/folio`).
3. `node init-env.mjs --env production --domain crm.example.com`. Then edit `.env` and fill in the email provider: `SMTP_HOST`,
   `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `MAIL_FROM_ADDRESS`. Sign-up and password reset send email, so the
   stack refuses to start without them. Set `chmod 600 .env` and keep a copy of the passwords in a password manager.
4. `docker compose up -d --build --wait`, then open `https://crm.example.com`.
5. When HTTPS works, set `FOLIO_HSTS=max-age=31536000` in `.env` and run `docker compose up -d caddy`.
6. Schedule backups (below) and copy them off the server.

To build somewhere else instead of on the server, build the images there, then move them with `docker save` and
`docker load` or a registry. Tag them with the value of `FOLIO_TAG`:

```sh
docker build -f infrastructure/docker/Dockerfile --target server -t folio-server:<tag> .   # from the repository root
docker build -f infrastructure/docker/Dockerfile --target web    -t folio-web:<tag> .
docker build -f infrastructure/docker/Dockerfile --target admin  -t folio-admin:<tag> .    # only with the platform admin
```

## Settings

All settings are in `.env`, written by `init-env.mjs`. Each process checks its settings at start and refuses to run
with missing or invalid values; `docker compose logs <service>` says which.

| Setting | Meaning |
|---|---|
| `FOLIO_DOMAIN`, `WEB_ORIGIN` | The host name, and the exact URL people open (with the port when it is not 443) |
| `CADDY_TLS` | Empty for automatic certificates; `tls internal` for localhost |
| `HTTPS_PORT`, `HTTP_PORT` | Ports published on the host |
| `FOLIO_HSTS` | `max-age=0` until HTTPS is confirmed, then `max-age=31536000` |
| `FOLIO_TAG` | Image tag. Use the commit (`git rev-parse --short HEAD`) so that the previous images stay for a rollback |
| `POSTGRES_PASSWORD`, `MIGRATION_PASSWORD`, `APP_DB_PASSWORD`, `RELAY_DB_PASSWORD`, `ERASURE_DB_PASSWORD`, `REDIS_PASSWORD` | Generated. The database keeps the values it was created with: changing them here alone locks the apps out (see "Change a password") |
| `SMTP_*`, `MAIL_FROM_ADDRESS`, `MAIL_FROM_NAME` | Email provider. Port 587 uses STARTTLS and 465 TLS; unencrypted email is refused |
| `CLAMAV_HOST`, `FILE_MAX_MIB`, `FILE_WORKSPACE_MIB` | Optional. The malware scanner (`clamav`, in this stack), the largest file (25) and the files of one workspace (5120), both in MiB. Files are not offered when `CLAMAV_HOST` is set and empty |
| `FLAG_ENVIRONMENT` | `production` or `staging`: which switches of a feature flag count on this server. `init-env.mjs` writes it; `production` when not set |
| `BILLING_ENABLED`, `BILLING_TRIAL_DAYS`, `BILLING_GRACE_DAYS`, `STRIPE_*` | Optional; billing is off when not set. Before switching it on, write the plans (below) and set the Stripe keys ([note](../../docs/integrations/providers/stripe.md)) |
| `COMPOSE_FILE` | Which Compose files run. On local and staging it adds `compose.local.yaml` (the mail catcher); `compose.admin.yaml` adds the [platform admin](#platform-admin) |

## Releasing a new version

```sh
git pull                                   # or check out the release commit
bash backup.sh                             # backup before every release
# set FOLIO_TAG in .env to the new commit, e.g. FOLIO_TAG=$(git rev-parse --short HEAD)
docker compose up -d --build --wait        # migrations run before the apps restart
```

Migrations only add to the schema, so the previous version still runs on the new schema.

**Once, on a stack from before workspace erasure:** add a new secret as `ERASURE_DB_PASSWORD` to `.env`, then create its
role before the release:

```sh
docker compose up -d --wait postgres
docker compose exec postgres sh -c 'psql -U postgres -d "$POSTGRES_DB" -f /docker-entrypoint-initdb.d/30-erasure-role.sql'
```

**Once, on a stack from before the operator console:** the same with `40-operator-role.sql`. `OPERATOR_DB_PASSWORD` may stay
empty; the console is then off.

**Rollback:** set `FOLIO_TAG` back to the previous tag and run `docker compose up -d --wait` (no `--build`). The
schema is never rolled back. If data was damaged, restore a backup.

## Plans

```sh
docker compose run --rm plans                                                                          # the samples
docker compose run --rm -v "$PWD/plans.json:/plans.json:ro" -e BILLING_PLANS_FILE=/plans.json plans    # your own
```

Run it before `BILLING_ENABLED=true` and after every change of the file. Repeating it changes nothing. Once an administrator chose another default plan under Platform Settings, or a plan was changed in the platform admin, the file is refused, so that it cannot undo that.

## Backups and restore

```sh
bash backup.sh                               # writes backups/folio-<time>.dump; deletes backups older than 30 days
bash restore.sh backups/folio-<time>.dump    # replaces ALL data; asks you to type "restore"
```

- Nightly on Linux (`crontab -e`): `15 2 * * * cd /opt/folio/infrastructure/release && bash backup.sh`
- Copy `backups/` off the server (object storage, another machine). Set `BACKUP_AGE_RECIPIENT` to an
  [age](https://age-encryption.org) public key to encrypt each backup, and keep the private key elsewhere.
- `restore.sh` stops the apps, makes a safety backup of the current data, restores in one transaction (a failure
  changes nothing), runs migrations, erases again every workspace that was erased since the backup, and starts
  everything again. If a step fails the apps stay stopped. Practise a restore before you rely on it.
- `backups/erasures.jsonl` lists erased workspaces (IDs and times only). Keep it with every copy of the backups: without
  it, a restore on a new server brings erased customers back. It is not encrypted and never deleted.
- Redis is not backed up: pending background work is kept in PostgreSQL and re-queued when the worker starts.

## Everyday operations

| Task | Command |
|---|---|
| Status | `docker compose ps` |
| Logs | `docker compose logs -f api worker` |
| Restart one service | `docker compose restart api` |
| Failed background work | `docker compose exec worker node apps/api/dist/operations/events-command.js list`, then `... replay <event-id> <handler>` after fixing the cause |
| Smoke test | `docker compose run --rm operator create-smoke-account` once, then from the repository root `SMOKE_EMAIL=... SMOKE_PASSWORD=... node infrastructure/staging/smoke.mjs https://<host>` (values from `.env`; on localhost add `NODE_EXTRA_CA_CERTS=infrastructure/release/caddy-root.crt`) |
| Database shell | `docker compose exec postgres sh -c 'psql -U postgres -d "$POSTGRES_DB"'` |

### Change a password

Database role passwords live inside the database. Change both places, then restart:

```sh
docker compose exec postgres sh -c 'psql -U postgres -d "$POSTGRES_DB" -c "ALTER ROLE folio_app PASSWORD '"'"'<new>'"'"'"'
# put the same value in APP_DB_PASSWORD in .env, then:
docker compose up -d --wait
```

The roles are `folio_app` (`APP_DB_PASSWORD`), `folio_migrator` (`MIGRATION_PASSWORD`), `folio_relay`
(`RELAY_DB_PASSWORD`) and `folio_erasure` (`ERASURE_DB_PASSWORD`). `REDIS_PASSWORD` and the SMTP values need only the `.env` change and `docker compose up -d`.

## Known limits

- One server, so a release or restart briefly interrupts users.
- Metrics (API port 9464, worker port 3002) are on the internal network only; nothing scrapes them unless you add a
  Prometheus container (rules in `infrastructure/monitoring`).
