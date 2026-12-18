# Folio CRM

Multi-tenant CRM for small businesses: a Next.js web app, a Nest API, a background worker, PostgreSQL and Redis.

## Run the release in Docker

To run Folio as it ships, with no Node toolchain beyond Node 22 for the setup script:

```sh
cd infrastructure/release
node init-env.mjs                      # once; add --domain crm.example.com on a server
docker compose up -d --build --wait
```

Open https://localhost. Mail is caught at http://localhost:8025. `docker compose run --rm demo` loads a fictional demo workspace; sign in with `DEMO_EMAIL` and `DEMO_PASSWORD` from `infrastructure/release/.env`. Server setup, releases, backups and restore: [infrastructure/release/README.md](infrastructure/release/README.md).

The rest of this file is for development.

## Start from a fresh clone

Use Node 22.15.0, pnpm 12.14.0, Git and Docker with Compose and Linux containers. Run the commands from the checkout root. Default loopback ports are 3000 (web), 3001 (API), 55432 (PostgreSQL) and 56379 (Redis). Commands below use PowerShell. On Linux or macOS, use `cp` for `Copy-Item` and `export NODE_ENV=development` to set the development environment.

1. Check `node --version`, `pnpm --version`, `docker version` and `docker compose version`. To install the pinned package manager, use `npm install --global pnpm@12.14.0`. On Windows, `pnpm.cmd` also works.
2. Create the local files on first setup. Keep existing files when restarting. The example passwords are development fixtures. Keep bootstrap and migration credentials in `.env.infra`.

   ```powershell
   Copy-Item .env.example .env
   Copy-Item .env.infra.example .env.infra
   pnpm install --frozen-lockfile
   docker compose --env-file .env --env-file .env.infra up -d --wait
   pnpm db:migrate
   pnpm db:seed
   pnpm build
   ```

   A database volume created before 2026-12-12 has no relay role, and `pnpm db:migrate` says so. Add `RELAY_DB_PASSWORD=local-relay-only` to `.env`, run `docker compose --env-file .env --env-file .env.infra up -d --wait`, then once:

   ```powershell
   docker compose --env-file .env --env-file .env.infra exec postgres sh -c 'psql -U postgres -d $POSTGRES_DB -f /docker-entrypoint-initdb.d/20-relay-role.sql'
   ```

   Expect healthy containers, a current migration journal, a successful connection with zero seed fixtures, and a successful workspace build.

3. In one terminal run `$env:NODE_ENV='development'` and `pnpm --filter @folio/api start`. In a second terminal run `pnpm --filter @folio/web start`. Open `http://127.0.0.1:3000/` for the Folio CRM page. In a third terminal run `pnpm --filter @folio/worker start`: it sends every email (sign-up, password reset, invitations, reminders) and runs background jobs until you stop it (health: `http://127.0.0.1:3002/health/ready`).
4. Request the probes from a third terminal. Both return HTTP 200 and `{"data":{"status":"ok"}}` when dependencies are healthy.

   ```powershell
   curl.exe -i http://127.0.0.1:3001/api/v1/health/live
   curl.exe -i http://127.0.0.1:3001/api/v1/health/ready
   ```

   Liveness checks the API process. Readiness checks PostgreSQL with the application role and pings Redis with authentication. Either dependency failing returns HTTP 503 with a generic error and request ID. Unexpected query parameters return 400. Development API documentation is available at `http://127.0.0.1:3001/api/docs` and `/api/docs-json`. If another API is already using port 3001, set `$env:API_PORT='3002'` before starting this one and use the address printed at startup.
5. Stop the web and API processes with Ctrl+C. Run `docker compose --env-file .env --env-file .env.infra down` to stop the services and retain their volumes.

## Verify the checkout

With Docker running, run:

```sh
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm openapi
git diff --exit-code -- docs/openapi.json packages/contracts/openapi.d.ts
pnpm api:check
pnpm audit --audit-level high
```

For contract authoring, use the modular YAML and the five `api:*` commands in the [OpenAPI guide](docs/openapi/README.md). The `pnpm openapi` command above verifies the existing Nest/Swagger application during the migration.

Tests create disposable Compose projects with separate credentials and exercise dependency failure and recovery. Modular lint, bundling and type generation work offline after dependency installation. CI also regenerates the legacy Nest document during migration, scans history for secrets, compares pull requests against the base branch's API contract and exercises local bootstrap.

## Local connection errors

For `ECONNREFUSED`, check `docker compose --env-file .env --env-file .env.infra ps` and the configured port. Start stopped services with the setup command above. For PostgreSQL `28P01`, check the password for the failing role. PostgreSQL initializes passwords when it creates the volume. If you change a local env password later, synchronize the corresponding role in that database. Migration uses `folio_migrator`; seed and readiness use `folio_app`.
