# Folio CRM

A multi-tenant CRM for small businesses, such as agencies, retailers and small B2B teams.

- **Customers and leads:** companies, contacts, and leads with assignment, qualification and conversion
- **Sales:** pipelines, deals and a drag-and-drop board
- **Engagement:** activity timelines, tasks and email reminders
- **Insight:** filters, global search, a dashboard, reports and an audit log
- **Workspaces:** members, roles, teams and invitations, with tenant isolation enforced in the database

**Stack:** Next.js web app, NestJS API, a background worker, PostgreSQL 16 and Redis 7, in a pnpm and Turborepo monorepo.

## Quick start (Docker)

Runs the production build locally. Requires Docker and Node 22.

```sh
cd infrastructure/release
node init-env.mjs                      # once: writes .env with generated secrets
docker compose up -d --build --wait    # build, migrate and start
docker compose run --rm demo           # optional: load a fictional demo workspace
```

| | |
|---|---|
| App | https://localhost |
| Mail catcher | http://localhost:8025 |
| Demo sign-in | `DEMO_EMAIL` and `DEMO_PASSWORD` in `infrastructure/release/.env` |

To put it on a server (Azure, AWS, Google Cloud or any Linux host), follow the [deployment guide](DEPLOY.md). Day-to-day operations are in the [release runbook](infrastructure/release/README.md).

## Development

**Prerequisites:** Node 22.15.0, pnpm 12.14.0 (`npm install --global pnpm@12.14.0`), and Docker with Compose.

```sh
cp .env.example .env                   # development-only values
cp .env.infra.example .env.infra
pnpm install --frozen-lockfile
docker compose --env-file .env --env-file .env.infra up -d --wait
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
- **Mailpit:** add `--profile mail` to the `docker compose` command to start the local mail catcher.
- **Files on records:** add `--profile files` to start the malware scanner, and set `BLOB_DIR`, `CLAMAV_HOST` and `CLAMAV_PORT` in `.env` (see `.env.example`). Without them files are not offered.
- **Platform admin:** off until `OPERATOR_DB_PASSWORD` is in `.env` and the role `folio_operator` exists (see Troubleshooting). Make the first Super Admin with `node --env-file=../../.env dist/operator-console/super-admin-command.js invite-first` in `apps/api`, with `OPERATOR_EMAIL` and `OPERATOR_NAME` set. It prints a link that works once.
- **Stop:** `docker compose --env-file .env --env-file .env.infra down` stops the services and keeps the data.

## Commands

| Command | Purpose |
|---|---|
| `pnpm lint` | Biome lint; warnings fail |
| `pnpm typecheck` | TypeScript across all packages |
| `pnpm test` | Integration and browser tests against disposable Docker services |
| `pnpm build` | Build every app and package |
| `pnpm architecture:check` | Module boundary rules |
| `pnpm db:generate` / `db:migrate` | Create or apply migrations (forward-only) |
| `pnpm billing:plans` | Write the plans of the plan file to the database (samples by default) |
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
