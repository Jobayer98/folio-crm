# Folio CRM

A multi-tenant CRM for small businesses, such as agencies, retailers and small B2B teams.

- **Customers and leads:** companies, contacts, and leads with assignment, qualification and conversion
- **Sales:** pipelines, deals and a drag-and-drop board
- **Engagement:** activity timelines, tasks and email reminders
- **Insight:** filters, global search, a dashboard, reports and an audit log
- **Workspaces:** members, roles, teams and invitations, with tenant isolation enforced in the database

**Stack:** Next.js web app, NestJS API, a background worker, PostgreSQL 16 and Redis 7, in a pnpm and Turborepo monorepo.

## Local, staging and production

Use Node 22 and Docker Compose. Run each environment on its own host. For servers, [set up DNS and HTTPS ports](DEPLOY.md#3-prepare-the-server) and replace the example domains below.

**1. Choose your environment.** From the project root, run `cd infrastructure/release`. For a fresh install, choose one command below. If you already have a release `.env`, skip to step 2.

| Environment | Setup command | Email |
|---|---|---|
| Local | `node init-env.mjs --env local` | [Mailpit](http://localhost:8025) |
| Staging | `node init-env.mjs --env staging --domain staging.example.com` | Mailpit on the staging server |
| Production | `node init-env.mjs --env production --domain crm.example.com` | [Fill in SMTP settings](DEPLOY.md#4-install-folio) in `.env` before starting |

Keep each host’s `.env` private and back it up separately from the database. Never copy it between environments. Use only test data and test credentials on staging.

**2. Start and check the app.** For production, get approval and back up existing data first.

```sh
docker compose config --quiet
docker compose up -d --build --wait
```

Open [localhost](https://localhost) or your server’s HTTPS address. Register and check for the verification email.

For staging mail, run `ssh -L 8026:127.0.0.1:8025 user@staging.example.com` on your computer with your SSH login. Keep it open and visit [localhost:8026](http://localhost:8026).

[Local certificate and demo sign-in](infrastructure/release/README.md#on-your-machine) · [Deployment and backups](DEPLOY.md) · [Development with hot reload](#development)

## Development

**Prerequisites:** Node 22.15.0, pnpm 12.14.0 (`npm install --global pnpm@12.14.0`), and Docker with Compose.

```sh
cp .env.example .env                   # development-only values
cp .env.infra.example .env.infra
pnpm install --frozen-lockfile
docker compose --env-file .env --env-file .env.infra --profile mail up -d --wait
pnpm db:migrate
pnpm build
```

Start each process in its own terminal, with `NODE_ENV=development` set for the API:

```sh
pnpm --filter @folio/api start         # API     http://127.0.0.1:3001
pnpm --filter @folio/web start         # Web     http://127.0.0.1:3000  (or `pnpm dev` for hot reload)
pnpm --filter @folio/worker start      # Worker  sends email, runs background jobs
pnpm --filter @folio/admin start       # Platform admin  http://127.0.0.1:3003  (optional, see below)
```

- **Health:** `/api/v1/health/live` and `/api/v1/health/ready`
- **API docs (development only):** http://127.0.0.1:3001/api/docs
- **Local email** goes to [Mailpit](http://127.0.0.1:58025).
- **Files on records:** add `--profile files` to start the malware scanner, and set `BLOB_DIR`, `CLAMAV_HOST` and `CLAMAV_PORT` in `.env` (see `.env.example`). Without them files are not offered.
- **Stop** with `docker compose --env-file .env --env-file .env.infra --profile mail down` to keep the data.

### First Super Admin

1. Start the API in development mode, the worker and the admin site. An empty local console automatically invites `admin@folio.test`.
2. In [Mailpit](http://127.0.0.1:58025), open **Your invitation to Folio Admin**. Follow the link within 72 hours, choose a password and set up your authenticator.
3. Sign in at [Platform Admin](http://127.0.0.1:3003/login). Restarting leaves all accounts and invitations unchanged.

To change the initial address before first start, set `OPERATOR_BOOTSTRAP_EMAIL` in `.env`. Leave its value empty to disable setup. The console itself needs `OPERATOR_DB_PASSWORD` and the `folio_operator` role.

For an expired first invitation, set `OPERATOR_EMAIL` and `OPERATOR_NAME` and run `node --env-file=../../.env dist/operator-console/super-admin-command.js invite-first` from `apps/api`. Keep the replacement link private. For staging and production, see [private admin setup](infrastructure/release/README.md#private-admin-setup).

## Commands

| Command | Purpose |
|---|---|
| `pnpm lint` | Biome lint; warnings fail |
| `pnpm typecheck` | TypeScript across all packages |
| `pnpm test` | Integration and browser tests against disposable Docker services |
| `pnpm build` | Build every app and package |
| `pnpm architecture:check` | Module boundary rules |
| `pnpm db:generate` / `db:migrate` | Create or apply migrations (forward-only) |
| `pnpm billing:stripe-check` | Try the money flows against a Stripe test account ([how](docs/integrations/providers/stripe.md#check-a-real-test-account)) |
| `pnpm billing:plans` | Set up the first plans from the plan file (samples by default). Later changes happen in the platform admin |
| `pnpm api:lint` / `api:bundle` / `api:generate` / `api:check` | OpenAPI contract workflow ([guide](docs/openapi/README.md)) |
| `pnpm audit --audit-level high` | Dependency audit |
| `pnpm docs:check` | Documentation links and traceability |

Browser tests need Chromium once: `pnpm --filter @folio/api exec playwright install chromium`.

### Verify the checkout

Run before every review, with Docker running:

```sh
pnpm lint && pnpm typecheck && pnpm build && pnpm test
pnpm openapi && git diff --exit-code -- docs/openapi.json packages/contracts/openapi.d.ts
pnpm api:check
pnpm audit --audit-level high
```

## Project layout

```
apps/
  web/        Next.js App Router UI
  api/        NestJS API: one folder per bounded context
  worker/     Outbox relay and background jobs
packages/
  config/     Environment validation
  contracts/  Shared wire validation (Zod)
  database/   Drizzle schema, migrations, pool
  api-client/ Generated OpenAPI client
  events/     Event contracts
infrastructure/
  docker/     Production Dockerfile
  release/    Self-hosted Docker stack, backups, demo data
docs/         Requirements, architecture, module specifications, decisions
```

## Documentation

- [Architecture](docs/architecture.md) and the [module registry](docs/architecture/module-registry.md)
- [Requirements](docs/requirements.md) and [scope](docs/product/scope.md)
- [Progress](docs/progress.md) and [decisions](docs/decisions.md)
- [Security](docs/security.md), [testing](docs/testing.md) and [engineering standards](docs/engineering-standards.md)

## Troubleshooting

- **`ECONNREFUSED`:** check `docker compose --env-file .env --env-file .env.infra ps` and the configured ports. Defaults: web 3000, API 3001, PostgreSQL 55432, Redis 56379.
- **PostgreSQL `28P01` (bad password):** passwords are set when the volume is created. After changing one in `.env`, update the matching role (`folio_migrator` for migrations, `folio_app` for the app) or recreate the volume.
- **`pnpm db:migrate` reports a missing relay role:** your database volume predates the relay role. Add `RELAY_DB_PASSWORD` to `.env`, restart the services, then run once:
  `docker compose --env-file .env --env-file .env.infra exec postgres sh -c 'psql -U postgres -d $POSTGRES_DB -f /docker-entrypoint-initdb.d/20-relay-role.sql'`
- **`pnpm db:migrate` says the role `folio_erasure` is missing:** the same, with `ERASURE_DB_PASSWORD` and `30-erasure-role.sql`.
- **`pnpm db:migrate` says the role `folio_operator` is missing:** the same, with `OPERATOR_DB_PASSWORD` and `40-operator-role.sql`.
