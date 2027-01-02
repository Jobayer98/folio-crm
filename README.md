# Folio CRM

Folio is a **multi-tenant CRM for small sales teams**. Sales reps can track leads, schedule follow-ups and manage deals in one workspace. Managers can see where deals stall and forecast revenue from the same records.

**[Live demo](https://crm.jocode.live)** · [Product tour](#explore-the-demo) · [Architecture](#architecture) · [Performance](#performance) · [Run locally](#local-staging-and-production) · [Developer setup](#development)

Built with **TypeScript, React, Next.js, Node.js, NestJS, PostgreSQL and Redis**.

[![The Fernhill & Wren deals board shows each deal's owner, value and expected close date, grouped by sales stage.](docs/images/deals-board.png)](https://crm.jocode.live)

## Explore the demo

Select **Try the demo** on the [home page](https://crm.jocode.live). No registration is required. The public staging site gives you read-only access to **Fernhill & Wren**, a fictional design agency.

1. Open **Deals → Board** and find **Website redesign** under **Negotiation**. Compare its value and expected close date with the other deals in that stage.
2. Open **Dashboard** and compare **Open pipeline value** with **Weighted forecast**. The forecast accounts for the probability of winning a deal at each stage.
3. Open **Reports → Stage duration** to see how long deals spend in each stage.

<details>
<summary>View the sales dashboard</summary>

![Dashboard showing the open pipeline, weighted forecast, win rate and sales by stage for Fernhill & Wren.](docs/images/dashboard.png)

</details>

## What teams can do

| Workflow | In Folio |
| --- | --- |
| Capture leads | Collect inquiries through web forms or the API, check for duplicates and route leads to reps. |
| Manage sales | Convert a qualified lead into a contact, company and deal. Move deals on the board by dragging or using the keyboard. |
| Coordinate follow-ups | Review calls, emails and notes on a customer timeline. Assign tasks, schedule meetings and track support tickets. |
| Automate work | Build rules with triggers, conditions and actions. Test a rule against a record and inspect its run history. |
| Review results | Compare win rates, forecast revenue and identify slow stages in the sales funnel. |

## Architecture

Each business has a private workspace. The NestJS API runs as a **modular monolith**. Each module owns its tables, and modules communicate through [public interfaces](docs/architecture/module-registry.md).

| Component | Responsibility |
| --- | --- |
| [Web app](apps/web) and [admin console](apps/admin) | Separate Next.js applications for sales teams and platform administrators. The CRM uses React, Tailwind CSS and TanStack Query. |
| [API](apps/api/src) | NestJS handles REST requests, validation, permissions and business rules. [OpenAPI contracts](docs/openapi/README.md) generate [TypeScript client types](packages/api-client). |
| [Database](packages/database) | PostgreSQL 16 stores business records, audit entries and pending events. Drizzle manages schema changes. |
| [Worker](apps/worker) | BullMQ and Redis 7 run background jobs for email, notifications and imports. |
| [Release stack](infrastructure/release/README.md) | Docker Compose runs the services behind Caddy, which handles HTTPS. |

### What happens when a rep moves a deal?

1. **Check access.** The API verifies workspace membership and record permissions. PostgreSQL [row-level security](packages/database/migrations/0017_deals_rls.sql) enforces workspace isolation at the database layer.
2. **Save the change.** The [Sales module](apps/api/src/sales/deals.ts) writes the new stage, stage history, audit entry and pending event in one transaction. If any write fails, the whole change rolls back.
3. **Process the event.** After commit, the worker relays the event to the queue. This **Transactional Outbox** pattern keeps a committed change and its event together even if the queue is temporarily unavailable.

### Third-party integrations

The shared inbox uses the [Adapter pattern](apps/api/src/communication/adapters.ts) to send and sync email through a common interface. The [Gmail](apps/api/src/communication/adapters/email/gmail.ts) and [Microsoft 365](apps/api/src/communication/adapters/email/microsoft.ts) adapters handle OAuth 2.0 and the differences between the Gmail API and Microsoft Graph.

Public mailbox connections depend on provider verification. [Stripe billing](docs/integrations/providers/stripe.md) is optional and implemented in test mode. See [release readiness](docs/governance/readiness-checklist.md) for the remaining rollout steps.

## Performance

These are **local benchmark results** from December 2026. The API, worker, PostgreSQL, Redis and load generator shared one four-core laptop. The 95th percentile (p95) is the time within which 95% of requests finished.

| Test | Result |
| --- | --- |
| List and filter 100,000 conversations | After adding a composite index and disabling PostgreSQL JIT compilation, p95 fell from **600–1,000 ms to 43–191 ms** across the queries tested. |
| Deliver a notification during six concurrent imports | Moving imports to a separate queue reduced the delay from **over 60 seconds to 3.4 seconds**. |
| Run the API for one hour under sustained load | **89,160 requests**, **zero failures**, **90 ms p95** and **119 ms p99**. |

Two workloads missed their targets. Searching across 200,000 emails took 380–620 ms. For a 10,000-row import, validation and commit each took over four minutes.

[Full results and test conditions](docs/review-log.md#2026-12-24--m22-c02-load-and-soak-tests-d204) · [Benchmark scripts](apps/api/benchmarks)

## Local, staging and production

### Run locally with Docker

Use **Node.js 22.15.0** and **Docker Compose 2.20 or later**. From the repository root, run the following on a fresh checkout. Skip `init-env.mjs` if you already have a release `.env`.

```sh
cd infrastructure/release
node init-env.mjs --env local
docker compose config --quiet
docker compose up -d --build --wait
docker compose run --rm demo
```

Open [https://localhost](https://localhost) and sign in with `DEMO_EMAIL` and `DEMO_PASSWORD` from `infrastructure/release/.env`. This local account can edit the [sample workspace](infrastructure/release/README.md#demo-data). To start with an empty workspace, skip the demo command, register and verify your email in [Mailpit](http://localhost:8025).

See [local certificate and port setup](infrastructure/release/README.md#on-your-machine) if your browser warns about HTTPS or ports 80 and 443 are busy. Run `docker compose down` from the same directory to stop the stack and keep its data.

<details>
<summary>Set up a staging or production host</summary>

Use a separate host for each environment. [Prepare DNS and HTTPS](DEPLOY.md#3-prepare-the-server), then choose one command in `infrastructure/release` on a fresh host. Replace the example domain with your own.

| Environment | Setup command | Email |
| --- | --- | --- |
| Staging | `node init-env.mjs --env staging --domain staging.example.com` | Mailpit by default |
| Production | `node init-env.mjs --env production --domain crm.example.com` | [Configure SMTP](DEPLOY.md#4-install-folio) before starting |

Keep each host's `.env` private and back it up separately. Never copy it between environments. Use only test data and test credentials on staging. Before a production release, get approval and back up existing data.

```sh
docker compose config --quiet
docker compose up -d --build --wait
```

Open your HTTPS address, register and check the verification email. For staging with Mailpit, open an SSH tunnel with `ssh -L 8026:127.0.0.1:8025 user@staging.example.com` and visit [localhost:8026](http://localhost:8026) while the tunnel is open.

[Deployment guide](DEPLOY.md) · [Backup and restore](infrastructure/release/README.md#backups-and-restore)

</details>

## Development

The monorepo uses **pnpm workspaces** and **Turborepo**. To work on the code, run the apps from source with PostgreSQL, Redis and Mailpit in Docker.

<details>
<summary>Install dependencies and start the development servers</summary>

Use Node.js 22.15.0, pnpm 12.14.0 (`npm install --global pnpm@12.14.0`) and Docker with Compose. Start at the repository root. Copy the example files only if you don't already have local environment files.

```sh
cp .env.example .env                   # development-only values
cp .env.infra.example .env.infra
pnpm install --frozen-lockfile
docker compose --env-file .env --env-file .env.infra --profile mail up -d --wait
pnpm db:migrate
pnpm build
```

Start each process in its own terminal. Set `NODE_ENV=development` in the API terminal first (`export NODE_ENV=development` in Bash or `$env:NODE_ENV = "development"` in PowerShell).

```sh
pnpm --filter @folio/api start         # API     http://127.0.0.1:3001
pnpm --filter @folio/web start         # Web     http://127.0.0.1:3000  (or pnpm dev for hot reload)
pnpm --filter @folio/worker start      # Worker  sends email, runs background jobs
pnpm --filter @folio/admin start       # Platform admin  http://127.0.0.1:3003  (optional, see below)
```

Open the [web app](http://127.0.0.1:3000) and check [Mailpit](http://127.0.0.1:58025) for verification emails. The API exposes [Swagger UI](http://127.0.0.1:3001/api/docs) in development, plus [liveness](http://127.0.0.1:3001/api/v1/health/live) and [readiness](http://127.0.0.1:3001/api/v1/health/ready) checks.

For file attachments, add `--profile files` alongside `--profile mail` and set `BLOB_DIR`, `CLAMAV_HOST` and `CLAMAV_PORT` as described in [.env.example](.env.example). To stop the services without removing data, run `docker compose --env-file .env --env-file .env.infra --profile mail down`. Include `--profile files` if you enabled it.

</details>

### First Super Admin

<details>
<summary>Set up the optional local admin console</summary>

1. Start the API in development mode, the worker and the admin site. An empty local console automatically invites `admin@folio.test`.
2. In [Mailpit](http://127.0.0.1:58025), open **Your invitation to Folio Admin**. Follow the link within 72 hours, choose a password and set up your authenticator.
3. Sign in at [Platform Admin](http://127.0.0.1:3003/login). Restarting leaves all accounts and invitations unchanged.

To change the initial address before first start, set `OPERATOR_BOOTSTRAP_EMAIL` in `.env`. Leave its value empty to disable setup. The console itself needs `OPERATOR_DB_PASSWORD` and the `folio_operator` role.

For an expired first invitation, set `OPERATOR_EMAIL` and `OPERATOR_NAME` and run `node --env-file=../../.env dist/operator-console/super-admin-command.js invite-first` from `apps/api`. Keep the replacement link private. For staging and production, see [platform admin](infrastructure/release/README.md#platform-admin).

</details>

## Commands

[GitHub Actions](.github/workflows/ci.yml) checks API compatibility, runs tests against disposable services, rehearses migrations and scans release images with Trivy.

<details>
<summary>Development and maintenance commands</summary>

| Command | Purpose |
|---|---|
| `pnpm lint` | Run Biome with warnings treated as errors |
| `pnpm typecheck` | Check TypeScript across all packages |
| `pnpm test` | Integration and browser tests against disposable Docker services |
| `pnpm build` | Build every app and package |
| `pnpm architecture:check` | Module boundary rules |
| `pnpm db:generate` / `pnpm db:migrate` | Create or apply migrations (forward-only) |
| `pnpm billing:stripe-check` | Verify billing flows with a [Stripe test account](docs/integrations/providers/stripe.md#check-a-real-test-account) |
| `pnpm billing:plans` | Set up the first plans from the plan file (samples by default). Later changes happen in the platform admin |
| `pnpm api:lint` / `pnpm api:bundle` / `pnpm api:generate` / `pnpm api:check` | OpenAPI contract workflow ([guide](docs/openapi/README.md)) |
| `pnpm audit --audit-level high` | Dependency audit |
| `pnpm docs:check` | Documentation links and traceability |

</details>

### Verify the checkout

With Docker running, install Chromium once using `pnpm --filter @folio/api exec playwright install chromium`. Run these checks before review.

```sh
pnpm lint && pnpm typecheck && pnpm architecture:check
pnpm build && pnpm test
pnpm openapi && git diff --exit-code -- docs/openapi.json packages/contracts/openapi.d.ts
pnpm api:check
pnpm audit --audit-level high
pnpm docs:check
```

## Project layout

<details>
<summary>Browse the monorepo structure</summary>

```text
apps/
  web/        Next.js App Router UI
  admin/      Platform administration console
  api/        NestJS API with one folder per business module
  worker/     Outbox relay and background jobs
packages/
  config/     Environment validation
  contracts/  Shared wire validation (Zod)
  database/   Drizzle schema, migrations, pool
  api-client/ Generated TypeScript API types
  events/     Event contracts
infrastructure/
  docker/     Application Dockerfile
  release/    Self-hosted Docker stack, backups, demo data
docs/         Requirements, architecture, module specifications, decisions
```

</details>

## Documentation

- [Architecture](docs/architecture.md) and the [module registry](docs/architecture/module-registry.md)
- [Requirements](docs/requirements.md) and [scope](docs/product/scope.md)
- [Progress](docs/progress.md) and [decisions](docs/decisions.md)
- [Security](docs/security.md), [testing](docs/testing.md) and [engineering standards](docs/engineering-standards.md)

## Troubleshooting

<details>
<summary>Local development ports, passwords and missing database roles</summary>

- **Connection refused (`ECONNREFUSED`)** — Check `docker compose --env-file .env --env-file .env.infra ps` and the configured ports. The defaults are web 3000, API 3001, PostgreSQL 55432 and Redis 56379.
- **PostgreSQL `28P01` (bad password)** — Passwords are set when the volume is created. If you change one in `.env`, update the corresponding database role (`folio_migrator` for migrations or `folio_app` for the app).
- **Missing database role during migration** — Older volumes may predate a required role. Add the matching variable in `.env`, restart the services and run the corresponding initialization script once.

| Role | Variable | Script |
| --- | --- | --- |
| `folio_relay` | `RELAY_DB_PASSWORD` | `20-relay-role.sql` |
| `folio_erasure` | `ERASURE_DB_PASSWORD` | `30-erasure-role.sql` |
| `folio_operator` | `OPERATOR_DB_PASSWORD` | `40-operator-role.sql` |

For example, to add the relay role, run the following from the repository root. For another role, substitute its script name.

```sh
docker compose --env-file .env --env-file .env.infra exec postgres sh -c 'psql -U postgres -d "$POSTGRES_DB" -f /docker-entrypoint-initdb.d/20-relay-role.sql'
pnpm db:migrate
```

</details>
