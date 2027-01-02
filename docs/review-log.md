# Review log — engineering evidence

Status: Living record. Append-only.

This file holds the detailed evidence for each chore review: changed files, exact commands and exit codes, test coverage and manual review steps. It exists so every approval can be audited and reproduced. Product status lives in [progress.md](progress.md).

## How to record a review

For each chore, record: date, chore, status, changed files, migrations, commands and results, manual steps with expected outcomes, known issues, decision IDs, human approval and next chore.

For API chores, also record: the changed module YAML and operation IDs, the regenerated bundle and types, the exact lint, drift and baseline-diff commands, the baseline SHA, runtime request/response and authorization evidence, and a manual Swagger example with its expected status. State explicitly which checks were not applicable and what migration work is outstanding. Command results below describe the tooling in use at the time.

### 2026-12-01 · M01-C01 · REVIEW

Three private applications and four private shared packages are discoverable by pnpm. The web app renders a static Folio CRM heading, the API listens on loopback, and the worker initializes and closes a standalone Nest context. Config supplies the strict TypeScript baseline. Contracts, database and events have manifests ready for their owning chores. Migration count is zero. The smoke tests use local processes and require no credentials or external services.

Files created or modified, relative to the workspace root:

- `.gitignore`, `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `turbo.json`
- `apps/web/{package.json,tsconfig.json,app/layout.tsx,app/page.tsx}`
- `apps/{api,worker}/{package.json,tsconfig.json,src/main.ts}`
- `packages/{config,contracts,database,events}/package.json`, `packages/config/tsconfig.base.json`
- `tests/workspace.test.mjs`, `docs/progress.md`

Verification from the workspace root in Windows PowerShell:

| Command | Exit | Result |
|---|---|---|
| `git status --short --branch` | 1 | This directory has no Git metadata. Git history and a fresh-clone check are unavailable here. |
| `node --version` / `pnpm.cmd --version` | 0 each | v22.15.0 / 12.14.0 |
| `pnpm.cmd install` | 0 | Resolved dependencies and wrote the lockfile. |
| `pnpm.cmd install --frozen-lockfile` | 0 | Accepted the pinned lockfile, including after the final manifest edits. |
| `pnpm.cmd -r list --depth -1` | 0 | Listed the root and all seven private workspace members. |
| `pnpm.cmd typecheck` | 2, then 0 | First run caught CommonJS imports of ESM Nest packages. Declaring the API and worker as ES modules fixed TS1479. All three apps passed. |
| `pnpm.cmd build` | 0 | Three app builds passed. Next prerendered the home page. |
| `node --test tests/workspace.test.mjs` | 0 | Three smoke tests passed, zero skipped. Checked the HTML heading, an unknown API route returning 404, and worker exit. |

Manual review on Node 22.15.0 and pnpm 12.14.0, from the workspace root with ports 3000 and 3001 available:

1. Run `pnpm.cmd install --frozen-lockfile` and `pnpm.cmd -r list --depth -1`. Expect a successful install and the seven members listed above plus the root.
2. Run `pnpm.cmd typecheck`, then `pnpm.cmd build`. Expect three successful tasks for each command.
3. Run `pnpm.cmd --filter @folio/web start`. Open `http://127.0.0.1:3000/` and confirm the page title and heading read “Folio CRM”. Stop with Ctrl+C.
4. Run `pnpm.cmd --filter @folio/api start`. From another terminal run `curl.exe -i http://127.0.0.1:3001/unmapped`. Expect HTTP 404 with JSON containing `statusCode: 404`. Stop the API with Ctrl+C.
5. Run `pnpm.cmd --filter @folio/worker start`. Expect Nest initialization and exit code 0. Run `node --test tests/workspace.test.mjs` to repeat the three runtime checks.

Repository lint and CI belong to M01-C03. Runtime checks cover startup only. Performance targets remain unmeasured. The owner approved M01-C01 on 2026-12-01 under D10.

### 2026-12-01 · M01-C02 · DONE

Owner approved the local PostgreSQL and Redis foundation under D10. Compose binds both services to loopback. The API and worker validate runtime configuration. The bounded Drizzle pool uses a restricted login. A separate migration login initializes the Drizzle journal. M01 has zero CRM tables and zero seed fixtures.

Changed files include the root Compose file, env examples, ignore rules, workspace manifests, lockfile and Turbo configuration, infrastructure/postgres/init.sql, the config and database packages, API and worker bootstraps and manifests, tests/workspace.test.mjs and this tracker.

| Verification command | Result at review |
|---|---|
| `pnpm.cmd install` | Initial exit 1 on dependency build-script policy. Exit 0 after configuring the policy. |
| `pnpm.cmd install --frozen-lockfile` | Exit 0. Lockfile accepted. |
| `pnpm.cmd typecheck` and `pnpm.cmd build` | Exit 0 each. All workspace checks and builds passed. |
| `docker compose --env-file .env.example --env-file .env.infra.example config --quiet` | Exit 0. Compose configuration validated. |
| `pnpm.cmd db:generate` | Exit 0. Empty schema, zero pending changes. |
| `pnpm.cmd db:migrate` and `pnpm.cmd db:seed` | Exit 0 each. Local journal current and runtime login connected. |
| `pnpm.cmd --filter @folio/database test` | Exit 0. Two tests passed, including concurrent migrations, repeat seeds, denied DDL and journal access, wrong credentials, and Redis authentication and persistence settings. |
| `node --test tests/workspace.test.mjs` | Exit 0. Three application startup tests passed. |

Manual review from the workspace root in PowerShell:

1. On a fresh checkout copy `.env.example` to `.env` and `.env.infra.example` to `.env.infra`. Preserve existing local settings. Use consistent migration credentials when both files define them.
2. Run `docker compose --env-file .env --env-file .env.infra up -d --wait`. Expect healthy PostgreSQL and Redis containers.
3. Run `pnpm.cmd db:migrate` twice, then `pnpm.cmd db:seed` twice. Expect migrations current and zero fixtures on each run.
4. Run `docker compose --env-file .env --env-file .env.infra exec -T redis redis-cli PING`. Expect PONG. To stop local services and retain the volumes, run `docker compose --env-file .env --env-file .env.infra down`.

During local review, starting Compose resolved a refused migration connection. Synchronizing the existing runtime role password with the local environment resolved PostgreSQL error 28P01. Both commands then exited 0. A separate disposable Compose check confirmed Redis retained a fixture across restart. The infrastructure chore introduced no API routes or UI components. Pool sizing awaits load measurements. Repository lint and CI belong to M01-C03.

### 2026-12-01 · M01-C03 · DONE

M01-C01 and M01-C02 were approved before work began. The public health probes expose only process and aggregate dependency status. Liveness performs no external calls. Readiness shares concurrent checks, uses bounded PostgreSQL and authenticated Redis calls, and releases probe resources. Invalid query parameters return 400. Dependency failures return a generic 503 with a generated request ID. Both routes are read-only. No migrations, tenant access, seed changes or UI components were introduced.

Changed files:

- API implementation and tests — `apps/api/{package.json,src/main.ts,src/app.ts,src/health.ts,src/generate-openapi.ts,tests/health.test.mjs}`, `tests/workspace.test.mjs`, `packages/config/src/env.ts`, `packages/database/{package.json,src/pool.ts}`
- Contract and client types — `docs/{api-contracts.md,openapi.json}`, `packages/contracts/{package.json,openapi.d.ts}`, `redocly.yaml`
- Tooling and setup — `.github/workflows/ci.yml`, `biome.json`, `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.env.example`, `README.md`, `docs/progress.md`

Local verification used Node 22.15.0, pnpm 12.14.0 and Docker Desktop. A fresh local clone of the approved baseline received the uncommitted C03 source files. It started with clean dependency and build directories, used the pnpm download store, and brought up a disposable Compose project on separate ports.

| Command | Exit | Evidence |
|---|---:|---|
| `pnpm.cmd install --frozen-lockfile` | 0 | Clean install succeeded. During dependency selection, the initial `pnpm.cmd install` exited 1 pending a lifecycle-script decision. The optional Scarf script is disabled. |
| `pnpm.cmd lint`, `pnpm.cmd typecheck`, `pnpm.cmd build` | 0 each | Biome passed, all seven typecheck/build prerequisites passed, and all five workspace builds succeeded. |
| `pnpm.cmd test` | 0 | Seven tests across database, health and application suites. Disposable PostgreSQL and Redis were paused separately. Readiness returned 503, liveness stayed available and readiness recovered after each resume. Development docs matched the generated spec. Production docs returned 404. |
| `pnpm.cmd openapi` | 0 | Spec validation and type generation succeeded. Both regenerated files matched their previous SHA-256 hashes. An early build caught a TypeScript overload error in the query timeout configuration and was corrected. |
| `pnpm.cmd audit --audit-level high` | 0 | Initial exit 1 on high findings in Testcontainers' dependency tree. Updating and retesting Testcontainers cleared all high/critical findings. Four moderate advisories remain in esbuild, uuid, minimatch and glob. |
| `docker compose --env-file .env --env-file .env.infra up -d --wait`, `pnpm.cmd db:migrate`, `pnpm.cmd db:seed` | 0 each | Both services healthy, journal current, seed connected with zero fixtures. HTTP readiness returned 200 on this stack. |
| `docker run --rm -v "${PWD}:/repo:ro" -w /repo rhysd/actionlint:1.7.7 .github/workflows/ci.yml` | 0 | Workflow syntax and action inputs passed local validation. |

Gitleaks v8.24.3 ran both `git --redact .` and `dir --redact .` in the clean review checkout before installation. Both exited 0 with zero findings. CI scans Git history, checks generated-file drift and compares pull requests to the base branch's contract when one exists. This is the first OpenAPI baseline.

The first isolated Swagger smoke check failed on occupied default ports. Smoke tests now use OS-assigned ports reported by the child processes. A second failure identified an HTML 404 outside Nest's global prefix. Scoping the version prefix to the health controller preserved the existing JSON 404 behavior.

Manual review:

1. Follow the fresh-checkout steps in the root README. Start the API in development mode and use the loopback address printed after binding. No account is required.
2. Request `GET /api/v1/health/live` and `GET /api/v1/health/ready`. Expect 200 and `{"data":{"status":"ok"}}`. Append `?verbose=1` to either route and expect 400 with code INVALID_INPUT.
3. Open `/api/docs` for the two operations and `/api/docs-json` for the generated schema. Run `pnpm.cmd build` and `pnpm.cmd test` to reproduce dependency outage and recovery checks on isolated containers.
4. Stop your review processes with Ctrl+C and use the README's Compose shutdown command to retain local data.

The owner approved M01-C03 on 2026-12-01 under D10. All three M01 chores are DONE. The local workflow commands and fresh-checkout rehearsal passed. The remaining M01 exit-gate evidence is a successful hosted GitHub Actions run for the approved revision. At approval time this checkout had no configured Git remote. M02 remains NOT_STARTED.

### 2026-12-01 · M02-C01 · DONE

The hosted Foundation checks succeeded for the approved M01 revision `60bdac2`, satisfying the M02 entry gate. [GitHub Actions run](https://github.com/Jobayer98/folio-crm/actions/runs/46677311556)

The additive Drizzle migration creates global users, sessions, password reset tokens and email verification tokens. Normalized emails are lowercase, unique and limited to 254 bytes. Names are limited to 200 code points. Stored passwords require Argon2id encoded format. Opaque token digest fields use unique 64-character lowercase hex values for SHA-256. PostgreSQL enforces user references, valid expiry and consumption timestamps, and same-user/same-family replacement links. These are global identity records. This chore adds no tenant tables, HTTP operations, UI or seed accounts.

The API hashes and verifies the exact supplied password, including spaces and Unicode. It accepts 12–128 Unicode code points and rejects malformed surrogate input. The pinned native Argon2id implementation generates a fresh salt per hash. A local benchmark of five sequential hashes per setting averaged 49 ms at 19 MiB, 75 ms at 32 MiB and 128 ms at 64 MiB (two iterations, parallelism one). Selected 64 MiB for this implementation. Concurrency and production latency remain unmeasured.

Changed files:

- `packages/database/src/schema.ts`, `packages/database/package.json`, `packages/database/migrations/0000_auth_identity.sql`, `packages/database/migrations/meta/{0000_snapshot.json,_journal.json}`
- `apps/api/src/auth/password.ts`, `apps/api/package.json`, `apps/api/tests/password.test.mjs`
- `packages/database/tests/{foundation.test.mjs,auth-schema.mjs}`, `package.json`, `pnpm-lock.yaml`, `docs/progress.md`

| Command | Exit | Result |
|---|---:|---|
| `pnpm.cmd install --frozen-lockfile` | 0 | Pinned dependency installed. |
| `pnpm.cmd --filter @folio/database generate --name auth_identity`, then `pnpm.cmd db:generate` | 0 each | One migration generated; subsequent generation found no schema changes. |
| `pnpm.cmd lint`, `pnpm.cmd typecheck`, `pnpm.cmd build` | 0 each on final code | Initial typecheck rejected an ES2024 string API under the ES2022 target. Replaced it with a Unicode-aware surrogate check. |
| `pnpm.cmd test` | 0 | Ten passed, zero skipped. Two simultaneous migrators recorded one journal entry on a disposable PostgreSQL instance. Tests checked constraints using runtime credentials, token consumption, password boundaries, salt variation, exact password verification and existing health/startup behavior. |
| `pnpm.cmd --filter @folio/database test` | 0 | Three passed on a second isolated run, including exact email/name limits, forbidden session links, duplicate and malformed digests, and restricted DDL. |
| `pnpm.cmd openapi`, then `git diff --exit-code -- docs/openapi.json packages/contracts/openapi.d.ts` | 0 each | No contract or generated-client drift. |
| `pnpm.cmd audit --audit-level high` | 0 | Four moderate advisories, zero high or critical. |

Manual review from the workspace root, with Node 22.15.0, pnpm 12.14.0 and Docker running Linux containers:

1. Run `pnpm.cmd install --frozen-lockfile` and `pnpm.cmd build`. Expect successful installation and compilation.
2. Run `node --test apps/api/tests/password.test.mjs`. Expect two passes for Argon2id, wrong passwords and Unicode boundaries.
3. Run `pnpm.cmd --filter @folio/database test`. Expect three passes including the authentication constraint subtest. Testcontainers cleans up its database, Redis and volumes. No local account or password is required.
4. To apply the migration to your own local development volume, use the README's Compose startup command, then run `pnpm.cmd db:migrate` twice. Expect “Database migrations are current” both times. Run `docker compose --env-file .env --env-file .env.infra exec postgres psql -U postgres -d folio -c "\dt public.*"` to see the four auth tables (substitute your configured database name if different).

Only disposable databases were migrated during verification. If migration fails, correct the reported cause and rerun the transactional migrator. If a correction is needed after application, add a forward migration to preserve identity data. The owner approved M02-C01 on 2026-12-01 under D10. The next proposed chore is M02-C02, registration and verification.

### 2026-12-02 · M02-C02 · REVIEW

M02-C01 supplied the approved identity migration and Argon2id helpers. This chore reuses that schema. Registration creates the pending account and hashed 24-hour challenge in one database transaction, then sends mail through loopback Mailpit. An undelivered message can be retried with the original credentials. Verification requires explicit confirmation and atomically consumes a valid challenge. These public identity operations use the restricted application role and issue no session.

Changed files, relative to the workspace root:

- API and integration tests — `apps/api/package.json`, `apps/api/src/app.ts`, `apps/api/src/auth/{controller,http,local-mail,password,registration,types}.ts`, `apps/api/tests/registration.test.mjs`.
- Web — `apps/web/package.json`, `apps/web/proxy.ts`, `apps/web/app/{page,register/page,verify/page}.tsx`, `apps/web/components/shared/form-field.tsx`, `apps/web/features/auth/{mutation.ts,form.css}`. Registration shares the server validation rules. The labeled form field associates errors with inputs. Both pages announce pending and confirmed outcomes.
- Contracts and tooling — `packages/contracts/{package.json,tsconfig.json,src/auth.ts,openapi.d.ts}`, `docs/{api-contracts.md,openapi.json,progress.md}`, `docker-compose.yml`, `pnpm-lock.yaml`, `.github/workflows/ci.yml`. Schema migration count added by C02: zero.

**Manual review** (PowerShell, workspace root, Docker running, local development credentials)

1. On a fresh checkout, copy `.env.example` to `.env` and `.env.infra.example` to `.env.infra`. Keep existing local settings if present. Run `pnpm.cmd install --frozen-lockfile`, `docker compose --env-file .env --env-file .env.infra --profile mail up -d --wait`, `pnpm.cmd db:migrate` and `pnpm.cmd build`. Expect a healthy local stack, current migrations and a successful build.
2. In one shell set `$env:NODE_ENV='development'` and run `pnpm.cmd --filter @folio/api start`. In a second shell run `pnpm.cmd --filter @folio/web start`. Open `http://127.0.0.1:3000/register`. Submit the empty form and expect labeled field errors. Enter a name, a fresh fictional address under `example.test` and a unique test password of 12–128 characters. Expect a check-your-inbox message.
3. Open `http://127.0.0.1:58025`, open the message for that address and follow its link. Click **Verify email**. Expect **Your email is verified** and the token fragment to disappear. Reopen the original email link and submit again. Expect the invalid/expired/already-used message. Visiting `/verify` without the fragment gives instructions to open the complete link.
4. To see the persistence and failure checks, install the test browser with `pnpm.cmd --filter @folio/api exec playwright install chromium` and run `node --test apps/api/tests/registration.test.mjs` after building. Expect two passing tests. The suite creates and removes its own Compose services and volumes.
5. Stop the two local app processes with Ctrl+C. If the manual-review services were started just for this check, run `docker compose --env-file .env --env-file .env.infra --profile mail down`. This retains the development database volume.

**Security and operational scope.** The local proxy sends both mutations to one API peer address, so local browsers share the 20-attempt, 15-minute budget per operation. Password hashing and HTTP delivery run outside database transactions. Tokens travel in a fragment and a POST body. Responses use no-store and omit passwords and verification secrets. Local mail delivery is disabled in production. Performance targets have not been benchmarked.

| Command run from workspace root | Exit | Evidence |
|---|---:|---|
| `pnpm.cmd install --frozen-lockfile` | 0 | All eight workspace manifests accepted. |
| `pnpm.cmd lint` | 1 initially, then 0 | Fixed the non-null assertion, control-character pattern and verification button type. Final pass had zero diagnostics. |
| `pnpm.cmd typecheck` and `pnpm.cmd build` | 0 each | Nine typecheck/prerequisite tasks and six builds passed. Next generated both auth pages and the proxy. |
| `node --test apps/api/tests/registration.test.mjs` | 1 initially | Browser exposed stale success when reopening the original fragment in the same tab. Added hash-change handling and component cleanup. |
| `pnpm.cmd test` | 0 | 3 database tests and 9 API/password/browser/workspace tests passed, zero skipped. Disposable PostgreSQL assertions checked normalized identity, Argon2id, the token digest and exact TTL, consumption and zero sessions. Concurrent verifies returned one 200 and one 400. CSRF, invalid bodies, 413, expiry, replay, duplicates, 429, paused Redis and paused Mailpit were exercised. Chromium checked 320px registration, keyboard submission, pending/disabled UI, retained fields on error, inbox confirmation, missing-link guidance, desktop verification and same-tab replay. |
| `pnpm.cmd openapi` (twice) | 0 each | Generated OpenAPI and client types. Both SHA-256 hashes matched on regeneration. The served development spec matched the artifact in the workspace test. |
| `docker compose --env-file .env.example --env-file .env.infra.example --profile mail config --quiet` | 0 | Compose accepted the local mail profile. |
| `pnpm.cmd audit --audit-level high` | 0 | Five moderate advisories reported. |

No functional blocker identified. Owner review is pending under D10. Next proposed chore after approval is M02-C03 (login, refresh, logout and client session handling).

### 2026-12-02 · D13 documentation and tooling · REVIEW

The YAML contract includes the two health probes and the three CSRF, registration and verification operations. All five operation IDs, 14 named wire schemas and the CSRF security scheme were retained. The existing Nest Swagger mount and auth client still use the legacy artifacts. The [contract guide](openapi/README.md) records the consumer migration, manual Swagger check and approval boundary. Database schema and numbered milestone statuses are unaffected.

Files changed for this review:

- Standards and entry points — `AGENTS.md`, `README.md` and `docs/{architecture,api-contracts,engineering-standards,testing,security,validation-standards,metadata-driven-design,ui-design,requirements,prompt,progress,MVP-IMPLEMENTATION-PLAN,decisions}.md`.
- Canonical contract — `docs/openapi/{README.md,openapi.yaml}`, `modules/{health,auth}/{paths,schemas}.yaml` and `shared/{parameters,responses,schemas,security}.yaml` under that directory.
- Generated artifacts — `docs/openapi/generated/openapi.json` and `packages/api-client/src/generated/schema.ts`.
- Tooling — `package.json`, `pnpm-lock.yaml`, `redocly.yaml`, `scripts/{check-api,diff-api}.mjs`, `.gitattributes` and `.github/workflows/ci.yml`.

| Check | Local evidence |
|---|---|
| `pnpm.cmd api:lint`, `pnpm.cmd api:bundle`, `pnpm.cmd api:generate`, `pnpm.cmd api:check` | Exit 0. Regeneration reproduced the checked files. The inventory, security, request shapes, response schemas and status codes matched the existing spec. The initial Windows check treated pnpm.exe as JavaScript and exited 1. Invoking the pinned Redocly CLI with Node corrected it. |
| `pnpm.cmd api:diff 60bdac2` and `pnpm.cmd api:diff HEAD` (HEAD was `aafbd0b`) | Exit 0 each against the approved M01 baseline and the pre-migration snapshot. Isolated negative fixtures confirmed that duplicate operation IDs, unresolved references and an operation removal each triggered exit 1 from the corresponding tool. |
| `pnpm.cmd install --frozen-lockfile`, `pnpm.cmd lint`, `pnpm.cmd typecheck`, `pnpm.cmd test` | Exit 0 each. Lint initially flagged environment variables in standalone scripts. The final scripts use an explicit base revision and the installed CLI. All 12 existing tests passed, including Swagger access, health, registration, verification and browser coverage. |
| `pnpm.cmd build` and `pnpm.cmd exec tsc --noEmit --strict --skipLibCheck packages/api-client/src/generated/schema.ts` | Exit 0 each. All six build tasks passed and the new client schema typechecked independently. |
| `pnpm.cmd audit --audit-level high` | Exit 0. Five moderate findings. |

Runtime validation against the modular bundle, the openapi-fetch transport, and switching Swagger to the bundle await application implementation approval. Hosted CI has not run for these working-tree changes.

### 2026-12-02 · D14 modular monolith boundaries · REVIEW

The [context map](architecture.md) and [ownership table](database-design.md) assign each MVP invariant and table to an owner. The [D14 inspection](decisions.md) records the coupling found, fixes, residual risks and milestone-specific remediation. This architecture review adds no numbered chore or migration.

Changed files for D14:

- Standards — `AGENTS.md`, `docs/{architecture,database-design,engineering-standards,testing,decisions,prompt,progress}.md`.
- Composition and storage — `apps/api/src/app.ts`, `apps/api/src/auth/{module,registration}.ts`, `apps/api/src/health.ts` moved to `apps/api/src/health/module.ts`, `packages/database/src/schema.ts` moved to `packages/database/src/schema/auth.ts`, `packages/database/{drizzle.config.ts,package.json}`.
- Enforcement — `tests/architecture.test.mjs`, root `package.json`, `.github/workflows/ci.yml`. Canonical-only lint setup in `redocly.yaml`, `docs/openapi/redocly.yaml` and `docs/openapi/README.md` preserves the legacy generation check during D13 migration.

| Command | Exit | Evidence |
|---|---:|---|
| `pnpm.cmd architecture:check` | 0 | Two tests passed. Production graph clean. Fixtures accepted public type and module imports, rejected private aliases, deep workspace imports, foreign schema access, persistence in a public interface, worker internals, computed imports, and file/context cycles. |
| `pnpm.cmd db:generate` | 0 | Four auth tables discovered. Drizzle found no schema changes. |
| `pnpm.cmd lint`, `pnpm.cmd typecheck`, `pnpm.cmd build` | 0 each | Final lint clean, nine typecheck/prerequisite tasks and six build tasks passed. |
| `pnpm.cmd test` | 1 initially, then 0 | First application suite reported one failure. The captured full rerun passed all 12 database, API, password, browser and workspace tests with zero skips. The initial failure was not reproduced. |
| `pnpm.cmd openapi` | 1 initially, then 0 | The pending D13 description rule rejected four legacy operations. Scoped that rule to canonical YAML. Regeneration followed by `git diff --exit-code HEAD -- docs/openapi.json packages/contracts/openapi.d.ts` exited 0. |
| `pnpm.cmd api:check`; `git diff --check` | 0 each | Modular bundle and client types reproduce. Legacy operation inventory, wire schemas and security still match. |
| `docker run --rm --network none -v "${PWD}:/repo:ro" -w /repo rhysd/actionlint:1.7.7 .github/workflows/ci.yml` | 0 | Workflow lint passed locally. |

Manual review from the workspace root: run `pnpm.cmd architecture:check` to exercise the production graph and disposable rejection fixtures. Run `pnpm.cmd db:generate` to confirm zero pending migrations. With the local development stack running, follow the preceding M02-C02 registration and verification script and the health probe steps in the root README. Expect the same public statuses and no additional process to start. Review is pending under D14.

### 2026-12-03 · M02-C03 · REVIEW

The owner approved M02-C02 in this session. Baseline `730ce49c6b80e245df814dba925fc01d701cd784`. Identity owns `users`, `auth_sessions` and the global HTTP calls `login`, `refresh`, `logout` and `getCurrentIdentity`. Password verification runs outside the transaction. Login rechecks the verified account and credential hash under a shared lock before inserting the session. Rotation and logout take a transaction-scoped PostgreSQL family lock. Replay commits revocation before returning 401. No cross-context calls, FKs, projections or events were added. Workspace policies, pagination and event compatibility checks are inapplicable to global identity operations.

**Changed files**

- Contracts under `docs/openapi/` include `openapi.yaml`, `modules/auth/{paths,schemas}.yaml`, `shared/{security,responses}.yaml` and `generated/openapi.json`. Other generated artifacts are `docs/openapi.json`, `packages/contracts/openapi.d.ts` and `packages/api-client/src/generated/schema.ts`.
- Server changes are in `apps/api/src/app.ts`, `apps/api/src/auth/{controller,http,module,sessions,types}.ts` and `packages/contracts/src/auth.ts`. The API uses the Identity-owned schema and a bounded pool. Browser traffic through the local proxy shares its peer-IP rate limit. Passwords and session credentials are excluded from response DTOs.
- Database changes under `packages/database/` include `src/schema/auth.ts`, `migrations/0001_short_vanisher.sql`, `migrations/meta/{0001_snapshot.json,_journal.json}` and `tests/foundation.test.mjs`. The additive migration adds a nullable unique access digest with a format constraint. Existing rows acquire access credentials on rotation. Both digest lookups use unique indexes. Use a forward correction if needed after migration. Verification migrated disposable databases only.
- Web changes are in `apps/web/app/{page,login/page,verify/page}.tsx`, `apps/web/proxy.ts` and `apps/web/features/auth/{mutation,session,transport}.ts`. Web Locks serialize cookie changes across tabs. Identity broadcasts trigger revalidation. Cleanup aborts obsolete requests, closes channels and removes timers/listeners. The shared fetch transport uses the existing generated type import while the D13 application-wide client cutover awaits approval.
- Test and dependency changes are in `apps/api/tests/{registration.test.mjs,sessions.mjs}`, `tests/workspace.test.mjs`, `apps/api/package.json` and `pnpm-lock.yaml`. The two pinned OpenAPI validators are test dependencies. Review evidence is in `docs/progress.md`.

**Verification from the workspace root**

| Command | Exit | Evidence |
|---|---:|---|
| `pnpm.cmd api:lint` | 0 | YAML lint passed before implementation. |
| `pnpm.cmd api:bundle`, `pnpm.cmd api:generate`, `pnpm.cmd openapi`, `pnpm.cmd api:check` | 0 each | Modular and transitional Swagger artifacts generated. Operation inventory, wire schemas, security and generated types match. |
| `pnpm.cmd api:diff 730ce49c6b80e245df814dba925fc01d701cd784` | 0 | oasdiff found zero breaking changes. |
| `pnpm.cmd db:generate` | 0 | Generated one migration. Repeat generation found zero pending changes. |
| `pnpm.cmd architecture:check` | 0 | Both production graph and boundary fixture tests passed. |
| `pnpm.cmd lint`, `pnpm.cmd typecheck`, `pnpm.cmd build`, `git diff --check` | 0 each | Lint clean, nine typecheck/prerequisite tasks and six build tasks passed. |
| `pnpm.cmd test` | 1 twice, then 0 | Corrected the Playwright multi-page context and a loading-label locator. Final run passed 3 database and 10 API/browser/workspace tests with zero skips. |

The disposable PostgreSQL, Redis, Mailpit and Chromium tests covered unverified accounts, wrong passwords, malformed bodies, denied Origin/CSRF, missing credentials, access and refresh expiry, account/IP and identity throttling, Redis outage and HTTPS cookie attributes. SQL assertions verified the stored refresh digest, exact absolute lifetime, successor link and replay revocation. Concurrent refresh returned one 200 and one 401. The winning credential subsequently failed and a separate family remained usable. Real HTTP tests checked requests, success and error envelopes, media types and headers against the bundle. A deliberately mismatched identity response failed validation. Chromium exercised pending/disabled, signed-out, error and signed-in states, keyboard submission, mobile overflow, two-tab restoration and sign-out. Development Swagger executed an anonymous identity read and returned 401. Both production docs URLs returned 404. Production load and deployed TLS ingress were outside this run.

**Manual review**

1. From the workspace root, use the README's local Node, pnpm, Docker and development environment files. Run `pnpm.cmd install --frozen-lockfile`, `docker compose --env-file .env --env-file .env.infra --profile mail up -d --wait`, `pnpm.cmd db:migrate` and `pnpm.cmd build`. Start the API with `$env:NODE_ENV='development'` and `pnpm.cmd --filter @folio/api start`. In another shell run `pnpm.cmd --filter @folio/web start`.
2. Register a disposable account at `http://127.0.0.1:3000/register`. Open its Mailpit message at `http://127.0.0.1:58025` and verify. Open `/login`, submit a wrong password and expect a generic error. Enter the correct password and expect the account name and email. Login returns 200 and sets two HttpOnly SameSite=Lax session cookies.
3. Open a second tab on `/login`. Remove only `folio_access` in browser cookie storage and reload both tabs. Expect successful rotation and the same identity in both tabs. Sign out in either tab. Expect logout 204 and the sign-in form in both tabs, including after reload.
4. With a signed-out browser open `http://127.0.0.1:3001/api/docs`, expand **getCurrentIdentity**, select **Try it out** and **Execute**. Expect 401 with an `UNAUTHORIZED` code and request ID. Sign in through the loopback web app in the same browser and repeat the Swagger read. Expect 200 with only the account ID, email and name.
5. For the database, race and replay assertions, install the Chromium fixture with `pnpm.cmd --filter @folio/api exec playwright install chromium` and run `pnpm.cmd test`. The suite disposes of its own containers and volumes. Stop manual web and API processes with Ctrl+C. If started for this review, stop local services with `docker compose --env-file .env --env-file .env.infra --profile mail down` to retain their volume.

Human review is pending. The next proposed chore after approval is M02-C04, forgot/reset UI and API with replay and rate-limit tests.

**UI revision for owner review.** The supplied sign-in and registration references now share a responsive navy brand panel, two-piece mark and white form panel. Changes are in `apps/web/app/{login,register}/page.tsx`, `apps/web/features/auth/{auth-layout.tsx,split-screen.css}` and `apps/api/tests/{registration.test.mjs,sessions.mjs}`. Registration checks confirmation in the browser and submits the original registration DTO. API contract, migration and event checks are inapplicable to this presentation revision.

From the workspace root, `pnpm.cmd lint` initially exited 1 on CSS selector order and exited 0 after correction. `pnpm.cmd typecheck`, `pnpm.cmd build`, `pnpm.cmd architecture:check` and `node --test apps/api/tests/registration.test.mjs` each exited 0. All three focused tests passed with real PostgreSQL, Redis, Mailpit and Chromium. Desktop screenshots were inspected at the supplied reference dimensions. Browser assertions checked both panel proportions, 320px overflow and keyboard focus on a mismatched confirmation.

For manual review, start the local stack as described above and open `/login` and `/register`. Expect side-by-side panels on desktop and a compact brand header above each form at 320px. Register with different password values and expect an inline error focused on Confirm Password. Match the values and expect the verification email. The chore remains in REVIEW.

**Approved frontend Phase 1 · shared foundations · REVIEW**

The global stylesheet `apps/web/app/design-system.css` is loaded by `apps/web/app/layout.tsx`. The shared password control and error associations live in `apps/web/components/shared/form-field.tsx`. The login, register and verify pages consume common primary button styles. Their layout styles are in `apps/web/features/auth/{form,split-screen}.css`. Usage is recorded in `docs/ui-ux.md`. Browser coverage is in `apps/api/tests/{auth-layout.mjs,registration.test.mjs,sessions.mjs}`.

From baseline `730ce49`, this phase changes Identity presentation only. Existing requests, cookie handling, tables, transaction boundaries and permissions are unaffected. API generation, breaking-change comparison and migrations are inapplicable to this phase.

| Command | Exit | Evidence |
|---|---:|---|
| `pnpm.cmd lint` | 1 initially, then 0 | Corrected hover-selector specificity. |
| `pnpm.cmd typecheck`, `pnpm.cmd build`, `pnpm.cmd architecture:check`, `git diff --check` | 0 each | Type, production build, boundary and whitespace checks passed. |
| `$env:FOLIO_UI_CAPTURE_DIR=Join-Path $env:TEMP 'folio-phase1-review'; pnpm.cmd test` | 0 | All 13 tests passed with zero skips. Chromium checked 44px email fields and submit buttons, horizontal overflow, password visibility via Space and Enter, independent confirmation masking, validation, pending submissions, sign-in and session restoration. |

Visual review covered 12 screenshots across login, registration and missing-link verification at 375, 768, 1024 and 1440px. The narrow layout stacks the brand header above the form. Desktop and tablet retain the split panels. The complete verification layout and entry-page redesign belong to Phase 2. Screen-reader and non-Chromium browser testing remain unverified.

Manual review: start the local web/API using the C03 instructions. On `/register`, tab to **Show password** and press Space. Expect the password to become visible while confirmation stays masked. Press Enter on **Hide** to mask it again. Submit mismatched values and expect focus on confirmation and an associated inline error. Resize `/login` below and above 768px to compare the compact header and desktop panel. Reproduce screenshots using the test command above. Await owner review before the next phase.

**Frontend Phase 2 · existing authentication flows · REVIEW**

The owner approved Phase 1 and the proposed Phase 2 follow-up. The public entry and email verification pages now use the shared Folio layout. Registration confirmation links back to sign-in. Login has a session-check loading state. Verification offers an explicit retry for a failed connection and directs users with an invalid or consumed link to sign-in or registration. Client error messages come from recognized API codes. Identity owns the existing calls and the underlying transactions. This UI phase introduces no API changes, migrations, events or cross-context coupling. API regeneration and breaking-change comparisons are inapplicable.

Changed files under `apps/web/` are `app/{page,login/page,register/page,verify/page}.tsx` and `features/auth/{auth-layout.tsx,split-screen.css,mutation.ts,transport.ts}`. Removed the superseded `features/auth/form.css`. Test changes are in `apps/api/tests/{auth-layout.mjs,registration.test.mjs}`. Layout guidance and evidence are in `docs/{ui-ux,progress}.md`.

From the workspace root, `pnpm.cmd lint`, `pnpm.cmd typecheck`, `pnpm.cmd build`, `pnpm.cmd architecture:check` and `git diff --check` each exited 0. With `$env:FOLIO_UI_CAPTURE_DIR=Join-Path $env:TEMP 'folio-phase2-review'`, `pnpm.cmd test` exited 0 (13 passed, zero skipped). Chromium interrupted a verification request before it reached the API. PostgreSQL still showed an unverified account. Clicking **Try again** completed verification and cleared the fragment. Reopening the used link exposed the recovery links. The suite also exercised login, refresh, logout, and production documentation restrictions.

Visually reviewed 20 Chromium captures of entry, registration, login, missing-link verification and successful verification at 375, 768, 1024 and 1440px. Browser assertions detected no horizontal overflow. Screen-reader and non-Chromium browser compatibility remain unverified.

Manual review: start the local web/API and Mailpit as in the C03 instructions. Open the home page, choose **Create an account**, submit a disposable registration and follow the emailed link. Click **Verify email** and expect **Verification complete** and **Sign in**. Reopen the original link and submit again to see recovery options. Open `/verify` directly to see the missing-link instructions. Use the test command above to reproduce the network interruption and screenshots. Next proposed MVP chore after review is M02-C04, password recovery.

### 2026-12-03 · M02-C04 · REVIEW

The owner approved M02-C03, including the final authentication UI, before C04 implementation. The reviewed baseline was `80b447aa184c65e6310fc45f2a7464a40c644f5b`. The prior C03 record also contains the owner's C02 approval.

**Behavior and ownership**

Identity owns both public global POSTs. `forgotPassword` accepts a normalized email and returns an empty 202 for eligible, unknown and unverified addresses. For a verified user, issuance stores only the SHA-256 digest of a 32-byte random challenge in `password_reset_tokens`. Its lifetime is 30 minutes. Mailpit delivery starts after commit and its outcome does not affect the public response. A failure logs a generic local delivery warning; a user can request another link. Delivery is development-only and in-process under D11. Unexpected process termination can lose pending mail; durable delivery belongs to M07.

`resetPassword` requires the recovery token and a valid new password, exact Origin and matching CSRF cookie/header. Opened links make no credential changes until submitted. One transaction locks the verified user, rechecks and consumes the valid challenge, consumes other live challenges, updates the Argon2id password and revokes all active rows for the user in `auth_sessions`. Success is an empty 204 and issues no session. Login already takes a shared account lock; refresh and logout now take that lock before their family lock. This ensures reset also revokes a successor when rotation races it. Password hashing, Redis operations and email delivery are outside write transactions.

Each operation allows five attempts per hour per peer IP and per identifiable account. Forgot uses the normalized address, including unknown addresses; reset resolves the account from the submitted token digest. Redis outage fails closed. The local proxy shares an IP budget across browsers. Existing Identity indexes and constraints suffice. No migration, cross-context call, FK, event or read projection was introduced. Workspace roles, pagination and optimistic record versions are inapplicable to password recovery.

**Changed files**

- Contract sources under `docs/openapi/`: `openapi.yaml`, `modules/auth/paths.yaml`, `modules/auth/schemas.yaml`. Generated artifacts: `docs/openapi/generated/openapi.json`, `docs/openapi.json`, `packages/api-client/src/generated/schema.ts`, `packages/contracts/openapi.d.ts`.
- Validation and API: `packages/contracts/src/auth.ts`, `apps/api/src/app.ts`, `apps/api/src/auth/{controller,http,local-mail,registration,sessions,types}.ts`.
- Web: `apps/web/app/{forgot-password,reset-password,login}/page.tsx`, `apps/web/features/auth/{auth-layout.tsx,mutation.ts,transport.ts}`, `apps/web/proxy.ts`.
- Tests and evidence: `apps/api/tests/{auth-contract.mjs,recovery.mjs,registration.test.mjs,sessions.mjs}`, `tests/workspace.test.mjs`, `docs/progress.md`.

**Verification from the workspace root**

| Command | Exit | Evidence |
|---|---:|---|
| `pnpm.cmd api:lint` | 0 | Canonical YAML lint passed before implementation. |
| `pnpm.cmd api:bundle`, `pnpm.cmd api:generate`, `pnpm.cmd openapi`, `pnpm.cmd api:check` | 0 each | Regenerated modular and transitional artifacts. Operation inventory, security, wire schemas and generated types match. |
| `pnpm.cmd api:diff 80b447aa184c65e6310fc45f2a7464a40c644f5b` | 0 | No breaking changes. |
| `pnpm.cmd db:generate` | 0 | Four existing tables. No migration generated. |
| `pnpm.cmd lint`, `pnpm.cmd typecheck`, `pnpm.cmd build`, `pnpm.cmd architecture:check`, `git diff --check` | 0 each | Both web routes built, and production and fixture boundary checks passed. |
| `$env:FOLIO_UI_CAPTURE_DIR=Join-Path $env:TEMP 'folio-m02-c04-review'; pnpm.cmd test` | 0 | 3 database and 11 API/browser/workspace tests passed, zero skipped. Real PostgreSQL, Redis, Mailpit and Chromium. |

Real HTTP tests checked the new operations against the bundle, including empty success bodies, invalid input, denied Origin/CSRF, and 429 with Retry-After. A paused Redis returned 503. Database assertions verified digest lookup, exact lifetime, rejection of expired and sibling links, old password rejection and revocation across two signed-in families. Concurrent reset returned one 204 and one 400. A concurrent refresh left zero active sessions. Chromium exercised request error/retry, empty email, missing link, mismatch, pending/disabled reset, confirmed success with a cleared fragment, and a consumed link. Eight recovery screenshots at 375, 768, 1024 and 1440px were visually reviewed. Non-Chromium and assistive-technology runs were not performed. Development Swagger executed both recovery operations with invalid CSRF proof and got 403. Production docs routes returned 404.

**M02 exit scenario:** the full run exercised register, verify, sign in, refresh and sign out, including two-tab restoration and sign-out. The technical exit scenario passed. M02-C04 awaits human approval before the milestone can close. No next-milestone work was started.

**Manual review**

1. Use the local development environment files from the README. Run `pnpm.cmd install --frozen-lockfile`, `docker compose --env-file .env --env-file .env.infra --profile mail up -d --wait`, `pnpm.cmd db:migrate` and `pnpm.cmd build`. Start the API with `$env:NODE_ENV='development'` and `pnpm.cmd --filter @folio/api start`; start the web app in another shell with `pnpm.cmd --filter @folio/web start`.
2. Register a disposable account at `http://127.0.0.1:3000/register`, verify through Mailpit at `http://127.0.0.1:58025`, and sign in. In another browser profile open `/login` and follow **Forgot password?**. Request a link for a fictional unknown address, then for the verified account. Both show **Check your inbox**. Only the verified address gets a recovery message.
3. Open the reset email. Submit mismatched passwords and expect a focused confirmation error. Match them and submit. Expect **Password updated** and an empty URL fragment. Reopen the original link and submit again: expect an invalid-link message and **Request a new link**. In the original signed-in profile reload `/login`: expect the sign-in form. The old password fails and the new password works.
4. For a manual Swagger denial, open `http://127.0.0.1:3001/api/docs` in a fresh browser profile. Select **forgotPassword**, **Try it out**, use the local web origin, a fictional CSRF header and body `{"email":"example@example.test"}`. Execute and expect 403 with the error envelope. For a successful request, use the web form on the configured origin with its real CSRF bootstrap. Avoid pasting real recovery secrets into Swagger.
5. To reproduce replay, rate limits and the exit scenario, install Chromium with `pnpm.cmd --filter @folio/api exec playwright install chromium` and run the test command above. The suite cleans its disposable containers and volumes. Stop manual app processes with Ctrl+C and, if started for this review, stop dependencies using `docker compose --env-file .env --env-file .env.infra --profile mail down`.

Next proposed chore after M02 approval is M03-C01, workspace and membership schema, bootstrap and switcher.

### 2026-12-04 · Design program Phase 0 · REVIEW

Repository assessment for the full-product design brief. Documentation only: no application code, migration, dependency or infrastructure changed. No chore status changed.

Files changed:

- Created — `docs/planning/current-state.md` (findings F01–F24), `docs/planning/design-program.md` (phase plan, tracker, capability triage, reconciliation plan, identifier scheme).
- Updated — `docs/decisions.md` (register rows, owner-gate row and records for D15–D23), `docs/README.md` (status row, waiting-on-you item, document map), `docs/progress.md` (design program note), this file.
- The 16 modified and 3 untracked documents present before this session were preserved. They are still uncommitted (F01).

| Command | Exit | Evidence |
|---|---:|---|
| `pnpm lint` | 0 | 104 files checked, no findings |
| `pnpm architecture:check` | 0 | 2 of 2 tests passed |
| `pnpm typecheck` | 0 | 9 of 9 tasks |
| `pnpm api:check` | 0 | Bundle reproduced; legacy inventory, wire schemas and security match |
| `pnpm test` | 0 | 3 database tests and 11 API, browser and workspace tests passed; 0 skipped |

Not run: `pnpm build` separately, `pnpm audit`, `pnpm api:diff`, hosted CI. These checks were run to establish the baseline; none of them validates documentation content.

Review steps for the owner: read the [current-state assessment](archive/current-state.md), in particular the gate questions, then decisions D15–D23. Expected outcome: answers to D15, D16, D17 and D20, and a yes or no on committing the documentation baseline. Phase 1 (product definition) starts only after that.

### 2026-12-04 · Design program Phase 0 · APPROVED

Owner decision in session: accept D15 (depth by release class), D16 (milestone-scoped design gating) and D17 (incremental documentation reconciliation) as recommended, and commit the documentation baseline. The plain-language documentation rewrite was committed as `d9d1268` and the Phase 0 assessment as `e031ab5`. This entry's change updates the D15–D17 statuses, replaces the requirements rule "Deferred features are not designed" and the roadmap's matching sentence with the D15 wording, and updates the trackers. Still open: D20 (blocked on owner input); D18, D19 and D21–D23 in review. Next: design program Phase 1 (product definition).

### 2026-12-04 · Design program Phase 1 · REVIEW

Product definition. Documentation only: no code, migration, dependency or infrastructure change, and no chore status change.

Files changed:

- Created — `docs/product/vision.md` (problem hypothesis, OBJ-01–OBJ-06, segments under the D20 default, personas P-01–P-06, principles, success measures, constraints, open questions), `docs/product/scope.md` (capability catalogue CAP-001–CAP-127 with release class, value, dependencies, complexity, security and operating cost; outside-boundary list; gate decisions G1–G8), `docs/product/glossary.md` (canonical terms, the twelve distinctions the brief asked for, open items per module).
- Updated — `docs/planning/design-program.md` (tracker, ID scheme), `docs/decisions.md` (D18 amendment), `docs/requirements.md` (vision pointer replaces the `[OPEN]` line; targets stay open), `docs/README.md`, `docs/progress.md`, this file.

Checks: all relative links in the created and changed files resolve (scripted check). No code checks were rerun, because no code changed.

Assumptions: no user research exists, so the problem, segments and personas are labelled hypotheses. D20 is unanswered, so its recommended default is used and labelled. MVP rows restate the confirmed scope without change. Provider capabilities (Gmail, Outlook, Meta, Google, TikTok, WhatsApp) were not researched and are marked "to be verified".

Review steps for the owner: read the three product documents; answer G1–G8 in the scope document and the five vision questions. Expected outcome: the scope approved or changed. The requirements' out-of-scope list and the roadmap's scope table then link to `scope.md` (D17), and Phase 2 (domain model and module registry) starts.

### 2026-12-04 · Design program Phase 1 · APPROVED

Owner decision in session: accept gate decisions G1–G8 as recommended (recorded as D24) and commit Phase 1 (`c2e6c54`). This change marks the scope accepted, replaces the requirements' and roadmap's own scope lists with links to `product/scope.md` (D17), and updates the tracker. Still open: the five vision questions (business model, segments, validation, targets, jurisdiction) and D20. Next: Phase 2.

### 2026-12-04 · Design program Phase 2 · REVIEW

Global architecture. Documentation only: no code, migration, dependency or infrastructure change, and no chore status change.

Files changed:

- Created — `docs/architecture/domain-model.md` (entity map, 13 aggregates, lifecycles, visibility model, 30 invariants BR-IDN/TEN/AUD/CUS/LEA/SAL/ENG, cross-aggregate consistency, tenant boundary, retention, workflow participants, extension points), `docs/architecture/module-registry.md` (10 MVP and 12 reserved module codes, layer order, 17-row dependency matrix, prohibited access, contract versioning), `docs/architecture/event-catalog.md` (envelope, 4 MVP events, 6 candidate events, background jobs, versioning).
- Updated — `docs/decisions.md` (retroactive records for D01–D12 with statuses unchanged; D25–D28; Phase 2 owner-gate row), `docs/architecture.md` and `docs/database-design.md` (pointers only, no rule changed), `docs/planning/design-program.md`, `docs/README.md`, `docs/progress.md`, this file.

Checks: a scripted check of every relative link and heading anchor across `docs/` found 0 problems. Mermaid diagrams were not rendered. No code checks were rerun, because no code changed.

Findings raised by this phase: two dependency loops implied by the documents (Tenancy ↔ Audit, Tenancy ↔ Sales), with resolutions proposed in D27; secret links would be stored in plain text if sent through the outbox (D26); a backup restore could bring back an erased workspace unless an erasure ledger is re-applied (D25); `leads.lead-converted` has no MVP consumer, so it is not emitted (D28). New `[OPEN]` items are listed in the domain model per owning module.

Review steps for the owner: read the domain model §4 (visibility) and §5 (invariants), the module registry §2 (loops), and decisions D25–D28. Then accept or change D01–D14. Expected outcome: Phase 2 approved; Phase 3 (workflows) starts with the workspace lifecycle, which is on M03's critical path.

### 2026-12-04 · Design program Phase 2 · APPROVED

Owner decision in session: approve Phase 2 and accept D25–D28; commit (`0017371`). This change marks D25–D28 and the three architecture documents accepted, turns the database design's proposed additions into accepted ones, and updates the trackers. D01–D14 were not part of this approval and remain Proposed or In review. Next: Phase 3.

### 2026-12-04 · Design program Phase 3 · REVIEW

Business workflows. Documentation only: no code, migration, dependency or infrastructure change, and no chore status change.

Files changed:

- Created — `docs/workflows/README.md` (index of WF-01–WF-17, template, gate decisions W1–W11, open items routed to module specifications, roadmap impact), `workspace-lifecycle.md` (WF-01, WF-02, WF-16, WF-17), `lead-lifecycle.md` (WF-03–WF-06, WF-09–WF-11), `sales-lifecycle.md` (WF-12–WF-15), `engagement-lifecycle.md` (WF-07 MVP part, WF-08), `communication-lifecycle.md` (Post-MVP charter for WF-07). 15 MVP workflows carry 63 Given/When/Then criteria; 5 sequence diagrams and 1 flowchart.
- Updated — `docs/planning/design-program.md` (tracker, `WF-nn` IDs), `docs/decisions.md` (D18 amendment), `docs/README.md`, `docs/progress.md`, this file.

Checks: scripted check of every relative link and heading anchor across `docs/` found 0 problems. Mermaid diagrams were not rendered. No code checks were rerun, because no code changed.

Findings raised by this phase: a server-seeded default pipeline would break the D27 layer order (W1); two-decimal money storage cannot represent every ISO currency (W2); duplicate workspaces could only be removed by erasure without server idempotency, which moves idempotency to M03 (W3); one-membership-per-user forces reactivation on re-invite (W5); workspace erasure needs a roadmap chore before real customers (W10).

Review steps for the owner: read the [workflows index](workflows/README.md) and answer W1–W11. The workspace lifecycle is on M03's critical path. Expected outcome: Phase 3 approved; Phase 4 starts with the Identity (retrospective), Tenancy and Audit specifications.

### 2026-12-04 · Design program Phase 3 · APPROVED

Owner decision in session: accept W1–W11 and Phase 3 (recorded as D29); commit (`6b2a562`). This change marks the workflow documents accepted, adds CAP-043 (bulk reassignment, Post-MVP W1) to the scope as W7 requires, records D29, and updates the trackers. Still to set: the workspace ownership cap (W3) and the erasure waiting period (W10). Next: Phase 4.

### 2026-12-04 · Design program Phase 4 (Identity, Tenancy) · REVIEW

Module specifications, first two of nine. Documentation only: no code, migration, dependency or infrastructure change, and no chore status change.

Files changed:

- Created — `docs/modules/README.md` (index, A–N template, OpenAPI timing rule, readiness rule), `docs/modules/identity/specification.md` (retrospective: REQ-IDN-001–013, AC-IDN-001–010 mapped to existing tests, built schema, operations and rate limits, five gaps I-1 to I-5), `docs/modules/tenancy/specification.md` (REQ-TEN-001–015, US-TEN-001–010, BR-TEN-012–030, tables and columns, 21 operation IDs, `public.ts` contracts, role matrix, abuse cases, UI, tests TC-TEN-001–010, M03 chore scopes, readiness **Blocked**), `docs/modules/tenancy/acceptance-criteria.md` (AC-TEN-001–049, each mapped to a requirement, workflow criterion, test and category).
- Updated — `docs/planning/design-program.md` (Phase 4 note on OpenAPI timing), `docs/README.md`, `docs/progress.md`, this file.

Facts checked against the code for the Identity specification: operation IDs in `docs/openapi/modules/auth/paths.yaml`, error codes and rate limits in `apps/api/src/auth/`, test names in `apps/api/tests/`. Scripted link and anchor check: result recorded in the session report.

Findings raised by this step: registration reveals that an address is registered (I-1); no compromised-password check exists despite the security standard (I-2); `Retry-After` states the full window (I-4); requirements do not say whether an Admin may change another Admin (proposed: no); the Platform idempotency section is now a prerequisite for M03-C01 (W3).

Review steps for the owner: read both specifications, decide the items marked *proposed in this specification*, and decide I-1 and I-2 (needed before production, not before M03). Expected outcome: Identity accepted as documentation of built behaviour; Tenancy approved, after which its remaining blockers are D01, D02, D14, D22, the threat model, and the Audit and Platform (idempotency) specifications.

### 2026-12-04 · Design program Phase 4 (Identity, Tenancy) · APPROVED

Owner decision in session: approve the Identity and Tenancy specifications as proposed (recorded as D30); commit (`7eb52da`). This change marks both specifications and the Tenancy criteria approved, records the settled rules and initial rate limits, and updates the index and owner list. Tenancy remains Blocked on D01, D02, D14, D22, the threat model, the Audit specification, the Platform idempotency section and the owned-workspace cap.

### 2026-12-04 · Design program Phase 4 (Audit, Platform, threat model) · REVIEW

The remaining M03 prerequisites. Documentation only: no code, migration, dependency or infrastructure change, and no chore status change.

Files changed:

- Created — `docs/modules/audit/{specification,acceptance-criteria}.md` (REQ-AUD-001–005, BR-AUD-001–006, table and grants, `append` contract, list operation for M09, AC-AUD-001–012), `docs/modules/platform/{specification,acceptance-criteria}.md` (sections 1–6 in full: pool and unit of work, context-keyed bootstrap access, request IDs, idempotency, rate limiting, roles; sections 7–10 outlined; AC-PLT-001–014), `docs/architecture/threat-model.md` (trust boundaries TB1–TB5, assets, TM-01–TM-22 mapped to criteria, proposals P-1–P-3, accepted risks, later-milestone outline).
- Updated — `docs/security.md` (threat-model pointer replaces the `[TODO]`), `docs/decisions.md` (D31 proposed), `docs/modules/README.md`, `docs/planning/design-program.md`, `docs/README.md`, `docs/progress.md`, this file.

Findings raised by this step: pre-membership access can avoid any RLS bypass (D31); erasure purge order must follow foreign keys, not code layers, because Audit references memberships (Platform §10 corrects W10's wording); the Audit foreign key may need a schema-to-schema import that the architecture gate must allow; Tenancy's approved criteria lack explicit CSRF and stored-XSS checks, and invitation limits are per workspace only (P-1 to P-3).

Review steps for the owner: read the Audit and Platform specifications (sections 1–6), the threat model's §3–§5 and D31. Expected outcome: approvals plus answers to P-1 to P-3. The remaining M03 blockers would then be D01, D02, D14, D22 and the owned-workspace cap.

### 2026-12-04 · Design program Phase 4 (Audit, Platform, threat model) · APPROVED

Owner decision in session: approve the Audit and Platform specifications, the threat model, D31 and proposals P-1 to P-3 (recorded as D32); commit (`955217c`). This change marks them approved, applies P-1 to P-3 to the Tenancy specification (AC-TEN-050, AC-TEN-051, BR-TEN-024), applies D31 to the architecture, domain model and Tenancy section F, and updates the readiness checklists. M03 now waits on D01, D02, D14, D22 and the owned-workspace cap.

### 2026-12-04 · Design program Phase 4 (Customers, Leads, M04 threats) · REVIEW

M04 specifications. Documentation only: no code, migration, dependency or infrastructure change, and no chore status change.

Files changed:

- Created — `docs/modules/customers/{specification,acceptance-criteria}.md` (REQ-CUS-001–009, BR-CUS-010–020, tables, 14 operations, conversion capabilities, permission matrix, UI, TC-CUS-001–008, AC-CUS-001–030, proposed Tenancy amendment TA-1), `docs/modules/leads/{specification,acceptance-criteria}.md` (REQ-LEA-001–010, BR-LEA-010–019 including the source list and transition table, table, 10 operations, conversion ownership, TC-LEA-001–008, AC-LEA-001–032).
- Updated — `docs/architecture/threat-model.md` (section 3a, TM-23–TM-31, draft), `docs/modules/README.md`, `docs/README.md`, `docs/progress.md`, this file.
- **Correction to accepted documents** — `docs/architecture/domain-model.md` §4 and `docs/workflows/lead-lifecycle.md` WF-06: the accepted text let Owners and Admins assign unassigned records to themselves. [Requirements](requirements.md#business-rules) say "Nobody can claim an unassigned record for themselves", and since only Owners and Admins can see unassigned records, the exception reversed the rule. Both now follow the requirement; the correction is marked in place. Owner confirmation requested.

Findings raised by this step: phone input needs a region, but no workspace setting provides one (TA-1); `libphonenumber-js`, named in the validation standards, is not installed and needs dependency approval before M04-C02; text search needs escaped wildcards (AC-CUS-024); no list returns total counts, so counts cannot leak hidden records.

Also fixed: the D32 change (`5fb58d8`) had inserted BR-TEN-024 into the Tenancy requirements table instead of its business rules table; the row is moved, its content unchanged. Found by the scripted table check.

Review steps for the owner: read both specifications and the items marked *proposed in this specification*, TA-1, the M04 threat section and the correction above. Expected outcome: approvals, after which M04 waits on M03 and D01–D03, D14.

### 2026-12-04 · Design program Phase 4 (Customers, Leads) · APPROVED

Owner decision in session: approve the Customers and Leads specifications, TA-1, `libphonenumber-js` and the self-claim correction (recorded as D33); commit (`361b2c4`). This change marks both specifications approved, applies TA-1 to the Tenancy specification (column, operations, UI, AC-TEN-052), notes the dependency approval in the validation standards, marks the correction confirmed, and updates readiness. The M04 threat section was not part of the approval and remains a draft.

### 2026-12-04 · Design program Phase 4 (Sales, M05 threats) · REVIEW

M05 specification. Documentation only: no code, migration, dependency or infrastructure change, and no chore status change.

Files changed:

- Created — `docs/modules/sales/{specification,acceptance-criteria}.md` (REQ-SAL-001–013, BR-SAL-010–022 including the stage template, five tables with constraints and lock order, 23 operations, conversion and event contracts, permission matrix, board UI, TC-SAL-001–008, AC-SAL-001–040).
- Updated — `docs/architecture/threat-model.md` (section 3b, TM-32–TM-41, draft), `docs/modules/README.md`, `docs/README.md`, this file.

Findings raised by this step: the open domain-model questions for Sales are answered as proposals (deals created only in Open stages; amount required, zero allowed; closing amount defaults to the amount; loss reason free text; reorders not audited; archived deals excluded from reports); stage category must be immutable or a category change would silently rewrite deal states; the board needs a bounded window for Won and Lost columns (proposed 30 days); Platform §7 (outbox) must be specified before M05-C04.

Review steps for the owner: read the Sales specification, especially section E and the items marked *proposed in this specification*, and the M04 and M05 threat sections. Expected outcome: approvals; then Engagement, Analytics and Platform §7.

### 2026-12-04 · Design program Phase 4 (Sales, M04–M05 threats) · APPROVED

Owner decision in session: approve the Sales specification and threat-model sections 3a and 3b (recorded as D34); commit (`e177c67`). This change marks them approved, clears the threat-section blockers on Customers and Leads, and updates the index and trackers.

### 2026-12-04 · Design program Phase 4 (Platform §7–9, Engagement, M06–M07 threats) · REVIEW

Documentation only: no code, migration, dependency or infrastructure change, and no chore status change.

Files changed:

- Updated — `docs/modules/platform/specification.md` (§7 outbox, relay, consumers, retries, reconciliation, relay role; §8 email port, escaping, secret-bearing mail sequence; §9 scheduler and purge periods; tests TC-PLT-007–010), `docs/modules/platform/acceptance-criteria.md` (AC-PLT-015–026, draft).
- Created — `docs/modules/engagement/{specification,acceptance-criteria}.md` (REQ-ENG-001–010, BR-ENG-010–023, three tables, 13 operations, onboarding task definition, delivery checks, TC-ENG-001–008, AC-ENG-001–036; proposed amendment TA-2).
- Updated — `docs/architecture/threat-model.md` (section 3c, TM-42–TM-51, draft; new accepted-risk row for duplicate emails), `docs/modules/README.md`, this file.

Findings raised by this step: the relay must read across workspaces, so it needs its own narrowly granted role (`folio_relay`); consumers must verify the job's workspace against the persisted event under RLS; failed handlers need a database record so reconciliation does not retry them forever; timelines for large companies need a bound (500 related records); timeline composition needs two new read-only capabilities from Customers and Sales (TA-2); only system onboarding tasks may be unassigned; replaying failed jobs needs an operator access model (TM-49, medium until CAP-037).

Review steps for the owner: read Platform §7–9, the Engagement specification (items marked *proposed in this specification*), TA-2 and threat section 3c. Expected outcome: approvals; then Analytics, the last MVP module.

### 2026-12-04 · Design program Phase 4 (Platform §7–9, Engagement) · APPROVED

Owner decision in session: approve Platform §7–9, the Engagement specification, TA-2 and threat-model section 3c (recorded as D35); commit (`ef9b47f`). This change marks them approved, applies TA-2 to the Customers and Sales specifications, and clears the related readiness items.

### 2026-12-04 · Design program Phase 4 (Analytics, M08 threats) · REVIEW

Last MVP module specification. Documentation only: no code, migration, dependency or infrastructure change, and no chore status change.

Files changed:

- Created — `docs/modules/analytics/{specification,acceptance-criteria}.md` (REQ-ANL-001–007, BR-ANL-001–013, the standard field registry for four entities, 9 operations, owner contracts for query, search and aggregates, proposed Platform amendment TA-3 for the query compiler, TC-ANL-001–008, AC-ANL-001–034).
- Updated — `docs/architecture/threat-model.md` (section 3d, TM-52–TM-58, draft), `docs/modules/README.md`, `docs/planning/design-program.md`, this file.

Findings raised by this step: the filter compiler cannot live in Analytics, because owners must run filters on their own tables and may not import a higher layer (D27), so it belongs in Platform (TA-3); the API plan has a funnel route but the requirements define no funnel metric (proposed: current open deals per stage); stage duration needs a period rule (proposed: visits that started in the period); cursors need no signing secret because scope is re-applied on every page; archived leads should leave the conversion metric like archived deals (proposed); D05 must be confirmed before M08 as the decision log already says.

Review steps for the owner: read the Analytics specification (items marked *proposed in this specification* and the field registry), TA-3, and threat section 3d. Expected outcome: approvals, which complete the MVP module specifications. Remaining Phase 4 work: Platform §10 (erasure) before its chore, and Post-MVP charters.

### 2026-12-04 · Design program Phase 4 (Analytics) · APPROVED

Owner decision in session: approve Analytics, TA-3 and threat section 3d (recorded as D36); commit (`7965663`). This change marks them approved, adds Platform §11 (query compiler, REQ-PLT-014, TC-PLT-011), adds the query, search and aggregate capabilities to Customers, Leads and Sales, and updates the index and trackers. Every MVP module specification is now approved.

### 2026-12-04 · Design program Phase 4 (erasure, Post-MVP charters) · REVIEW

Last Phase 4 items. Documentation only: no code, migration, dependency or infrastructure change, and no chore status change.

Files changed:

- Updated — `docs/modules/platform/specification.md` (§10 in full: ledger, external ledger copy, start, ordered purges, verification, completion, failures, restore re-application, backups; proposed Tenancy amendment TA-4; TC-PLT-012), `docs/modules/platform/acceptance-criteria.md` (AC-PLT-027–034, draft), `docs/architecture/threat-model.md` (section 3e, TM-59–TM-64, draft), `docs/modules/README.md`, this file.
- Created — `docs/modules/post-mvp-charters.md` (charters for MOD-DAT, CFG, FIL, NTF, INT, COM, ACQ, AUT, SOP, BIL, SUP, OPS; W1 extensions inside MVP modules; Advanced catalogue pointer).

Findings raised by this step: a ledger kept only in the database would be rolled back by restoring an older backup, so erased workspaces would return; the ledger needs a copy outside the database (depends on the backup location, D08); erasure needs a "started" point after which cancellation is refused (TA-4); the waiting period (W10) and the backup location (D08) still block the erasure chore; provider features in the charters are not verified.

Review steps for the owner: read Platform §10, TA-4, threat section 3e and the charters. Expected outcome: approvals, which complete Phase 4. Phase 5 (cross-cutting standards) follows.

### 2026-12-04 · Design program Phase 4 (erasure, charters) · APPROVED

Owner decision in session: approve Platform §10, TA-4, threat section 3e and the Post-MVP charters (recorded as D37); commit (`5204dc1`). This change marks them approved, applies TA-4 to the Tenancy specification (column, requirement text, `ERASURE_STARTED` error), and marks design program Phase 4 complete.

### 2026-12-04 · Design program Phase 5 (cross-cutting standards) · REVIEW

Documentation only: no code, migration, dependency or infrastructure change, and no chore status change.

Files changed:

- Created — `docs/standards/README.md` (topic-to-document map for every topic in the brief, feature-flag rule, conflicts S-1 to S-3), `docs/standards/observability.md` (log fields and redaction, metrics, traces, health, 13 alert rules with proposed thresholds, verification), `docs/architecture/deployment.md` (environments, topology, configuration and secrets inventory, release and rollback, connection budget, backups and restore with erasure re-application, capacity triggers, incident response, runbook list, blocked items).
- Updated — `docs/architecture.md` technology table now separates installed from planned technology (finding F09); `docs/planning/design-program.md`; this file.

Findings raised by this step: the documented component stack (Tailwind, shadcn/ui, Lucide) is not what the code uses (S-1); the UI documents disagree on the minimum test width (S-2); the UI standard mentions Post-MVP features without marking them (S-3); Vitest and Supertest were listed but are not used; Redis needs no backup because the outbox in PostgreSQL is the source of truth; logs are not erased per workspace, so their retention must be short and disclosed.

Review steps for the owner: read the three new documents, decide S-1 to S-3, and the earlier-staging question in the deployment document §1. Expected outcome: approvals; the UI documents are then merged as proposed in S-3.

### 2026-12-04 · Design program Phase 5 (UI decisions, staging) · APPROVED IN PART

Owner decision in session: approve S-1 to S-3 and early staging (recorded as D38); commit Phase 5 drafts (`928cffb`). This change merges ui-design.md's visual, interaction, API-integration, motion and acceptance rules into ui-ux.md without change of meaning (8 links repointed), applies the 320 px minimum and marks Post-MVP mentions in ui-ux.md, reduces ui-design.md to the owner summary and screen map, records the staging decision in the decision log, README, roadmap risk note, deployment document and CLAUDE.md, and adds a test-traceability rule to testing.md. The observability and deployment documents were not part of this approval and remain drafts.

### 2026-12-04 · Design program Phase 5 · APPROVED

Owner decision in session: approve the observability standard and the deployment and operations document (recorded as D39, together with the standards index). Phase 5 drafts were committed as `928cffb` and D38 as `53b6707`. Phase 5 is complete; Phase 6 starts.

### 2026-12-04 · Design program Phase 6 (consistency review, part 1) · REVIEW

Documentation only: no code, migration, dependency or infrastructure change, and no chore status change.

Files changed: created `docs/planning/design-validation-report.md`; updated `docs/planning/design-program.md` and this file.

Checks run (scripts over `docs/`, `CLAUDE.md`, `AGENTS.md`, `README.md`): links and anchors (0 problems), table shapes (0), undefined `AC-*` (0) and `TC-*` (0) references, operation-ID uniqueness (100 operations, 0 duplicates), error-code status consistency (1 conflict), capability use versus offer (3 gaps), requirement-to-criterion coverage (6 without a direct criterion), workflow-criterion citation (6 of 63 uncited), stale `[OPEN]` markers (about 30 answered elsewhere). Manual review of cross-module flows added layering, capability, screen and single-source findings.

Findings: 24 (`V-01` to `V-24`), grouped into correction packages A (bookkeeping), B (contracts and behaviour), C (coverage) and D (single source). The most significant: a Platform-to-Identity call that breaks D27 (V-07); no approved way for delivery jobs to get an assignee's email (V-06) or for modules to read workspace settings (V-05); an Owner who cannot reach the erasure cancel page (V-10); no single permission table for `can()` (V-08).

Review steps for the owner: read the report's §2 and §5 and approve packages A–D (or some of them). Expected outcome: the corrections are applied in one change, Phase 6 closes, Phase 7 starts.

### 2026-12-04 · Design program Phase 6 · APPROVED AND APPLIED

Owner decision in session: approve and apply correction packages A–D (recorded as D40). Report committed as `8aea504`. This change applies all 24 findings across the domain model, glossary, workflows, event catalog, module registry, database design, API contracts, current-state assessment and the Identity, Tenancy, Platform, Customers, Leads, Sales, Engagement and Analytics specifications and criteria. No business rule changed. Phase 6 is closed.

### 2026-12-05 · Design program Phase 7 (implementation planning) · REVIEW

Documentation only: no code, migration, dependency or infrastructure change, and no chore status change.

Files changed:

- `docs/MVP-IMPLEMENTATION-PLAN.md`: roadmap revised to the approved specifications. Idempotency, rate limiter, request pipeline and context-keyed policies move into M03 (W3); staging skeleton added as M03-C05 (D38, blocked on D08); daily purges added as M07-C05; new M11 Customer readiness holds workspace erasure before real customers (CAP-032, D24 G3, D25); per-milestone requirement, criteria and test rows; estimate 25–35 focused days (was 19–29).
- `docs/prompt.md`: per-chore prompts rewritten as one line per chore (build, specification sections, owned criteria, prerequisites) under a standard chore prompt; criterion-ownership rule and "also" convention added.
- `docs/planning/traceability-matrix.md` (new): objectives → product requirements → module requirements → criteria → chores → tests, a per-chore reverse view, chores without a module requirement, and checks.
- `docs/product/scope.md`: Post-MVP roadmap (order and entry conditions only).
- `docs/planning/design-program.md`: Phase 7 in review.

Checks run (scripts over the module criteria files and prompt.md, kept outside the repository): 288 criteria, 93 module requirements, 76 test cases parsed; 0 undefined criteria referenced; every criterion names a test; every criterion owned by exactly one chore; matrix criteria and test columns equal the specification rows for all 77 non-Identity requirements that have their own criteria; only TC-PLT-011 and TC-ANL-006 are cited by no criterion (assigned directly). Not run: lint, typecheck and tests (no code changed); link checker (none in the repository; new anchors checked by hand).

Corrections the check forced: AC-PLT-006 had no chore (now M03-C04); AC-LEA-004 had two (now M04-C04); company chore M04-C01 claimed ten contact criteria (moved to M04-C02); AC-SAL-035, AC-LEA-015, AC-ENG-036, AC-ANL-029 and 030 moved to the chore where everything they test exists; M05, M06 and M07 test rows corrected.

Open items for the owner: (1) approve the revised roadmap; (2) R01 has no objective, proposed OBJ-05; (3) TC-ANL-006 is labelled M09 in the Analytics specification but runs in M08-C04 and again in M09-C04; (4) REQ-IDN-005 and 006 have no written criterion, proposed retrospective acceptance.

On approval, also update to match: progress.md (chore list with M03-C05, M07-C05, M11-C01 to C03 and revised descriptions; 11 milestones; first deployment is staging in M03), docs/README.md (milestone diagram, estimate, idempotency in M03), requirements.md R15 (adds M03), architecture.md (Caddy from M03 staging), the TC-ANL-006 label, and a decision record.

Review steps: read the roadmap's M03 and M11 sections, the prompt.md M03 table and the matrix §3 and §5. Expected outcome: approval, after which M03-C01 remains blocked only on D01, D02, D14, D22 and the owned-workspace cap.
### 2026-12-05 · Design program Phase 7 · APPROVED AND APPLIED

Owner decision in session: approve the revised roadmap, R01 under OBJ-05, TC-ANL-006 in M08-C04 and M09-C04, and retrospective acceptance of REQ-IDN-005 and 006 (recorded as D41). Phase 7 deliverables committed as `d0c13a2`. This change marks the roadmap, chore prompts, traceability matrix and Post-MVP roadmap approved, and applies the follow-ups: progress.md (45 chores, M03-C05 BLOCKED on D08, M07-C05, M11, 11 milestones, staging as first deployment), docs/README.md, requirements.md R15, architecture.md, vision.md OBJ-05, the TC-ANL-006 label in the Analytics specification, and the design program tracker. Phase 7 is closed; Phase 8 is next.
### 2026-12-05 · Design program Phase 8 (governance and final validation) · REVIEW

Documentation only: no code, migration, dependency or infrastructure change, and no chore status change.

Files changed:

- Created — `docs/governance/change-management.md` (document classes, ownership of each kind of information, change procedure, conflict precedence, checks, approval gates), `docs/governance/session-handoff.md` (session start, reading order by task, end-of-session checklist, review-log entry template, resuming interrupted work), `docs/governance/readiness-checklist.md` (design readiness with evidence for each brief item, module and milestone readiness, one ordered list of owner decisions).
- Updated — `docs/planning/design-validation-report.md` part 2 (eight reviewer perspectives, findings V-25 to V-38, packages E and F); `AGENTS.md` (task-based reading via session handoff, module registry, design and documentation rules; V-33); `CLAUDE.md` (governance pointers, registry, chore and matrix pointers, current blocking decisions; V-34); `docs/README.md` (document map); `docs/planning/design-program.md` (Phase 8 in review).

Checks run (scripts outside the repository, see V-31): links and anchors over `docs/`, `CLAUDE.md`, `AGENTS.md`, `README.md` → 63 files, 0 problems; traceability check → 288 criteria, 0 undefined, 0 unowned, 0 owned twice; status lines, `[OPEN]` markers and module readiness checklists read for every document. Not run: lint, typecheck and tests (no code changed).

Assumption: the design brief that names the eight perspectives is not in the repository; the report uses a conventional set (product owner, end user, architect, security, data, QA, operations, implementing agent).

Findings: V-25 (High) staging and production lack the D23 prerequisite; V-26 (Medium) "production" means demo in the roadmap and real customers in the deployment document, and I-1/I-2 are gated inconsistently; V-38 (Medium) five modules have no CSRF criterion; V-31 (Medium) the check scripts are not in the repository; V-33 (Medium) AGENTS.md reading list outdated; V-37 (Medium) D01, D02, D14, D22 still Proposed; V-27 to V-30, V-32, V-34 to V-36 (Low) stale statuses, screen-map rows, table count, test titles, design-program checklist, Platform criteria header.

Review steps for the owner: read the readiness checklist (§3–§4), the report's part 2 §7 and §9, and the diffs of AGENTS.md and CLAUDE.md. Decide packages E and F, the V-31 tooling change and the perspective set. Expected outcome: approval of the governance documents and agent instructions, packages applied, design readiness accepted; implementation then waits only on the owner decisions in readiness §4.

Uncommitted: all files above.
### 2026-12-05 · Design program Phase 8 · APPROVED AND APPLIED

Owner decision in session: approve the governance documents, the AGENTS.md and CLAUDE.md changes, packages E and F, the V-31 tooling change and the eight perspectives, and accept design readiness (recorded as D42). Phase 8 drafts committed as `caada14`.

This change applies package E (D23 prerequisite for M03-C05 and M10; production defined as the deployed MVP with fictional data, real customers after M11; I-1 and I-2 before the production deploy, in the roadmap, prompt.md, progress.md and deployment document; status lines of vision, glossary and requirements; README owner list; screen-map rows; database table count and ledger milestone; testing note on M02 test IDs; design-program checklist moved to the readiness checklist; Platform criteria header) and package F (AC-CUS-031, AC-LEA-034, AC-SAL-042, AC-ENG-038, AC-ANL-035, owned by M04-C02, M05-C03, M05-C05, M06-C04 and M08-C02, with "also" parts in earlier chores; matrix regenerated). Deviation from the proposal: V-38 named each module's first chore as owner; the D41 rule requires the chore in which every operation the criterion covers exists, so the last one was used.

Checks: traceability → 293 criteria, 0 undefined, 0 unowned, 0 owned twice; matrix criteria, test and chore columns regenerated from the specifications (24 rows changed, all CSRF-related); links and anchors → 63 files, 0 problems. Not run: lint, typecheck and tests (no code changed). The design program is closed.
### 2026-12-05 · V-31 documentation check script · DONE BY OWNER REQUEST

Tooling change approved with D42, made after the design program closed. Added `scripts/check-docs.mjs` (node built-ins only, no new dependency) and the `pnpm docs:check` command. It checks relative links and anchors in `docs/`, `README.md`, `AGENTS.md` and `CLAUDE.md`; that every acceptance criterion is defined once and cites a defined test case; that every non-Identity criterion is owned by exactly one chore in prompt.md; that every test case is cited by a criterion or assigned in the matrix; and that the matrix's criteria and test columns equal the specification rows. Not added to CI (needs separate approval).

Checks: `pnpm docs:check` → 63 documents, 93 requirements, 293 criteria, 76 test cases, no problems (exit 0); `pnpm exec biome lint scripts/check-docs.mjs --error-on-warnings` → exit 0; negative test on a copy of the docs with a missing file, a bad anchor, an undefined owned criterion, an unowned criterion and a matrix mismatch → all five reported, exit 1. Docs updated to name the command: change management §5, readiness checklist, traceability matrix, CLAUDE.md.
### 2026-12-05 · Package G consistency corrections and identifier legend · REVIEW

Summary: proposal only, under [change management §3](governance/change-management.md#3-changing-an-approved-document). Ten corrections (G-01 to G-10) and an identifier legend, recorded as D43 (Proposed). No approved document has been edited; only this entry and the D43 register row and record were added.

Origin: architecture and documentation review requested by the owner in session on 2026-12-05.

Classification: Correction. Behaviour, scope, permissions, contracts, schemas, criteria, chores and tests are unchanged.

Traceability impact: none. No `R*`, `REQ-*`, `AC-*`, `TC-*` or chore line changes ownership or wording of a criterion, so the [traceability matrix](planning/traceability-matrix.md) is untouched.

**Fix 1 — contradictions and stale text**

| ID | Document | Current text | Proposed text |
|---|---|---|---|
| G-01 | [progress.md](progress.md) Milestones table | Ends at M10, while "Overall" says 11 milestones and the chore table lists M11 | Add row: `M11 Customer readiness \| Workspace erasure; export only if legal review requires it \| Not started` |
| G-02 | progress.md "Waiting on the owner" | "Approve M02-C04 (password recovery). Review decisions D13 and D14" | "Approve M02-C04 (password recovery). To unblock M03-C01: accept D01, D02, D14 and D22 and set the owned-workspace cap (W3). Full order in the [readiness checklist](governance/readiness-checklist.md#4-owner-decisions-in-the-order-they-block)" |
| G-03 | progress.md "Design program" paragraph | Phase-by-phase history that says both "Phase 4 is in progress" and "Phase 4 is complete" | "Design program: complete (D42). Phases 0–8 were approved on 2026-12-04 and 2026-12-05 (D15–D42); no chore was added or changed by design work. Implementation resumes with M03-C01 once the decisions in the readiness checklist are made. Phase history is in the [design program tracker](planning/design-program.md#phase-tracker)." |
| G-04 | [Tenancy specification](modules/tenancy/specification.md) §A Release, §M intro, §M last row | "Erasure request (CAP-032 part) in a pre-customer chore (Phase 7)"; "to be reconciled there in Phase 7"; row "Pre-customer chore (Phase 7)" | "Erasure request (CAP-032 part) in M11-C01"; "Matches the M03 and M11 chores in the roadmap and prompt.md (D41)."; row label "M11-C01 (Tenancy), M11-C02 (Platform runner and purgers)" with scope and prerequisites unchanged |
| G-05 | [decisions.md](decisions.md) "Decisions needing the owner" | Nine rows, two of them duplicates ("Accept D01–D12" and "Accept D01–D14"), one marked decided (D38), one referring to Phase 1 as future | Replace the table with one sentence linking to [readiness checklist §4](governance/readiness-checklist.md#4-owner-decisions-in-the-order-they-block), which already owns the ordered list. **Needs explicit approval: decisions.md is append-only** |
| G-06 | [engineering-standards.md](engineering-standards.md) "Reusable UI" | "Follow the motion and performance rules in [ui-design.md]" (rules moved by D38) | Link to [UI/UX: Motion and performance](ui-ux.md#motion-and-performance) |
| G-07 | engineering-standards.md status line | "Status: Proposed, in use" | "Status: Approved design, mapped by the [standards index](standards/README.md) (D39)." **Owner to confirm**: D39 approved the index that names this document authoritative; if that was not meant to approve its content, keep "Proposed" and add it to the readiness checklist instead |
| G-08 | [modules/README.md](modules/README.md) "Proposals inside a specification" | Describes marking items *Proposed in this specification*; every approved specification now uses *settled by this specification* | "**Items settled by a specification.** Where a specification settles an item that the workflows left open, the item is marked *settled by this specification* with the decision that approved it (for example D30)." |
| G-09 | [prompt.md](implementation-plan.md) title | "Codex prompts — execute one chore per turn" | "Chore prompts — execute one chore per turn" |
| G-10 | [Roadmap](implementation-plan.md) status line, M01 and M02 headings and deliverable lists | Status line repeats "M01 approved; M02 in review"; headings carry ✅ and 🟡; M01–M02 deliverables are `- [x]` while M03–M11 are plain bullets (status in three places, finding F08) | Status line keeps only "Live status is in progress.md, the only status source"; remove ✅ and 🟡 from headings; M01–M02 deliverables become plain bullets. The release checklist keeps its boxes (it is a gate, not status) |

**Fix 2 — identifier legend**

Add a section "Identifiers" to the [glossary](product/glossary.md), after "How to use this glossary", with this table. Add one line under the D18 table in the [design program](planning/design-program.md#identifier-scheme-d18): "The complete list, including families added after D18, is in the glossary."

| ID | Meaning | Defined in |
|---|---|---|
| `Rnn` | Product requirement | requirements.md |
| `OBJ-nn` | Business objective | product/vision.md |
| `P-nn` (two digits) | Persona | product/vision.md |
| `CAP-nnn` | Capability, independent of modules | product/scope.md |
| `G1`–`G4` | Scope gate question (Phase 1) | product/scope.md |
| `Post-MVP Wn` | Post-MVP release wave. Always written with "Post-MVP" | product/scope.md |
| `WF-nn`, `WF-nn.ACn` | Workflow and workflow-level criterion | workflows/ |
| `Wn` (bare) | Workflow gate decision W1–W11 (D29) | workflows/README.md |
| `MOD-<CODE>` | Module | architecture/module-registry.md |
| `REQ-`, `US-`, `BR-`, `TC-<CODE>-nnn` | Module requirement, user story, business rule, test case | The module specification (global `BR-*` in the domain model) |
| `AC-<CODE>-nnn` | Acceptance criterion | The module's acceptance-criteria.md |
| `EVT-<context>.<name>.vN` | Domain event | architecture/event-catalog.md |
| `TM-nn` | Threat | architecture/threat-model.md |
| `threat-model P-n` | Proposal from the threat model (P-1 to P-3). Always written with "threat-model" | architecture/threat-model.md §4 |
| `TA-n` | Amendment one specification made to another (TA-1 phone region, D33; TA-2 timeline reads, D35; TA-3 query compiler, D36; TA-4 erasure, D37) | The amending specification and its decision |
| `I-n` | Identity gap awaiting an owner decision | modules/identity/specification.md |
| `Mnn`, `Mnn-Cnn` | Milestone and chore | Roadmap, prompt.md |
| `Dnn` | Decision | decisions.md |
| `Fnn` | Phase 0 finding (snapshot) | planning/current-state.md |
| `V-nn` | Consistency-review finding (snapshot) | planning/design-validation-report.md |

Collision rule (D43): IDs are not renumbered (D18). Where the threat model itself lists P-1 to P-3 and where scope.md lists waves, the qualifier is already implied by the document; elsewhere, citing text uses "threat-model P-n" and "Post-MVP Wn". Current citations already follow this except the D32 register row, which is an accepted record and stays as written.

Apply order on approval (change management §3 step 6): Tenancy specification (G-04) → modules/README (G-08) → engineering-standards (G-06, G-07) → glossary and design program (fix 2) → roadmap and prompt.md (G-09, G-10) → progress.md (G-01 to G-03) → decisions.md (G-05) → D43 status to Accepted and a new review-log entry.

Checks run for this proposal: `pnpm docs:check` → 63 documents, 93 requirements, 293 criteria, 76 test cases, no problems (before this entry). Checks to run after applying: `pnpm docs:check`; read progress.md, README "Where we are" and the roadmap status line together for agreement (change management §5). Not run: lint, typecheck, tests (no code).

Open items for the owner: (1) approve or change G-01 to G-10; (2) approve editing the living table in decisions.md (G-05); (3) confirm whether D39 approved the content of engineering-standards.md (G-07); (4) approve the identifier legend and the qualifier rule instead of renumbering.

Uncommitted: this entry and the D43 register row and record in decisions.md.

Next proposed step: apply package G on approval, then continue waiting on D01, D02, D14, D22 and W3 for M03-C01.

### 2026-12-05 · Package G consistency corrections and identifier legend · APPROVED AND APPLIED

Owner decision in session: approve G-01 to G-10, the edit to the living table in decisions.md (G-05), engineering-standards.md as approved under D39 (G-07), and the identifier legend with the qualifier rule (recorded as D43, Accepted).

Files changed (updated): `docs/modules/tenancy/specification.md` (G-04, status line), `docs/modules/README.md` (G-08), `docs/engineering-standards.md` (G-06, G-07), `docs/product/glossary.md` (Identifiers section, status line), `docs/planning/design-program.md` (pointer to the legend), `docs/prompt.md` (G-09, status line), `docs/MVP-IMPLEMENTATION-PLAN.md` (G-10), `docs/progress.md` (G-01 to G-03), `docs/decisions.md` (G-05, D43 row and record, status line), `docs/README.md` (document map row for the glossary now mentions IDs). No new files. Migrations: none.

Deviation from the proposal: the proposed G-03 text said "no chore was added or changed by design work", which is wrong (Phase 7 revised the chore list, D41). Applied instead: "Phase 7 revised the chore list to the one below (D41)."

G-05 coverage check: every row removed from decisions.md is in [readiness checklist §4](governance/readiness-checklist.md#4-owner-decisions-in-the-order-they-block): D01–D14 (rows 2, 4–7, 10), hosting and email provider (rows 4, 7), retention and jurisdiction (row 9), D20 (row 11), initial defaults and field limits (D12, row 10). The D38 staging row was already decided.

Checks: `pnpm docs:check` → 63 documents, 93 requirements, 293 criteria, 76 test cases, no problems (exit 0); search for "Phase 7)", "reconciled there", "Proposed in this specification", "Codex", ✅ and 🟡 in the modules, prompt.md, roadmap and engineering standards → no stale hits; progress.md "At a glance", README "Where we are" and the roadmap status line read together → agree. Not run: lint, typecheck, tests (no code changed).

Not changed, noted for later: the M02 exit-gate sentence in the roadmap still says "M02-C04 awaits owner approval" (status inside a gate description); it becomes stale when M02-C04 is approved.

Uncommitted: all files above, plus the D43 proposal entry. Commits happen only when the owner asks.

Next proposed step: none from this package. M03-C01 still waits on D01, D02, D14, D22 and W3.

### 2026-12-05 · M02-C04 and decisions D01, D02, D14, D22 · APPROVED AND APPLIED (D44)

Summary: The owner approved M02-C04 (forgot and reset password), closing M02, and accepted D01, D02, D14 and D22 as written. Recorded as D44 and applied to the status and readiness documents. No behaviour, contract, schema, criterion or test changes.
Files changed: updated `docs/decisions.md` (status line, register rows D01, D02, D14, D22, new D44 row, D01, D02, D14 and D22 record status lines, D44 record), `docs/progress.md` (At a glance, M02 milestone, M02-C04 → DONE), `docs/README.md` (Where we are, milestone diagram, Waiting on you), `docs/governance/readiness-checklist.md` (§2 module readiness, §3 M02 and M03 rows, §4 items 1–2 marked done), `docs/modules/README.md` (readiness column), section N in the Tenancy, Audit, Platform, Customers and Leads specifications, `docs/architecture.md` (status line), `docs/MVP-IMPLEMENTATION-PLAN.md` (M02 exit-gate sentence, noted as stale in the package G entry), `docs/prompt.md` (M02 status line).
Not changed: `docs/planning/current-state.md` R01 row still says "M02-C04 in review"; it is a dated snapshot whose status line changes only after approval (change management §2).
Migrations: none.
Checks: `pnpm docs:check` → 63 documents, 93 requirements, 293 criteria, 76 test cases, no problems (exit 0). Not run: lint, typecheck, tests (no code changed).
Manual test steps: read progress.md "At a glance", README "Where we are" and readiness checklist §3–§4 together; all three should say M02 is done and M03-C01 waits only on W3.
Security and performance notes: none; D01 and D22 are now binding for M03-C01 and M03-C02 (RLS, restricted app role, shared pool).
Open items and blockers: W3 (per-user cap on owned workspaces, BR-TEN-022) is still `[OPEN]` and is the only box unchecked in Tenancy section N. Owner.
Uncommitted: yes, all files above. Commits happen only when the owner asks.
Next proposed step: M03-C01, waiting on the W3 value.

### 2026-12-05 · W3 owned-workspace cap · APPROVED AND APPLIED (D45)

Summary: The owner set the per-user cap on owned workspaces (W3) to 10. Recorded as D45; BR-TEN-022 states the value and Tenancy section N is fully checked, so M03-C01 to C04 have no open owner prerequisites.
Files changed: updated `docs/decisions.md` (D45 row and record), `docs/modules/tenancy/specification.md` (BR-TEN-022, status line, section N), `docs/modules/README.md`, `docs/governance/readiness-checklist.md` (§2, §3, §4 item 3), `docs/progress.md`, `docs/README.md`, `docs/workflows/README.md`, `CLAUDE.md` (open-decision line removed).
Migrations: none.
Checks: `pnpm docs:check` → 63 documents, 93 requirements, 293 criteria, 76 test cases, no problems (exit 0). Not run: lint, typecheck, tests (no code changed).
Open items and blockers: none for M03-C01 to C04. M03-C05 waits on D08 and D23.
Uncommitted: committed with this entry at the owner's request.
Next proposed step: M03-C01.

### 2026-12-05 · M03-C01 · IN_PROGRESS (server half done; paused before the web UI)

Summary: The contract, migrations, Platform services (transaction context, idempotency, rate limiter) and the five Tenancy operations are implemented and tested against real PostgreSQL and Redis. The web half (app shell, onboarding, switcher, general settings, browser test TC-TEN-009) has not started: installing the D38 UI packages was blocked by the local agent permission policy and waits for the owner.

Contract: new `docs/openapi/modules/tenancy/{paths,schemas}.yaml` with `listMyWorkspaces`, `createWorkspace`, `getWorkspace`, `updateWorkspace`, `getMyMembership`; shared `IdempotencyKey` and `WorkspaceId` parameters, `ApiError` schema and `Api*` responses. Bundle and client types regenerated; legacy Nest document regenerated with matching decorators.
Files changed: created `apps/api/src/platform/{database,errors,idempotency,rate-limit,module,public}.ts`, `apps/api/src/tenancy/{workspaces,controller,types,permissions,currency,module,public}.ts`, `apps/api/src/auth/{access,public}.ts`, `packages/contracts/src/tenancy.ts`, `packages/database/src/schema/{tenancy,platform}.ts`, migrations `0002_tenancy_platform.sql` (generated) and `0003_tenancy_rls.sql` (hand-written RLS, policies, grants), tests `apps/api/tests/tenancy.test.mjs` and `tenancy-permissions.test.mjs`. Updated `apps/api/src/app.ts`, `apps/api/src/auth/{http,controller,module}.ts` (CSRF and cookie helpers extracted, behaviour unchanged), package exports in `packages/{contracts,database}/package.json`, `packages/database/tests/foundation.test.mjs` (journal now 4 migrations and 7 tables), generated `docs/openapi.json`, `docs/openapi/generated/openapi.json`, `packages/contracts/openapi.d.ts`, `packages/api-client/src/generated/schema.ts`.
Migrations: `0002_tenancy_platform` creates `workspaces`, `workspace_memberships`, `idempotency_keys`; `0003_tenancy_rls` adds the composite erasure-requester FK, RLS with tenant and D31 bootstrap policies on all three tables, and revokes DELETE on workspaces and memberships and UPDATE on idempotency keys from `folio_app`. Additive; no data changes.
Checks (2026-12-05, local Docker 29.10.1):
- `pnpm api:lint` → valid; `pnpm api:check` → bundle reproduced, inventory, wire schemas and security match the Nest baseline; `pnpm api:diff 8187ca9` → no breaking changes (additions only).
- `pnpm lint` → exit 0; `pnpm architecture:check` → 2 of 2 pass; `pnpm typecheck` → exit 0; `pnpm build` → exit 0.
- `pnpm test` → exit 0, 19 of 19 (database 3, API/web/workspace 16), including the M02 registration, session and recovery browser suites after the auth helper refactor, TC-TEN-001 and the Tenancy integration test (6 subtests).
Criteria covered so far: AC-TEN-001 (except the audit row), 002 (except the audit row), 003, 004, 005, 006, 007, 008, 009, 011, 012, 013, 052; AC-PLT-005, 007 to 012. AC-TEN-010 (browser switch) is not yet covered. Not run: `pnpm audit` (no dependency change yet); Swagger manual check (planned with the web half).
Decisions taken as documented defaults, for owner review:
- The audit clause of AC-TEN-001 and AC-TEN-002 is verified in M03-C03, when audit storage exists; code comments mark where the append goes.
- A Platform `Database` provider holds the one new pool; Identity and Health move onto it in M03-C02 (D22) together with after-commit callbacks and retries.
- Creation rate limit counts every attempt, including idempotent retries (documented in the contract); the cap counts Active Owner memberships in workspaces of any status.
- Malformed workspace IDs return 400, not 404.
- The currency allowlist follows ISO 4217 minor units; 11 codes (for example AFN, IRR) format with 0 decimals in ICU, so M05 money display must force two decimals.
- Searchable currency and timezone pickers: planned as native selects with type-ahead unless the owner approves an extra combobox dependency (cmdk).
Security notes: every unsafe Tenancy operation checks Origin and CSRF; workspace context comes only from the server; RLS fails closed without context (tested with the app role); forged cross-workspace inserts and deletes are refused by the database.
Open items and blockers: approval to install the D38 packages (`radix-ui`, `lucide-react`, `class-variance-authority`, `clsx`, `tailwind-merge`, and dev-only `tailwindcss`, `@tailwindcss/postcss`). Owner.
Uncommitted: yes, every file above.
Next step: finish M03-C01's web half after the install, run TC-TEN-009 in Chromium and the manual Swagger check, then mark REVIEW.

### 2026-12-05 · M03-C01 · REVIEW

Summary: The web half is done on top of the server half recorded in the IN_PROGRESS entry above. Users can create a workspace (onboarding), choose or switch workspaces, and read or change Settings → General in an application shell built on shadcn/ui (Radix), Lucide and Tailwind (D38). Visual design followed the `ui-design` skill: tokens and rules extracted into `apps/web/DESIGN.md`, two screenshot critique rounds at 1440 and 375 px, findings fixed.
Dependencies (installed by the owner, pinned): `radix-ui` 1.8.2, `lucide-react` 1.87.0, `class-variance-authority` 0.7.1, `clsx` 2.1.1, `tailwind-merge` 3.7.3; dev `tailwindcss` 4.3.5, `@tailwindcss/postcss` 4.3.5. Peer ranges include React 19. `pnpm audit --audit-level high` → exit 0, 6 moderate advisories, all through dev tooling (drizzle-kit → esbuild; testcontainers → uuid, glob, minimatch); none through the new packages. TM-22 recorded 5; the sixth is a new upstream advisory on the same chains.
Files changed (web half): created `apps/web/DESIGN.md`, `apps/web/postcss.config.mjs`, `apps/web/app/tailwind.css`, `apps/web/lib/cn.ts`, `apps/web/components/ui/{button,badge,skeleton,dropdown-menu,sheet}.tsx`, `apps/web/components/shared/{select-field,error-state,toast,page-header}.tsx`, `apps/web/features/auth/public.ts`, `apps/web/features/tenancy/{api,session,queries,options,labels,app-shell,workspace-switcher,workspace-entry,onboarding,workspace-home,general-settings}.tsx|ts`, routes `apps/web/app/{workspaces,onboarding}/page.tsx`, `apps/web/app/w/layout.tsx`, `apps/web/app/w/[workspaceId]/{layout,page}.tsx`, `apps/web/app/w/[workspaceId]/settings/page.tsx`, tests `apps/api/tests/tenancy-browser.test.mjs` and `apps/api/tests/web-server.mjs`. Updated `apps/web/app/design-system.css` (shell tokens, `border-box`, `body` margin 0, `secondary-action`, `field-hint`), `apps/web/app/layout.tsx`, `apps/web/proxy.ts` (workspace routes), `apps/web/app/login/page.tsx` ("Continue to your workspace"; Sign out becomes secondary), `apps/web/features/auth/auth-layout.tsx` (two brand labels), `apps/web/components/shared/form-field.tsx` (optional hint), `apps/web/package.json`, `pnpm-lock.yaml`, `biome.json` (Tailwind CSS directives), docs listed below.
Migrations: none beyond the server half.
Checks (2026-12-05):
- `pnpm lint` → exit 0 (204 files); `pnpm typecheck` → exit 0; `pnpm build` → exit 0; `pnpm architecture:check` → 2 of 2 pass.
- `pnpm api:check` → exit 0; `pnpm api:diff 8187ca9` → no breaking changes.
- `pnpm test` → exit 0, 20 of 20: database 3; API, web and workspace 17, including the M02 registration, session, recovery and auth-layout browser checks after the global CSS changes, TC-TEN-001, the Tenancy integration test and TC-TEN-009.
- `pnpm docs:check` → no problems.
Browser verification (Chromium, TC-TEN-009, disposable stack): onboarding with browser-suggested time zone (Europe/Berlin) and phone country (GB), empty-submit errors, creation landing in the new workspace; switcher with Owner, Manager, Rep and an erasure-scheduled workspace (disabled); AC-TEN-010: after switching, zero requests for the previous workspace and its name gone from main content and sidebar; Manager sees read-only settings with no Save; Owner saves name and phone country (database shows version 2); a change made elsewhere produces the conflict warning and the form shows the new values; mobile drawer opens, closes on Escape and returns focus; selection page with a 200-character name; unknown workspace shows "This workspace is not available"; sign-in page link and sign-out from the shell. No horizontal overflow at 320, 375, 768, 1024 and 1440 px on onboarding, home, settings and selection; no page errors.
Visual review (screenshots seen): onboarding 1440 and 375, home 1440 and 375, drawer 375, switcher 1440, settings saved, read-only and conflict 1440, selection 1440. Round 1 found and fixed: 8 px body margin, 16 px select text beside 14 px inputs, heavy disabled primary button, header repeating the page title (now a breadcrumb), switcher names truncated early, hint and error order differing between fields, conflict shown as an error rather than a warning, 1259 px overflow on the selection page (Chromium now applies `.auth-content a { justify-self: start }` in block layout; fixed with explicit width and `border-box`). Round 2 found and fixed: a stale "Settings saved." toast during a conflict. Not checked: screen readers, browsers other than Chromium, 200% zoom, dark theme (none offered), memory profiling of repeated switches (M09-C03).
Manual Swagger check: dev API (`NODE_ENV=development`) on a spare port; `/api/docs` → 200; `/api/docs-json` lists `listMyWorkspaces`, `createWorkspace`, `getWorkspace`, `updateWorkspace`, `getMyMembership` with the documented statuses; `GET /api/v1/workspaces` without a session → 401 `UNAUTHORIZED`; `POST` with a foreign Origin → 403 `FORBIDDEN`. Mutations from Swagger itself are refused by the Origin rule, as for auth (openapi/README).
Manual test steps:
1. `pnpm build`, start services, `pnpm db:migrate`, start the API (`NODE_ENV=development`) and web. Register and verify a fictional user, sign in. Expected: the sign-in page shows "Continue to your workspace".
2. Continue. Expected: "Create your workspace" with your browser's time zone and country preselected. Submit empty: field errors. Enter a name, choose a currency, submit. Expected: the new workspace's home with "You are an Owner in this workspace."
3. Open Settings, change the name, save. Expected: "Settings saved." and the switcher shows the new name. In SQL, `select name, version from workspaces` shows version 2.
4. Open the switcher, "Create workspace", create a second one, then switch back. Expected: the previous workspace's data never appears in the other.
5. Narrow the window below 768 px. Expected: a menu button opens the navigation drawer; Escape closes it.
6. In SQL, set your membership in one workspace to `REP`; reload its settings. Expected: read-only fields and the notice "Only Owners and Admins can change these settings."
Security and performance notes: unsafe calls go through one transport that fetches CSRF proof and restores the session once through the existing cross-tab lock; query keys include identity and workspace; switching cancels and removes the previous workspace's queries; identity change in any tab clears the cache. Names render as text only. One request per screen for settings and membership; no polling.
Deviations and open items for the owner:
- Approve `apps/web/DESIGN.md` (extracted from ui-ux.md and the tokens; adds shell tokens and darkens `--ink-subtle` to #5f6e85 for 5.2:1 contrast).
- Currency and time zone pickers are native selects with type-ahead, not searchable comboboxes (Tenancy §J says "searchable"); a combobox needs `cmdk` or a hand-built listbox.
- Sign-in does not redirect automatically after login; it offers "Continue to your workspace", keeping the M02 sign-in page behaviour and tests unchanged.
- Carried from the server half: audit clause of AC-TEN-001/002 in M03-C03; creation rate limit counts retries; malformed workspace IDs return 400.
Uncommitted: yes, everything since commit 8187ca9. Commits happen only when the owner asks.
Next proposed chore: M03-C02, after approval of M03-C01.

### 2026-12-05 · M03-C01 · APPROVED

The owner approved M03-C01 as reviewed, including `apps/web/DESIGN.md`, native selects for currency and time zone, the "Continue to your workspace" sign-in step, and the carried deviations (audit clause in M03-C03, retries counted by the creation limit, 400 for malformed workspace IDs). Committed at the owner's request. Next: M03-C02.

### 2026-12-05 · M03-C02 · REVIEW

Summary: Every API context now uses one PostgreSQL pool, one unit of work and one Redis command client per process (D22). The unit of work joins nested participants into one transaction, runs after-commit callbacks only after a successful commit, and retries retry-safe work on serialization failures and deadlocks. Identity and Health moved onto the shared pool and client; Identity's rate limits moved onto the shared limiter, which fixes Identity gap I-4 (Retry-After is the remaining window). The architecture gate now rejects any pool or Redis client created outside Platform (BR-PLT-001).
Contract: no API change. `pnpm api:check` → exit 0; `pnpm api:diff fd3f0d7` → no changes.
Files changed: created `apps/api/src/platform/redis.ts`, `apps/api/tests/platform.test.mjs`. Updated `apps/api/src/platform/{database,rate-limit,module,public}.ts`, `apps/api/src/auth/{http,sessions,registration}.ts`, `apps/api/src/health/module.ts`, `tests/architecture.test.mjs` (new rule and fixture cases), `apps/api/tests/tenancy.test.mjs` (TC-TEN-004 subtest; limiter construction), `apps/api/tests/recovery.mjs` (Retry-After assertion now expects the remaining window, 3501–3600 s, instead of exactly 3600, per Platform §5 and I-4), `docs/progress.md`, this log.
Migrations: none. RLS for workspaces, memberships and idempotency keys shipped with M03-C01 (needed by its bootstrap policies); this chore proves it fails closed.
Checks (2026-12-05):
- `pnpm lint` → exit 0 (206 files); `pnpm typecheck` → exit 0; `pnpm build` → exit 0; `pnpm architecture:check` → 2 of 2 pass.
- `pnpm test` → exit 0, 27 of 27 (database 3; API, web and workspace 24), including the M02 health, registration, session and recovery suites on the shared pool and limiter, and the M03-C01 Tenancy and browser tests.
- New: TC-PLT-001 (AC-PLT-001 peak app connections 1–3 with `DB_POOL_MAX=3` while 60 concurrent requests hit health, auth and tenancy routes; AC-PLT-002 same backend PID, no context and no rows on reuse; AC-PLT-004 nested writes and after-commit skipped on rollback, callback sees committed rows; retries 2 then 3 attempts for retry-safe work, 1 otherwise); TC-PLT-002 (AC-PLT-003: workspaces, memberships and idempotency keys return no rows and refuse inserts without context or with an empty setting, and with A's context never show or accept B's rows); TC-TEN-004 (AC-TEN-020 and the workspace-route part of AC-TEN-021: B's ID returns the same 404 code and message as a random ID on GET, GET /me and PATCH, and B is unchanged; AC-TEN-022, AC-TEN-023; the composite erasure-requester foreign key rejects a membership of another workspace).
Not covered in this chore, by dependency: AC-TEN-024 (team-member composite FK) and the membership, team and invitation IDs of AC-TEN-021 need tables and routes that M03-C03 and M03-C04 create; they are tested there. Not run: browser checks beyond the regression suite (no UI change), Swagger (no API change), `pnpm audit` (no dependency change).
Manual test steps: (1) start services and the API with `DB_POOL_MAX=2`; sign in and open several workspace pages and `/api/v1/health/ready` in parallel; `select count(*) from pg_stat_activity where usename = 'folio_app'` never exceeds 2. (2) `docker compose pause redis`; `/api/v1/health/ready` → 503 and sign-in → 503; unpause; both recover. (3) Trigger the forgot-password limit; the 429's `Retry-After` is under 3600 when retried a minute later.
Security and performance notes: tenant context is only ever set by the unit of work, transaction-local; a nested unit cannot change it. Post-commit callbacks cannot roll back a commit and their failures are logged without detail. One pool replaces up to four per process, so the connection budget in deployment §5 now holds as written.
Open items for the owner: (1) mark Identity gap I-4 as fixed in the Identity specification (approved document; change needs your approval); (2) the uncommitted `pnpm-workspace.yaml` release-age exemptions from the UI package install.
Uncommitted: yes, every file above.
Next proposed chore: M03-C03, after approval.

### 2026-12-05 · M03-C02 · APPROVED

The owner approved M03-C02 as reviewed. Committed at the owner's request. Still open: marking Identity gap I-4 fixed in the Identity specification, and the uncommitted `pnpm-workspace.yaml` release-age exemptions. Next: M03-C03.

### 2026-12-05 · M03-C03 · REVIEW

Summary: Workspace requests now pass one pipeline (D27) before any handler: workspace ID, Origin and CSRF for unsafe methods, authentication, active membership, then a declared permission from the single role-to-permission table, which now holds every permission in the Tenancy, Customers, Leads and Sales specifications. Every response carries a server-generated `X-Request-Id` that error bodies and audit entries repeat. Audit storage and `append` are in place, and Tenancy writes an entry for every change in the same transaction. Members can be listed (cursor pages; emails for Owner and Admin only) and changed (role or deactivation) under BR-TEN-004, the Admin-on-Admin rule and last-Owner protection under lock.
Contract: `listMemberships` and `updateMembership` added to `docs/openapi/modules/tenancy`; shared `MembershipId` parameter and `RequestId` header (`docs/openapi/shared/headers.yaml`), referenced by every shared `Api*` response; `updateWorkspace` description states the no-op behaviour. `pnpm api:lint` → valid; `pnpm api:check` → exit 0 (bundle, inventory, wire schemas and security match the Nest baseline); `pnpm api:diff 1ac0785` → no breaking changes (additions only). Bundle and client types regenerated.
Files changed: created `apps/api/src/audit/{append,public}.ts`, `apps/api/src/auth/directory.ts`, `apps/api/src/platform/request-context.ts`, `apps/api/src/tenancy/{pipeline,memberships,scope}.ts`, `packages/database/src/schema/audit.ts`, migrations `0004_audit_logs.sql` (generated) and `0005_audit_rls.sql`, `docs/openapi/shared/headers.yaml`, tests `apps/api/tests/{members.test.mjs,stack.mjs}`. Updated `apps/api/src/app.ts` (request ID middleware first; Swagger strict-input patches), `apps/api/src/platform/{errors,public}.ts`, `apps/api/src/auth/{http,module,public}.ts`, `apps/api/src/health/module.ts` (error IDs from the request context), `apps/api/src/tenancy/{controller,workspaces,permissions,types,module,public}.ts`, `packages/contracts/src/tenancy.ts`, `packages/database/package.json`, `apps/api/tests/tenancy-permissions.test.mjs`, `packages/database/tests/foundation.test.mjs` (journal now 6 migrations, 8 tables), generated `docs/openapi.json`, `docs/openapi/generated/openapi.json`, `packages/contracts/openapi.d.ts`, `packages/api-client/src/generated/schema.ts`, `docs/{api-contracts,testing,progress}.md`, this log.
Migrations: `0004_audit_logs` creates `audit_logs` with the composite actor FK to memberships, the two indexes and checks; `0005_audit_rls` enables RLS with the workspace policy and revokes UPDATE, DELETE and TRUNCATE from `folio_app`. Additive. The change-set size check in SQL is a backstop at 9216 bytes of `jsonb`; the service enforces 8 KiB of serialized JSON (BR-AUD-004), because `jsonb` adds header bytes and an exactly-8-KiB entry would otherwise be refused. Schema and snapshots checked with `drizzle-kit generate` → no schema changes.
Checks (2026-12-05):
- `pnpm lint` → exit 0 (219 files); `pnpm typecheck` → exit 0; `pnpm build` → exit 0; `pnpm architecture:check` → 2 of 2 pass.
- `pnpm test` → exit 0, 35 of 35 including subtests: database 3; API, web and workspace 32. Earlier chores' suites (M02 auth and browser, M03-C01 Tenancy and Chromium, M03-C02 Platform) pass on the pipeline unchanged except the journal count.
- New: TC-TEN-001 unit (full catalogue against an independent transcription of the four specifications; every role's list equals its column, AC-TEN-016; every unticked pair denied; AC-TEN-057: all 5 workspace routes declare existing permissions). TC-AUD-003 (forbidden keys at any depth, 8 KiB accepted and 8 KiB + 1 byte refused, bytes not characters, action and entity formats). Members integration: TC-TEN-008 (AC-TEN-014: 60 members, limit 25, 3 pages, every member once in joining order; limit 101, 0, non-numeric, unknown status, foreign or mismatched cursor → 400; AC-TEN-015: no email key for Rep, emails for Owner); TC-TEN-001 and TC-TEN-005 (AC-TEN-019, 025, 026, 027, 050 on `updateMembership`, AC-TEN-017 deactivated member → 404); TC-TEN-005 (AC-TEN-028 four ways including an Admin; AC-TEN-029 five rounds of concurrent mutual demotion → one 200, one 409 LAST_OWNER, one Active Owner left); TC-TEN-010 and TC-AUD-001 (AC-TEN-048 including a failing audit write rolling the change back; AC-AUD-001, 002, 003, 008; AC-TEN-001 and AC-TEN-002 audit clauses deferred from M03-C01); TC-PLT-006 (AC-PLT-013 error `requestId` equals the header and the audit entry's `request_id`; AC-PLT-014 inbound `X-Request-Id: attacker-chosen-id` never adopted); TC-AUD-002 (AC-AUD-004, 005, and the composite actor FK).
Manual Swagger check: dev API on a spare port; `/api/docs-json` lists `listMemberships` (200, 400, 401, 403, 404, 503) and `updateMembership` (200, 400, 401, 403, 404, 409, 413, 503); an unauthenticated `GET …/memberships` → 401 with `X-Request-Id` equal to `error.requestId`. Mutations from Swagger are refused by the Origin rule, as before.
Manual test steps: (1) `pnpm db:migrate`, start the API and web, sign in as a workspace Owner. (2) `GET /api/v1/workspaces/{id}/memberships` in the browser: your membership with email. (3) In SQL, add a second user as REP, then `PATCH …/memberships/{repMembershipId}` with `{"expectedVersion":1,"role":"MANAGER"}` from the browser console with the CSRF token: 200; `select action, changes, request_id from audit_logs order by occurred_at desc limit 1` shows `membership.role-changed` and the response's `X-Request-Id`. (4) Try to demote yourself while you are the only Owner: 409 `LAST_OWNER`. (5) Rename the workspace in Settings: one `workspace.updated` entry with old and new names.
Security and performance notes: the pipeline re-reads membership on every request (TM-15); `updateMembership` re-reads the caller's role under the same locks as the target, so a caller demoted concurrently cannot act on stale rights; lock order is workspace row, Owner memberships by ID, then target (Tenancy §F). Emails leave the API only for `members.email.read` (TM-20). Audit has no UPDATE or DELETE grant (TM-10). One extra insert per change; list pages are one indexed query plus one batched user lookup.
Decisions for the owner:
- Proposed Tenancy audit actions and change-set allowlist (BR-AUD-002 says the Tenancy specification declares them; it does not yet): `workspace.created` {name, currency, timezone, defaultPhoneRegion}; `workspace.updated` {changed settings fields, old and new}; `membership.role-changed` {role old/new}; `membership.deactivated` {status old/new}. Approving them means adding them to Tenancy §E or §I.
- `updateMembership` takes exactly one change per request (role or status) so each change has one entry; an unchanged role returns 200 without a new version; a role change on a deactivated member returns 409 `MEMBERSHIP_DEACTIVATED` (a code §G does not list); last-Owner protection is checked before role authorization, so an Admin attempting it gets 409 `LAST_OWNER` (AC-TEN-028 says "anyone").
- Brought forward from M03-C04: Identity `describeUsers` (REQ-IDN-012) for member names and emails.
Not covered here, by dependency: AC-TEN-018 and AC-TEN-030 need teams (M03-C04); until then a Manager's visibility scope is their own records, the narrower side. The membership, team and invitation IDs of AC-TEN-021 follow with their routes. REQ-IDN-011 (`authenticate`) is the existing `RequestAuthentication`, now used by the pipeline. Not run: browser checks beyond the regression suite (no UI change; members UI is M03-C04), `pnpm audit` (no dependency change).
Uncommitted: yes, every file above (plus the earlier `pnpm-workspace.yaml` change, not part of this chore).
Next proposed chore: M03-C04, after approval.

### 2026-12-05 · M03-C03 · APPROVED

The owner approved M03-C03 (code committed earlier as `341247f`), the proposed Tenancy audit actions and marking Identity gap I-4 fixed; recorded as D46, which adds BR-TEN-025 and also marks I-5 fixed. Not decided: committing the `pnpm-workspace.yaml` release-age exemptions. Documentation changes are uncommitted. Next: M03-C04.

### 2026-12-05 · Code review of M01–M03-C03 and corrections · REVIEW

Summary: The owner reviewed `dev` at `98fa85b` (report: 1 high, 4 must-fix and should-fix items, docs drift). Every finding was checked against the code: all confirmed except CR-6, which is allowed wiring (Nest `module.ts` to `module.ts`, engineering standards "Dependency direction"; the architecture gate passes). The owner chose to fix now: CR-1, CR-2 with CR-5, CR-3 and the docs; the rest is scheduled below. The owner confirmed I-5 as fixed (D46).
Fixed now:
- CR-1: `listMemberships` cursors that are not an object, or carry a malformed UUID or an impossible date (for example 2026-13-45 or 2026-02-30), now return 400 `INVALID_INPUT` instead of 500 or 503.
- CR-2 (SEC-03): `updateWorkspace` re-reads the caller's membership, role and the workspace status under the row lock (`reconfirmActor` in `tenancy/pipeline.ts`), so an Admin demoted or deactivated after the pipeline ran gets 403 or 404. `updateMembership` uses the same helper.
- CR-5: the email in the `updateMembership` response follows the caller's role as re-read in the transaction. Not separately testable today: every role allowed to change members may also read emails.
- CR-3: the Owner-count, target and caller queries in `updateMembership` filter by `workspace_id` explicitly as well as through RLS.
- Docs: progress "Current milestone" and the M03 row, README "Done", "Not yet" and "Next" (M01 approved 2026-12-01), Tenancy §G `updateMembership` row now states the D46 behaviour (one change per request, unchanged role, 409 `MEMBERSHIP_DEACTIVATED`), known limitations list the deferred findings and the six moderate advisories. The M03-C03 REVIEW entry above says "Uncommitted"; the code was committed as `341247f` and the docs as `98fa85b`.
Scheduled, not fixed: SEC-01 (rate limits key on the proxy address; Identity gap I-3) before staging, needs D23; SEC-02 (unverified registration can pre-claim an email) before production, needs an expiry rule from the owner; SEC-04 (per-account sign-in limit counts every attempt) and SEC-05 (no general per-user API limit on workspace routes) in M09 or earlier; CR-4 (unexpected errors become 503) with structured logging in M09-C02; security headers and the refresh-cookie path at staging or M10.
Files changed: `apps/api/src/tenancy/{pipeline,memberships,workspaces}.ts`, `apps/api/tests/members.test.mjs` (new subtest), `docs/{progress,README,review-log}.md`, `docs/modules/tenancy/specification.md`.
Checks (2026-12-05): `pnpm lint` → exit 0 (219 files); `pnpm typecheck` → exit 0; `pnpm build` → exit 0; `pnpm architecture:check` → 2 of 2; `pnpm api:check` → exit 0 (no contract change); `pnpm docs:check` → no problems; `pnpm test` → exit 0, 39 of 39 including subtests (database 3, API, web and workspace 36), with the new corrections subtest. Before the fix, CR-1 returned 500 and the CR-2 stale-Admin edit succeeded; the CR-3 case was already blocked by RLS and is now also filtered explicitly.
Uncommitted: yes, all files above.

### 2026-12-05 · Code review of M01–M03-C03 and corrections · APPROVED

The owner approved the corrections entry above (code committed as `3ed08f2`, documentation as `037d912`). The scheduled findings (SEC-01, SEC-02, SEC-04, SEC-05, CR-4, security headers and the refresh-cookie path) stay open as listed there. Next: M03-C04.

### 2026-12-05 · M03-C04 · REVIEW

Summary: Teams, team members and invitations are in place end to end. Owners and Admins invite by email (Owner only for Admin), resend, revoke and list pending invitations. The link secret is minted after commit and stored only as a SHA-256 hash (D26). Invitees preview and accept with the matching verified email, which creates or reactivates their membership. Teams can be created, renamed and deleted, and members added or removed, with team-manager flags for Manager-role members only. A Manager's visibility scope now covers the members of the teams they manage (AC-TEN-018). Changing a Manager to another role clears their flags in the same transaction (AC-TEN-030). New screens: Settings → Members (with pending invitations), Settings → Teams, and `/invitations/accept`. Deactivation and last-Owner protection were already built in M03-C03; this chore adds their UI and the remaining criteria.
Contract: 12 operations added to `docs/openapi/modules/tenancy`, with operation IDs as in §G: `listInvitations`, `createInvitation`, `resendInvitation`, `revokeInvitation`, `previewInvitation`, `acceptInvitation`, `listTeams`, `createTeam`, `renameTeam`, `deleteTeam`, `putTeamMember`, `removeTeamMember`. Also added: shared `TeamId` and `InvitationId` parameters, 17 schemas, shared error descriptions listing the new codes, and the `updateMembership` description now states BR-TEN-017. `pnpm api:lint` → valid. `pnpm api:check` → bundle reproduced; inventory, wire schemas and security match Nest. `pnpm api:diff 037d912` → no breaking changes (additions only). Bundle and both client type files regenerated.
Files changed:
- Created, API: `apps/api/src/tenancy/{teams,invitations,teams-controller,invitations-controller,cursor,http}.ts`, `apps/api/src/platform/mail.ts`.
- Created, database: migrations `0006_teams_invitations.sql` (generated) and `0007_teams_invitations_rls.sql`.
- Created, web: `apps/web/components/ui/dialog.tsx`, `apps/web/components/shared/confirm-dialog.tsx`, `apps/web/features/tenancy/{members-settings,invitations-section,teams-settings,invitation-accept,settings-nav}.tsx`, routes `apps/web/app/w/[workspaceId]/settings/{layout,members/page,teams/page}.tsx` and `apps/web/app/invitations/accept/page.tsx`.
- Created, tests: `apps/api/tests/{teams-invitations,tenancy-members-browser}.test.mjs`.
- Updated, API: `apps/api/src/tenancy/{memberships,scope,types,module,controller}.ts`, `apps/api/src/platform/{database,module,public}.ts`, `apps/api/src/auth/{directory,local-mail,public,http}.ts`, `apps/api/src/app.ts`.
- Updated, packages: `packages/database/src/schema/tenancy.ts`, `packages/contracts/src/tenancy.ts`.
- Updated, web: `apps/web/proxy.ts`, `apps/web/app/login/page.tsx`, `apps/web/features/auth/auth-layout.tsx`, `apps/web/features/tenancy/{api,queries,app-shell}.ts|tsx`, `apps/web/components/ui/button.tsx`, `apps/web/DESIGN.md`.
- Updated, tests: `apps/api/tests/{stack.mjs,tenancy-permissions.test.mjs,tenancy-browser.test.mjs}`, `packages/database/tests/foundation.test.mjs` (journal now 8 migrations, 11 tables).
- Updated, contract: the OpenAPI YAML above; generated `docs/openapi.json`, `docs/openapi/generated/openapi.json`, `packages/contracts/openapi.d.ts`, `packages/api-client/src/generated/schema.ts`.
- Updated, docs: `docs/{decisions,progress,README}.md`, this log.
Migrations: both additive.
- `0006` creates `teams` (unique `(workspace_id, lower(name))`, name check), `team_members` (primary key `(team_id, membership_id)`; composite foreign keys with `workspace_id` to `teams`, cascading for BR-TEN-019, and to `workspace_memberships`, restrict; index `(workspace_id, membership_id)`), and `invitations` (normalized-email, role, status and hash-format checks; partial unique `(workspace_id, email) WHERE status = 'PENDING'`; unique `token_hash`; composite foreign keys for inviter and accepted membership; `accepted_membership_id` set exactly when Accepted).
- `0007` enables row-level security with the workspace policy on all three tables and adds the lookup policy `invitations_token_lookup` (SELECT only, on `app.invitation_token_hash`). It also revokes DELETE and TRUNCATE on `invitations` from `folio_app`.
- `drizzle-kit generate` → no schema changes.
Checks (2026-12-05):
- `pnpm lint` → exit 0 (241 files).
- `pnpm typecheck` → exit 0.
- `pnpm build` → exit 0.
- `pnpm architecture:check` → 2 of 2 pass.
- `pnpm docs:check` → no problems.
- `pnpm test` → exit 0, 49 of 49 (database 3; API, web and workspace 46), including the two new files and every earlier suite.
- New integration suite (`teams-invitations.test.mjs`, 8 subtests against PostgreSQL, Redis and Mailpit; every response validated against the bundle):
  - TC-TEN-006, invitations: AC-TEN-031 (403 with `details.email` `i***@example.test`, no membership, invitation stays Pending), 032, 033 (two concurrent accepts → one 200 and one 400; one membership; a later accept → 400), 034 (per-workspace and per-inviter limits → 429 with Retry-After; preview limit), 035, 036 (including upper case), 037 (replaced in place, first link refused, new link works), 038, 039 (expiry set 1 s in the past in the database → 400; resend restarts it, the old link stays void), 040 (no delivered secret in audit, any invitation column, Redis keys or the API's log output; stored values are SHA-256 hashes), 041 (same membership ID, ACTIVE, new role, version 2; team membership kept, manager flag cleared).
  - TC-TEN-006, delivery and failure: failed delivery with Mailpit paused → 201 and Pending, then a resend delivers. AC-TEN-049: Redis paused → 503 and nothing created; injected insert failure → 503 with no invitation and no audit entry; failing `invitation.accepted` audit write → no membership and the invitation stays Pending.
  - TC-TEN-007 and TC-TEN-002, teams and scope: AC-TEN-018, 030 (both flags cleared, audit lists the teams, scope shrinks), 042, 044, 045, 046. BR-TEN-017: five rounds of a concurrent flag-set and role change never leave a flag on a non-Manager.
  - TC-TEN-004 and TC-PLT-003, isolation: AC-TEN-021 (eight cross-workspace attempts → 404, nothing changed), 022, 024 (composite foreign key → 23503), AC-PLT-006 (the lookup context sees exactly one row and cannot update it; no DELETE grant).
  - TC-TEN-008, CSRF: AC-TEN-050 on all ten new unsafe operations (missing token, wrong token, foreign Origin → 403, no audit entries).
- `tenancy-permissions.test.mjs` now walks every controller in `TenancyModule`: 15 workspace routes all declare permissions in the table, and the only routes outside a workspace are the four pre-membership operations.
- Browser (`tenancy-members-browser.test.mjs`, Chromium):
  - AC-TEN-047 for Rep and Owner.
  - AC-TEN-051: workspace, team and member names containing `<script>alert(1)</script>` and `<b>` render as text in the switcher, member table, team cards, toasts, dialogs and invitation preview; a dialog listener recorded no alert.
  - Invite (including ALREADY_MEMBER inline), resend, revoke with confirmation, role change with the team-manager warning and focus returning to the row's menu button, and deactivation with confirmation (that member's next page is "not available").
  - Acceptance signed out (Sign in link carries the token in a fragment), with another address (partly hidden address shown), and as the invitee (preview, join, lands in the workspace, link then invalid); the login page then offers "Continue to your invitation".
  - No sideways page scroll at 320, 375, 768, 1024 and 1440 px on Teams, Members and acceptance.
Visual review (ui-design critique, two rounds on screenshots at 1440 and 375 px: teams empty and populated, members as Owner and as Rep, role and revoke dialogs, acceptance and mismatch):
- Round 1: dialog footers stacked on desktop (`sm:` is not a configured breakpoint; now `md:`); the visually hidden "Actions" header label overflowed the page at 320 px (the table's scroll region is now `relative`).
- Round 2: clean. Known compromises: the member table scrolls sideways inside its own region below about 640 px; the team-manager checkbox wraps to a second line at 375 px.
Manual Swagger check: not exercised by hand in a browser this session. The `development Swagger serves the generated contract` test passed, and `docs/openapi.json` (the document Swagger serves) lists the 12 new operations with the statuses above. Owner action: open `/api/docs` and confirm the new operations under "tenancy".
Manual test steps:
1. `pnpm db:migrate`, start Mailpit (`--profile mail`), the API and web; sign in as a workspace Owner.
2. Settings → Members → Invite member: an address and role Rep → toast "Invitation sent…"; the email appears in Mailpit with a `/invitations/accept#token=…` link; `select token_hash from invitations` shows a 64-character hash, never the link's token.
3. Open the link signed out → "Sign in to see your invitation"; sign in with that address → "Continue to your invitation" → preview names the workspace, role and inviter → Join → lands in the workspace.
4. Open the same link again → "This invitation is no longer valid".
5. Settings → Teams → Create team; add a Manager and tick "Team manager"; change that member to Rep in Members → the flag is gone; `select action, changes from audit_logs order by occurred_at desc limit 3` shows `membership.role-changed` with `managerFlagsCleared`.
6. Deactivate a Rep → they keep their team row; their next page shows "This workspace is not available".
Security and performance notes:
- Secrets appear only in the email and the URL fragment; storage, audit, Redis and logs hold none (AC-TEN-040).
- The lookup policy is keyed to one hash and grants SELECT only; consuming happens under the invitation's own workspace context with the row locked.
- Manager-flag changes and role changes lock the same membership row (BR-TEN-017); the lock order matches §F.
- Rate limits fail closed; `createInvitation` waits for the post-commit send (4 s timeout) before responding, until M07 moves delivery to the outbox.
- Scope is one indexed query per call, never cached.
- Identity change, flagged for review: `assertBrowserCommand` now rejects only a body that is not JSON, so body-less DELETE and resend commands pass; Origin and CSRF checks are unchanged. Identity's `LocalMail` now sends through the new Platform `MailSender`.
- Web: `proxy.ts` forwards the two `/api/v1/invitations` routes.
Decisions for the owner: D47 (Proposed) declares the ten team and invitation audit actions and their fields, extends `membership.role-changed` with `managerFlagsCleared`, restricts resending Admin invitations to Owners, keeps AC-TEN-033's 400 on a repeated accept, and clears manager flags when a member is reactivated with a non-Manager role. On acceptance, BR-TEN-025 is extended and WF-02's retry row is corrected.
Deviations and open items:
- The Platform §2 lookup policy allows UPDATE; this chore grants SELECT only, which is narrower.
- An invitee who registers during acceptance must reopen the email link after verifying, because no client storage holds the token.
- Not covered by dependency: `assertActiveMember` and `describeMembers` (§H) arrive with their first consumers in M04.
- Not run: `pnpm audit` (no dependency change).
Uncommitted: yes, every file above, plus the earlier `pnpm-workspace.yaml` change, which is not part of this chore.
Next proposed step: owner review of M03-C04 and D47; M03-C05 stays blocked on D08 and D23.

### 2026-12-05 · M03-C04 · REVIEW (addendum: self-review and test hardening)

Summary: Self-review of the M03-C04 diff found one defect and six test gaps, all addressed. The defect: an Admin was shown "Resend" on an Admin-role invitation, which the server always refuses (D47 item 2); it is now hidden for non-Owners. The team card's "Adding…" label now shows only for the add request, not for a flag toggle. Nits left: `sqlState` is duplicated in `tenancy/teams.ts` and `platform/database.ts`.
Tests added:
- `teams-invitations.test.mjs`, new subtest: five concurrent invites of one address leave one Pending invitation, all return the same ID, and one entry has `replaced: false` (BR-TEN-013). Five concurrent creates of one team name give one 201 and four 409 (AC-TEN-046). A Manager in a team without the flag sees only themselves, and with the flag also its members (AC-TEN-018 boundary). An Admin cannot resend an Admin invitation but can revoke it (D47). A workspace awaiting erasure cannot be previewed or joined, and the same link works once it is active again (BR-TEN-023).
- `tenancy-permissions.test.mjs`, two unit tests: `maskEmail` edge cases, including a single-character local part, a non-ASCII first letter and an emoji as one code point; cursor binding to workspace and filter, impossible dates, missing microseconds, bad IDs and garbage, all 400.
Checks:
- `node --test apps/api/tests/teams-invitations.test.mjs` → 10 of 10, twice in a row (concurrency tests stable).
- Unit file → 5 of 5.
- `tenancy-members-browser.test.mjs` → pass after the UI change.
- `pnpm lint` → exit 0.
- Web `tsc --noEmit` → exit 0.
Mutation check: each deliberate bug was applied alone, the API rebuilt, the integration suite run, and the code restored. Every one made the suite fail:
- M1, email match skipped on preview and accept → AC-TEN-031 subtest fails.
- M2, manager flags kept on role change → teams subtest fails (AC-TEN-030).
- M3, scope ignores the manager flag → edge-case subtest fails.
- M4, a wrong hash stored at delivery → six subtests fail.
- M5, manager flag allowed for any role → teams subtest fails (AC-TEN-044).
- M6, an Admin may invite as Admin → AC-TEN-035 subtest fails.
- After restoring, the six original lines were confirmed by grep and the API was rebuilt.
Not run again: the full `pnpm test`, last run before this addendum at 49 of 49; this round changed only tests, one web component and one label.
Files changed: `apps/web/features/tenancy/{invitations-section,members-settings,teams-settings}.tsx`, `apps/api/tests/{teams-invitations,tenancy-permissions}.test.mjs`, this log.
Uncommitted: yes.

### 2026-12-05 · M03-C04 · APPROVED

The owner ran the checks (all passed) and approved M03-C04 (code committed as `1cd7bc6`, documentation as `cc97109`). D47 (team and invitation audit actions, the Admin-invitation resend rule, repeated-accept behaviour, flag clearing on reactivation) remains Proposed; BR-TEN-025 and WF-02 are not yet changed. Not decided: committing the `pnpm-workspace.yaml` release-age exemptions. Next: M03-C05 (staging), blocked on D08 and D23.

### 2026-12-05 · D47 · APPROVED

The owner accepted D47. Applied: Tenancy BR-TEN-014 (only the Owner role resends an Admin invitation; Owner and Admin revoke), BR-TEN-017 (flags cleared when a member is reactivated with another role), BR-TEN-025 (ten team and invitation actions with their fields, and `managerFlagsCleared` on `membership.role-changed`); WF-02's retry and concurrent-accept rows now say a repeated accept returns the invalid-link error (AC-TEN-033). No code or test change: M03-C04 already implements and tests these. Checks: `pnpm docs:check` → no problems.

### 2026-12-05 · M03-C05 · REVIEW

Summary: The staging skeleton is built and rehearsed end to end on this machine; it has not been deployed. What exists:
- Release images: `folio-server` runs the API, worker, migration job and operator command; `folio-web` is the Next.js standalone server. Multi-stage builds, pinned base digest, non-root, no package managers at runtime.
- The staging Compose stack behind Caddy, with automatic TLS for `staging-f.jocode.live`, security headers and a private network where only Caddy publishes ports.
- D23: the API believes `X-Forwarded-For` only from `TRUSTED_PROXIES` (Caddy's fixed `172.30.0.10`), and production refuses an empty list. This fixes review finding SEC-01 and Identity gap I-3.
- An operator command that creates the verified smoke-test account (D48).
- Smoke tests, Azure provisioning and deploy scripts, a runbook, and a CI job that rehearses the stack and scans the images.
Decisions: D48 records the owner's choices: Azure `Standard_B2ats_v2` in Southeast Asia, `staging-f.jocode.live`, free credits, D23 accepted, smoke sign-in through an operator command. Open items: backup storage, alert channel, budget after the credits.
Files changed:
- Created, infrastructure: `infrastructure/docker/Dockerfile`, `.dockerignore`, and in `infrastructure/staging/`: `compose.yaml`, `Caddyfile`, `staging.env.example`, `cloud-init.yaml`, `provision-azure.sh`, `deploy.sh`, `smoke.mjs`, `rehearse-local.sh`, `README.md`.
- Created, API: `apps/api/src/auth/{operator,operator-command}.ts`.
- Created, web and tests: `apps/web/next.config.ts` (standalone output only when `NEXT_OUTPUT=standalone`; removes `X-Powered-By`), `apps/api/tests/proxy-operator.test.mjs`.
- Updated, code and CI: `packages/config/src/env.ts` (`readTrustedProxies`, `readApiHost`), `apps/api/src/{app,main}.ts`, `apps/api/src/auth/http.ts` (limits key on `req.ip`), `.github/workflows/ci.yml` (new `images` job).
- Updated, tests: `packages/database/tests/foundation.test.mjs` (config unit test), `tests/workspace.test.mjs` (production start-up fixture gains `TRUSTED_PROXIES`, which D23 requires; the refusal is unit-tested).
- Updated, docs: `docs/{decisions,progress,README}.md`, `docs/governance/readiness-checklist.md`, `docs/architecture/deployment.md` (D48 values, new settings, blocked items), `docs/modules/identity/specification.md` (I-3 fixed, in review), this log.
Migrations: none.
Checks (2026-12-05):
- `pnpm lint` → exit 0 (249 files); `pnpm typecheck` → exit 0; `pnpm build` → exit 0.
- `pnpm architecture:check` → 2 of 2. It first flagged the operator entry at the API root and `node:path` in `next.config.ts`; both were fixed in code, not in the gate.
- `pnpm api:check` → contract unchanged; `pnpm docs:check` → no problems.
- `pnpm test` → 56 of 57 on the full run. Database 4 of 4 (new trusted-proxy and API-host unit test). API, web and workspace 52 of 53: the one failure was the production start-up fixture without `TRUSTED_PROXIES`, i.e. the new D23 rule working. After updating that fixture, `node --test tests/workspace.test.mjs` → 4 of 4. The full suite was not rerun after that change.
- New `proxy-operator.test.mjs` → 4 of 4:
  - The operator command creates a verified Argon2id account from a mixed-case, padded email; a second run changes nothing; invalid input exits 1 naming fields, never values; an unknown command exits 2; the password never appears in output.
  - That account signs in through the API.
  - Behind a trusted proxy, limits key on the forwarded client, and a forged leading hop is ignored.
  - Without trusted proxies, forwarding headers are ignored.
  - Mutation check: with `trust proxy` forced off, the D23 subtest fails; restored → 4 of 4.
- `bash infrastructure/staging/rehearse-local.sh` → `REHEARSAL PASSED`, three times (the last on the final images):
  - The same Compose file and Caddyfile at `https://localhost:8443` with Caddy's internal CA.
  - Migrations run twice (idempotent); the worker start-up check passes; the operator command runs twice (create, then "nothing was changed").
  - Only Caddy publishes ports.
  - Smoke 22 of 22: health live and ready; sign-in page; `nosniff`; `frame-ancestors 'none'`; no `X-Powered-By` or `Server`; Swagger 404; signed-out 401 with request ID; `__Host-` CSRF cookie; wrong CSRF 403; sign-in; workspace list; smoke workspace created idempotently; settings; Owner membership; members; teams; unknown workspace 404; sign-out; session ended.
  - D23 through Caddy: a forged `X-Forwarded-For` got 401 rather than 429; the rate-limit key was the real peer (`172.30.0.1`), not Caddy's own address.
  - Idle memory about 145 MiB in total (Caddy 14, API 58, web 33, PostgreSQL 31, Redis 8).
- Image scan, Trivy pinned by digest, HIGH and CRITICAL with fixes available → 0 for both images. The first scan found 27 OS findings from the old Alpine packages in the pinned Node base, plus 74 from npm's bundled CLI. Fixed with `apk upgrade` and by removing npm, npx, Corepack and Yarn from the runtime images.
- `caddy validate` → valid for both `localhost` with internal TLS and `staging-f.jocode.live`. `docker compose config` on the example environment → valid. `bash -n` on all scripts → valid.
Not run:
- The staging deploy itself and smoke tests on staging, so the chore's criterion "Smoke tests pass on staging" is not met yet. It needs the owner to run `provision-azure.sh`, create the DNS record, write `/etc/folio/staging.env`, run `deploy.sh`, create the smoke account and run `smoke.mjs` against `https://staging-f.jocode.live` (runbook steps 2–7).
- The hosted CI `images` job (only runs on push).
- `pnpm audit` (no dependency change).
Manual test steps: follow `infrastructure/staging/README.md`. Expected results: `REHEARSAL PASSED` locally. On staging, `all smoke checks passed`; `curl -sI https://staging-f.jocode.live/login` shows `x-content-type-options: nosniff` and the CSP; `ssh` works from the address in `ADMIN_CIDR` only.
Security and performance notes:
- Runtime containers run as non-root, read-only, with all capabilities dropped and `no-new-privileges`. Secrets live only in `/etc/folio/staging.env` (root, 600) and reach each service through Compose interpolation; each service gets only the variables it needs.
- PostgreSQL and Redis publish no ports. SSH is key-only and allowed from the owner's address; only 80 and 443 are open.
- The operator command is reachable only through SSH, reads its secrets from the environment, and never modifies an existing account.
- PostgreSQL is sized for 1 GiB (`shared_buffers` 64 MB, `max_connections` 30); Node heaps are capped at 160 MB; a 2 GiB swap file is added.
Open items and deviations:
- The script CSP with nonces is open for M09; HSTS is added for production.
- Nightly off-site encrypted backups and the restore drill come in M10, after the backup storage is chosen; for now there is only the pre-release dump on the server.
- The worker is a one-off start-up check until M07.
- Image builds use the working tree, including the uncommitted `pnpm-workspace.yaml`; `deploy.sh` refuses any other uncommitted change. Whether the committed `pnpm-workspace.yaml` alone installs inside the image is unverified, and CI's `images` job will show it.
- One `folio-server` image serves the API, worker, migration and operator roles, to keep a single copy of dependencies on the small VM; deployment §2 described images per application.
- Release images are built on the owner's machine and copied over SSH; there is no registry.
Uncommitted: yes, every file above, plus `pnpm-workspace.yaml` (not part of this chore).
Next proposed step: the owner provisions the VM and runs the first staging deploy (runbook steps 2–7); then approval of M03-C05, which completes M03. M04-C01 needs D03.

### 2026-12-05 · M03-C05 · APPROVED

The owner chose not to deploy to a server and approved M03-C05 on the local rehearsal (D49). M03 is complete. Final local checks (2026-12-05):
- `pnpm build` → exit 0.
- `pnpm test` → exit 0, 57 of 57 (database 4; API, web and workspace 53), including the updated production start-up test.
- `bash infrastructure/staging/rehearse-local.sh` → `REHEARSAL PASSED`: smoke checks all pass; D23 through Caddy (a forged `X-Forwarded-For` got 401, not 429).
Deferred to the first Azure deploy, at the latest before M10:
- the public certificate, network rules and memory on the real VM;
- `provision-azure.sh` and `deploy.sh`, so far only syntax-checked;
- the hosted CI `images` job (runs on the next push).
Uncommitted: the M03-C05 files listed in the REVIEW entry above, these documentation updates, and `pnpm-workspace.yaml` (not part of this chore). Next: M04-C01, which needs D03.

### 2026-12-05 · Change proposals D50 and D51 · REVIEW

Raised during the M04 wireframe session, after the owner checked the pipeline rules and asked about configurable lead statuses. Proposals only (change management §3 step 4). No approved specification, criterion, roadmap or matrix was edited.

**Checked against the approved design.** Every deal rule the owner stated is already specified:
- Fixed Open, Won and Lost categories (BR-SAL-010).
- Renaming stages (REQ-SAL-002).
- Pipeline and stage integrity (BR-SAL-002).
- Amount 0 or more (BR-SAL-015).
- Open deals moving both ways (domain model deal lifecycle).
- Loss reason required (BR-SAL-004, BR-SAL-016).
- Every stage change recorded (BR-SAL-006; reorders excluded by BR-SAL-018).
- Explicit reopen (BR-SAL-005).
- At least one stage per category (BR-SAL-001).
- No archiving a stage that holds deals (BR-SAL-007, AC-SAL-006).
- Stages archived, never deleted.

Differences from the owner's example:
- Only Owner and Admin manage pipelines, not Managers (AC-SAL-005).
- The action is Archive, not Delete.
- There is no bulk move in the MVP.

Lead statuses are fixed (BR-LEA-013), not configurable.

**D50 (behaviour change, blocks M05-C01).** AC-SAL-006 counts closed deals as "holding deals". Closed deals cannot move without being reopened, so a used Won or Lost stage could never be archived without reopening or archiving its deals. Proposed: only open, non-archived deals block archiving; closed deals keep their stage; reports count by category.
- Impact: domain model BR-SAL-007, Sales §E, §G and §J, AC-SAL-006 plus one new criterion, M05-C01 and C04, TC-SAL-001 and 003, Analytics per-stage display.
- Open: per-stage report treatment of archived stages; whether `STAGE_HAS_DEALS` carries a count.

**D51 (scope change, Post-MVP).** Workspace-defined lead statuses inside the fixed categories `OPEN`, `QUALIFIED`, `CONVERTED` and `DISQUALIFIED`; rules and reports use the category; the MVP is unchanged.
- Impact if accepted: scope, glossary, domain model, Leads §E, §F, §G and §J, AC-LEA-008 and 010, Analytics lead filter and conversion cohort.
- Open: transition model, limits, wave, capability ID.
- MVP-safe UI note for M04-C03: build the status filter from the generated status list.

**Changed files.**
- `docs/decisions.md`: register rows D50 and D51, two records (Proposed), status line.
- `docs/governance/readiness-checklist.md` §4: rows 6a (D50) and 12 (D51).
- `docs/review-log.md`: this entry.

**Checks.** See the command results reported with this change.

**Next.** The owner accepts, changes or rejects D50 before M05-C01, and D51 at Post-MVP planning. On acceptance, apply in dependency order (domain model → specification → criteria → prompt.md → matrix) and re-run `pnpm docs:check`.

### 2026-12-05 · D50 accepted and applied · REVIEW

The owner accepted D50 (a stage blocks archiving only while it holds open deals). It was applied in dependency order (change management §3 step 6):
- `docs/requirements.md`: R07 now says "holds open deals" and that closed deals keep their archived stage.
- `docs/architecture/domain-model.md`: BR-SAL-007 reworded; status line notes the amendment.
- `docs/modules/sales/specification.md`:
  - status line;
  - §D range now AC-SAL-001 to 044 (it was already stale at 041 since D42 added 042);
  - new BR-SAL-023;
  - `archiveStage` description (errors unchanged);
  - §J archive wording, no bulk move, the "Archived" marker, and two `[OPEN]` items.
- `docs/modules/sales/acceptance-criteria.md`:
  - AC-SAL-006 amended to "open, non-archived deal";
  - new AC-SAL-043: archiving a used Won stage succeeds, and its deals, history and won list are unchanged (REQ-SAL-002, TC-SAL-001, M05-C01);
  - new AC-SAL-044: an archived Open stage is never a create, move or reopen target, refused with 400 (REQ-SAL-004, 006, 007, TC-SAL-003, M05-C04).
- `docs/prompt.md`: M05-C01 gains AC-SAL-043; M05-C04 gains AC-SAL-044.
- `docs/planning/traceability-matrix.md`:
  - REQ-SAL-002 gains AC-SAL-043;
  - REQ-SAL-004, 006 and 007 gain AC-SAL-044;
  - REQ-SAL-004 also gains chore C04 and TC-SAL-003.
- `docs/modules/analytics/specification.md`: `[OPEN]` note on per-stage results for archived stages; status line.
- `docs/decisions.md`: D50 register row and record set to Accepted; status line.
- `docs/governance/readiness-checklist.md`: row 6a marked accepted, with the remaining open items.

**Still open (owner).**
- Whether `STAGE_HAS_DEALS` carries the open-deal count, and closed columns for archived stages (before M05-C01).
- Per-stage report treatment (before M08-C04).
- The error code for AC-SAL-044, settled in the Sales YAML during M05.

No code, migration or OpenAPI file exists for Sales yet, so nothing else changes.

### 2026-12-05 · D03 accepted (D52)

The owner accepted D03 (unique active contact email; one currency per workspace) as written. Recorded as D52, following the D44 pattern.

No requirement, rule, contract, schema, criterion, chore or test changed; the specifications were already written to D03.

Updated:
- `docs/decisions.md`: D03 row and record set to Accepted (D52); D52 row and record; status line.
- Customers and Leads specifications: D03 readiness box checked; Customers' M03 box checked (D49); both now **Ready**.
- Sales specification: the readiness item notes D03 done and D05 still open.
- `docs/governance/readiness-checklist.md`: module rows, the M04 milestone row and §4 item 5.
- `docs/modules/README.md`: module status rows.
- `docs/progress.md` and `docs/README.md`: "next" and "waiting on you".

M04 is unblocked. M04-C01 starts once the owner approves the M04 wireframes.

### 2026-12-05 · M04 wireframes approved (D53)

The owner approved the M04 wireframes (https://claude.ai/artifact/1WW4Z7T9cDEKhhNDs951fg) and the defaults they drew. Recorded as D53 and applied to the owning documents:
- `docs/modules/customers/specification.md`:
  - BR-CUS-021: archived records stay editable.
  - §J: wrap, never truncate; stacked rows on phones; form dialog; searchable company picker; no owner field in the edit form; hint links in a new tab; quiet hint failure; wireframe link.
  - §M: `PhoneInput` moves to C01, and the library is pinned in C01.
- `docs/modules/leads/specification.md`: BR-LEA-020 display-name order; §J data-driven status chips, allowed steps only, Convert only with M05-C03, wireframe link.
- `docs/prompt.md`: M04-C01 gains the phone input; C02 reuses it. Acceptance criteria are unchanged.
- `apps/web/DESIGN.md`: form dialogs at 40rem; stacked list rows below 768 px; a hand-built record combobox with no new dependency.
- `docs/decisions.md`, `docs/progress.md`, `docs/README.md`: D53 recorded; status updated.

Still open: the company name match rule for hints (M04-C04); filter parameter names stay as specified.

Next: M04-C01, starting with `docs/openapi/modules/` Customers YAML.

### 2026-12-05 · M04-C01 Companies · REVIEW

**Scope.** REQ-CUS-001, 004, 005, 007, 008. Criteria AC-CUS-001, 002, 006, 007, 015, 017, 028, 029, and the company operations of AC-CUS-031. Built to the approved wireframes (D53) and D03 (D52). Baseline revision `35aff47`.

**What was built.**
- **Contract:** `docs/openapi/modules/customers/{paths,schemas}.yaml` with `listCompanies`, `createCompany`, `getCompany`, `updateCompany`, `archiveCompany` and `restoreCompany`, plus the shared `CompanyId` parameter. Bundle and client types regenerated by command.
- **Database:**
  - `companies` table, with checks for name, domain, website, industry, E.164 phone and address.
  - Composite owner foreign key to memberships; indexes `companies_owner` and `companies_domain`.
  - Migrations `0008_companies.sql` and `0009_companies_rls.sql`: row-level security fails closed; DELETE and TRUNCATE are revoked from the app role.
- **Validation:** `packages/contracts/src/customers.ts` holds the Zod rules and the phone normalizer. The phone normalizer uses `libphonenumber-js` 1.13.17 (approved D33, pinned, published 2026-11-19).
- **API:** new context `apps/api/src/customers/` (module, controller, service, cursor, Swagger mirrors).
  - Visibility follows the scope; hidden or foreign companies return 404.
  - Owner rules follow BR-CUS-015. Reassignment follows REQ-CUS-004, including AC-CUS-017.
  - Optimistic versions. Archive and restore return `ALREADY_ARCHIVED` or `NOT_ARCHIVED` where those apply.
  - Audit entries: `company.created`, `company.updated`, `company.reassigned`, `company.archived`, `company.restored`. The address is recorded as `{changed: true}`.
  - Archived companies stay editable (BR-CUS-021).
- **Shared code:**
  - The controller helpers moved from `tenancy/http.ts` to `platform/http.ts`, exported through `platform/public.ts`.
  - Tenancy's public interface gains `assertActiveMember`, `workspaceSettings` and the `MemberDirectory.describeMembers` service, as Tenancy §H lists.
  - D54 adds `@AcceptsCommandQuery`, so archive can take `expectedVersion` as a query parameter. The Origin and CSRF checks are unchanged.
- **Web:** `apps/web/features/customers/` and routes `/w/{id}/companies` and `/w/{id}/companies/{companyId}`.
  - List: search, owner and status filters in the URL; sortable Name and Updated columns; Previous and Next pages; stacked rows below 768 px; every state (loading skeleton, empty, no archived companies, no results, error with reference).
  - Detail: archived banner with Restore; owner badge; website link with `rel="noopener noreferrer"`; phone shown in international format; address keeps its line breaks.
  - Dialogs: a 40rem create and edit form, full page on phones; reassign; archive confirmation and restore.
  - The sidebar shows Companies for `companies.read`. A Tenancy web `public.ts` is added for feature-to-feature imports.

**Commands and results (2026-12-05).**
- `pnpm install`: lockfile passes the supply-chain policy (618 entries); +1 package.
- `pnpm build`: 6 of 6 tasks. `pnpm typecheck`: 9 of 9. `pnpm lint`: 275 files, no findings. `pnpm architecture:check`: 2 of 2.
- `pnpm openapi`, `pnpm api:bundle` and `pnpm api:generate` regenerated the outputs. `pnpm api:check`: bundle reproduced; operations, schemas and security match the Nest document.
- `pnpm api:diff 35aff47`: no breaking changes, additions only.
- `pnpm test`: exit 0. Database 4 of 4; API, web and workspace 69 of 69, including:
  - `companies.test.mjs`: 13 subtests, covering AC-CUS-001, 002, 006, 007, 015, 017, 029, 031, BR-CUS-015, visibility and cross-tenant 404s, archive and restore, paging with ties and literal `q`, row-level security with the app role, and the D54 narrowness checks.
  - `companies-browser.test.mjs`: AC-CUS-006, AC-CUS-028, empty states, filters in the URL, create, archive and restore, markup shown as text, and a hidden company showing "Company not found".
  - `TC-CUS-006` route permissions.
- `pnpm audit --audit-level high`: passes (6 moderate, none high or critical).
- `pnpm docs:check`: no problems.

**Changes to existing tests (strictness unchanged).**
- `packages/database/tests/foundation.test.mjs`: the exact schema inventory is now 10 migrations and gains the `companies` table.
- `tenancy-permissions.test.mjs`: also asserts that no Tenancy command opts in to query parameters.

**Visual check.** Chromium screenshots at 320 and 1440 px of the list and the detail, reviewed: no horizontal page scroll at 320, 375, 768, 1024 or 1440 px (asserted), long names wrap, markup shows as text, the toast appears after the server confirms. One defect was found and fixed: the Details grid used the `sm:` breakpoint, which the design system doesn't define, so it showed one column on desktop; it now uses `md:`. Re-tested afterwards with automated tests only; not re-screenshotted.

**Manual test steps.**
1. Run `pnpm build`, start the API and the web app, and sign in as an Owner.
2. Open Companies and expect the empty state with "New company".
3. Create "Northwind" with website `https://example.test`, phone `020 7946 0018`, country United Kingdom. Expect the detail page, the "Company created." toast and the phone shown as `+44 20 7946 0018`.
4. Archive it from the ⋯ menu. Expect it gone from Active and listed under Archived.
5. Open it and choose Restore. Expect the archived banner to disappear.
6. Sign in as a Rep in another session. Expect no Owner filter, and Archive missing from menus.

**Not verified.**
- Swagger was not opened by hand; the automated "development Swagger serves the generated contract" test passed.
- Lighthouse and heap profiling were not run.
- Screenshots exist for 320 and 1440 px only; the other widths are covered by the overflow assertion.

**Security and performance.** Visibility runs inside the tenant unit of work. Row-level security fails closed, and the app role cannot delete. All SQL is parameterized; `q` is escaped. No totals are returned. Owner choices are re-checked under the transaction. The list uses keyset paging on (sort value, id); the name sort has no index yet, so measure in M09 (spec §K).

**Open items.**
- The temporary `minimumReleaseAgeExclude` for `radix-ui` and `@radix-ui/*` in `pnpm-workspace.yaml` (owner-approved 2026-12-05) must be removed after 21:46 UTC today.
- Contract choices for owner review: default sort is name ascending; error codes `ALREADY_ARCHIVED` and `NOT_ARCHIVED`; owner returned as `ownerMembershipId` plus `ownerName`; phone input as `phone` plus `phoneRegion`.
- The company name match rule for duplicate hints is still open (M04-C04).

**Uncommitted:** every file above. **Next:** owner approval of M04-C01, then M04-C02 (contacts).

#### Addendum 2026-12-05 · owner review feedback on the company form (D55)

The owner reported four problems in the form: (1) Name was not visibly required and errors appeared only after Save; (2) native dropdowns were unusable for long lists, especially on phones; (3) an error under one field pushed the field beside it out of line; (4) found while fixing these: hint and error repeated the same advice. Fixed, and recorded as D55 (Proposed; approved with this chore):
- `FormField` gains an opt-in `markRequired` (red `*`). The company form says "Fields marked * are required." Auth forms are unchanged; my first version keyed the marker on `required`, which changed the sign-up form's labels and failed `registration.test.mjs`, so it became opt-in.
- The company form checks each field with the shared contract rules when the user leaves it (`mode: "onTouched"`, `companyFieldRules`), and again on submit.
- In `FormField`, `SelectField` and the new `ComboboxField`, an error replaces the hint while it shows.
- `.field`, `SelectField` and `ComboboxField` are top-aligned (`align-content: start`).
- The new shared `components/shared/combobox-field.tsx` is a hand-built ARIA combobox on a Radix Popover (no new dependency). It is used for phone country (with calling codes from `callingCode`), owner, reassign and the list's owner filter.
- `apps/web/DESIGN.md` Forms rule updated. Settings currency and time zone keep native selects until that screen is next touched.

Tests and checks after the change:
- `companies-browser.test.mjs` gains steps for the required marker, errors when a field is left, top alignment of two inputs in one row with errors, and searching, choosing and fitting the country picker at 320 px.
- `pnpm test`: exit 0, database 4 of 4, API, web and workspace 69 of 69. `pnpm build`: 6 of 6. `pnpm typecheck`: 9 of 9. `pnpm lint`: 276 files, clean. `pnpm architecture:check`: 2 of 2. `pnpm api:check`: pass.
- Screenshots reviewed: the form with errors at 1440 px (rows aligned) and the open country picker at 320 px (fits, filtered).

### 2026-12-05 · M04-C01 · APPROVED

The owner approved M04-C01 (companies), with D54 (archive's command-query opt-in) and D55 (form-field rules, accepted with this approval). Evidence is in the REVIEW entry and its addendum above. The final run on 2026-12-05: `pnpm test` exit 0 (database 4 of 4; API, web and workspace 69 of 69); build 6 of 6; typecheck 9 of 9; lint clean; `architecture:check` 2 of 2; `api:check` pass; `api:diff 35aff47` no breaking changes; `docs:check` no problems.

Still open after approval:
- The temporary release-age exemption for `radix-ui` and `@radix-ui/*` in `pnpm-workspace.yaml` stays until after 2026-12-05 21:46 UTC (it was 14:41 UTC at approval). Then remove it and confirm `pnpm install --frozen-lockfile` passes without it.
- The company name match rule for duplicate hints (M04-C04).
- Not committed: the M04-C01 files, D54 and D55, and these status updates.

Next: M04-C02 (contacts).

#### Addendum 2026-12-05 · post-approval code review fixes (M04-C01)

The owner asked for review findings #1, #4 and #5, a touch check (#3), and the searchable picker everywhere a long list is used.
- **#1:** `assertActiveMember` takes a share lock on the membership, so an assignment and a concurrent deactivation serialize.
- **#4:** the company form builds typed `CreateCompanyBody` and `UpdateCompanyBody` commands; the `as never` casts are gone.
- **#5:** search uses `router.replace`, so it adds no history entry per search term; owner, status and sort still push. The debounce effect has explicit dependencies.
- **#3:** the touch check found a real bug. With the cursor in an empty Name field, tapping Phone country showed "Enter a company name." on blur. That pushed the form down before the click, so the tap landed on empty space (event log: `click:DIV`). The same risk exists with a mouse. Fix: the new `apps/web/lib/after-gesture.ts` runs leave-field validation after the gesture's click. The company form validates on blur through it (react-hook-form validates on submit; fields revalidate while an error shows). New assertions: one tap opens the picker on a 375 px touch device (`hasTouch`, `isMobile`, `tap()`) and creates a company with a Bangladesh number (stored `+8801712345678`); the same holds for a mouse click on desktop.
- **Picker everywhere:** onboarding (currency, time zone, phone country), Settings → General (same three) and a team's "Add a member" now use `ComboboxField`. Role selects stay native (4 options). `tenancy-browser.test.mjs` and `tenancy-members-browser.test.mjs` use a shared `tests/combobox.mjs` helper. The "Add" button selector is now exact, because "Add a member" also matched. `apps/web/DESIGN.md` Forms updated to match.
- Results are in the next line.
- **Results of the fixes above:** `pnpm test` exit 0 (database 4 of 4; API, web and workspace 69 of 69); build 6 of 6; lint 278 files clean. Typecheck, architecture and api:check passed in the final run below.

#### Addendum 2026-12-05 · required marker everywhere (D56) and two flaky-looking failures

- **D56 (owner instruction):** every required field in every form shows a red `*`.
  - It is CSS-generated (`.label-required::after { content: "*" / "" }` in `--danger`), so accessible names stay "Email". Pickers announce a visually hidden "Required.".
  - Fields newly marked required: Settings → General name, currency and time zone; onboarding currency and time zone; invitation email and role; change-role role; team name; "Add a member". Their forms use `noValidate`.
  - Forms with optional fields say "Fields marked * are required.": company form, onboarding, Settings → General.
  - `markRequired` is removed. Rules recorded in `docs/ui-ux.md` §9 and `apps/web/DESIGN.md`.
  - The browser test now asserts that the marker is present, uses the danger colour, does not appear on optional fields, and leaves the accessible name unchanged.
- **Two full-suite runs failed different Tenancy browser steps**, each passing alone: `ERR_CONNECTION_REFUSED` from the test web server, then "home overflows by 16px at 320px". The second was real and pre-existing from M03-C01. The home page's loading placeholders (`w-80`) sat in a grid without a column limit, so if the page was still loading during the 320 px check, the page scrolled sideways. Fixed with `grid-cols-1` there and in the company detail's loading state. The rule is added to DESIGN.md (Grids). The connection refusal was not reproduced in later runs; it is recorded as an open flakiness risk of running several web servers at once.
- **Final run:** `pnpm test` exit 0 (database 4 of 4; API, web and workspace 69 of 69), build 6 of 6, lint clean, typecheck 9 of 9, `architecture:check` 2 of 2, `api:check` pass, `docs:check` no problems.

#### Addendum 2026-12-05 · Companies list scrolling, range and page size (owner bug report)

- **Bug:** column headers scrolled away, and rows looked as if they ran into the heading on long lists.
  - Cause: the table sat in a sideways-scroll box, so its headers could not pin to the page.
  - Fix: from 768 px the list page fills the viewport below the app header. The heading, toolbar and paging bar stay in place, only the table body scrolls, and the column headers are pinned (`position: sticky`, solid `--surface-subtle`, bottom rule).
  - Phones keep normal page scrolling with stacked rows.
- **Range:** the paging bar shows "Showing 1–20", then "Showing 21–40" and so on. No total is shown, because Customers §G returns no totals; a total needs a spec change and an owner decision.
- **Page size:** "Rows per page" is a native select limited to 20, 30 and 50. Its value is kept in the URL (`limit`); any other value falls back to 20; the default is 20. The API still accepts 1–100, so there is no contract change. Clearing filters keeps the chosen page size.
- **Tests:** `companies-browser.test.mjs` asserts at 1440 px that the page does not scroll, column headers stay pinned after the table is scrolled to the bottom, the app header stays visible, the options are exactly 20/30/50, range text appears for page 1 and page 2 at 30 rows, and `limit=25` falls back to 20. A screenshot of the scrolled state was reviewed.
- **Results:** `pnpm test` exit 0 (database 4 of 4; API, web and workspace 69 of 69), typecheck 9 of 9, lint clean.

### 2026-12-06 · Change proposal D58 · REVIEW

Raised while the owner tested invitations locally. An invitee without an account registered from the invitation page, lost the invitation on the way, and landed on onboarding ("Create your workspace"). The owner asked how production CRMs handle invitations and chose sign-up inside the invitation (option B). This is a proposal only (change management §3 step 4). No approved specification, criterion, roadmap, matrix or code was edited.

**Found deviation.** The approved WF-02 edge row "Invitee's account does not exist yet: sign-up page with the email pre-filled" is not built: "Create an account" opens a blank `/register` (`invitation-accept.tsx`), and the register page reads no invitation. D58 replaces this row if accepted; if it is rejected, alternative A fixes the build to match WF-02.

**D58 (behaviour change).**
- `previewInvitation` answers callers who are not signed in, with what the invitation email already shows plus the invited address.
- New Tenancy operation `registerAndAcceptInvitation`: in one transaction it creates a user verified by the invitation secret (through a new Identity public `createVerifiedUser`), accepts the invitation and starts a session.
- BR-TEN-016 reworded, TM-07 control changed, and the invitation email text updated.
- Accepted-risk item: a forwarded or leaked unused link alone can now create the account and join.
- Impact: WF-02, threat model TM-07, Identity §E and §H, Tenancy BR-TEN-016, §G and §J, AC-TEN-031 and 033 plus new criteria, OpenAPI Tenancy YAML, TC-TEN-006 and 009, prompt.md, the matrix and the readiness checklist.
- Open: the risk acceptance, the chore's placement, and unverified registrations for the same address.

**Changed files.**
- `docs/decisions.md`: register row D58, record (Proposed), status line.
- `docs/governance/readiness-checklist.md` §4: row 13.
- `docs/review-log.md`: this entry.

**Next.** The owner accepts, changes or rejects D58. On acceptance, apply in dependency order (workflow → threat model → Identity and Tenancy specifications → criteria → prompt.md → matrix), re-run the documentation checks, then build it as its own chore.

### 2026-12-06 · M04-C02 Contacts · REVIEW

**Scope.** REQ-CUS-002, 003, and the contact parts of 004, 005, 007 and 008. Criteria AC-CUS-003–005, 008–014, 016, 018, 020, 021, 024, 025, 027, 030, and the contact operations of AC-CUS-031. Built to the approved wireframes (D53, page C02) and D03 (D52). Baseline revision `124f1b3`. Duplicate hints (REQ-CUS-006) are M04-C04 and not built.

**What was built.**
- **Contract:** `listContacts`, `createContact`, `getContact`, `updateContact`, `archiveContact`, `restoreContact` in `docs/openapi/modules/customers/{paths,schemas}.yaml`, the shared `ContactId` parameter, and the new 409 codes (`EMAIL_IN_USE`, `COMPANY_ARCHIVED`, plus the existing `ALREADY_ARCHIVED` and `NOT_ARCHIVED`) in the `ApiConflict` description. The contact's company link is four flat fields: `companyId`, `companyName`, `companyArchived` and `companyRestricted`. When the viewer can't see the company, `companyRestricted` is true and the ID and name are null (BR-CUS-020). Bundle, client types and the legacy Nest document were regenerated by command.
- **Database:** migrations `0010_contacts.sql` (generated) and `0011_contacts_rls.sql` (hand-written, as 0009).
  - `normalized_email` is a **generated column** `lower(email)`, so it is set exactly when `email` is (§F).
  - Partial unique index `contacts_email_active` on `(workspace_id, normalized_email)` for active rows (BR-CUS-001).
  - Composite foreign keys to memberships (owner) and to companies (`contacts_company_fk`, restrict; AC-CUS-011 even without the API).
  - Indexes `contacts_owner`, `contacts_company` and `contacts_phone`.
  - Checks: each name 1–200 code points, at least one name, email form and 254 bytes, E.164 phone, job title.
  - RLS fails closed; DELETE and TRUNCATE are revoked from the app role.
- **Validation:** `packages/contracts/src/customers.ts` adds the contact schemas, `contactName`, and `listContactsQuery`. The list query shape is now shared with `listCompaniesQuery` (same rules).
- **API:** `apps/api/src/customers/contacts.ts` (service) and `ContactsController`.
  - Visibility follows the scope; hidden or foreign contacts return 404.
  - A new company link must be visible (404 with `details.companyId`) and active (409 `COMPANY_ARCHIVED`). The company row is share-locked, so a concurrent archive waits.
  - An email used by any active contact returns 409 `EMAIL_IN_USE` from the unique index, races included. The body is only a message and `details.email`, with no name, owner, ID or link (AC-CUS-008).
  - Restore uses the same index (AC-CUS-021). Editing keeps at least one name (BR-CUS-011).
  - Filtering by a company the viewer cannot see returns no rows, so the filter never confirms a hidden company.
  - Audit entries: `contact.created`, `contact.updated` (old and new values for every field, as §E allows), `contact.reassigned`, `contact.archived`, `contact.restored`.
- **Shared code (Customers only):** `apps/api/src/customers/records.ts` holds what companies and contacts share: re-reading the caller, owner choice (BR-CUS-015), phone storage (BR-CUS-013), LIKE escaping, the audit actor, and database error codes. `companies.ts` now uses these helpers; its behaviour and messages are unchanged, and `companies.test.mjs` passes as before.
- **Web:** routes `/w/{id}/contacts` and `/w/{id}/contacts/{contactId}`, and Contacts in the sidebar (`contacts.read`).
  - **List:** search (name or email), owner, company and status filters in the URL; sortable Name; Email from 1024 px, Phone from 1280 px; stacked rows below 768 px; numbered pages with the visible total (D59, proposed); every state, including "No contacts yet" and "No archived contacts".
  - **Detail:** job title, company link (archived badge, or "Restricted company" with no link), `mailto:` and `tel:` links, archived banner with Restore.
  - **Form:** first and last name, email, phone (shared `PhoneFields`, now also used by the company form), job title, company picker, owner (create only). Server field errors land on their fields.
  - **Company detail:** a Contacts section lists the visible active contacts 20 at a time with "Show more" and no count (AC-CUS-014). Its "New contact" pre-selects the company and is hidden while the company is archived.
  - **Shared components:** `ComboboxField` gains optional server search (`onQueryChange`, `loading`, `selectedLabel`); without them it behaves as before. `CompanyPicker` is a debounced (300 ms) search of active, visible companies (`listCompanies?q=`). `ReassignDialog` is now shared by companies and contacts.

**Commands and results (2026-12-06).**
- `pnpm api:lint`: valid. `pnpm api:bundle`, `pnpm api:generate`, `pnpm openapi`: regenerated. `pnpm api:check`: bundle reproduced; operations, schemas and security match the Nest document.
- `pnpm api:diff HEAD` (`124f1b3`): no breaking changes.
- `pnpm build`: 6 of 6. `pnpm typecheck`: 9 of 9. `pnpm lint`: 295 files, no findings. `pnpm architecture:check`: 2 of 2.
- `pnpm test`: exit 0. Database 4 of 4; API, web and workspace 87 of 87, including:
  - `contacts.test.mjs`: 15 subtests, covering AC-CUS-003, 004, 005, 007, 008, 009, 010, 011, 012, 013, 014, 016, 018, 020, 021, 024, 025 (260 contacts, 40 tied names, three pages of 100), 030 (a trigger fails the audit insert: no contact, no audit entry, and the email stays free), 031, unassigned visibility, archive and restore, cross-tenant IDs, the composite company key and RLS with the app role.
  - `contacts-browser.test.mjs` (TC-CUS-007): AC-CUS-027, the name, email and company rules in the form, `EMAIL_IN_USE` on the email field naming nobody, the company picker (archived companies never offered), "Restricted company" without a link or ID in the page (AC-CUS-013), the company filter in a pasted URL, the company's Contacts section without a count and its pre-selected "New contact", archive, the restore conflict in place, markup shown as text, and no horizontal page scroll at 320, 375, 768, 1024 and 1440 px.
  - `TC-CUS-006` route permissions now list the six contact routes.
- `pnpm audit --audit-level high`: passes (6 moderate, unchanged; no new dependency).
- `pnpm db:migrate` on the local development database: current.
- Swagger: the local development API serves `/api/docs` (200), and `/api/docs-json` lists all six contact operations. An unauthenticated `listContacts` returns 401 in the standard envelope.

**Changes to existing tests (strictness unchanged).**
- `packages/database/tests/foundation.test.mjs`: 12 migrations, and the `contacts` table in the exact inventory.
- `tenancy-permissions.test.mjs`: the exact Customers route list gains the six contact routes.

**Visual check.** Chromium screenshots of the list (320 and 1440 px), the form (1440), the detail (320 and 1440) and the restore conflict (1440) were reviewed. They match the company screens' layout, spacing and states. Long emails wrap, markup shows as text, the archived-company badge and "Restricted company" render as in the wireframe, and the toast appears after the server confirms. Not screenshotted: the company's Contacts section (covered by the browser test), and widths other than 320 and 1440 (covered by the overflow assertion).

**Manual test steps.**
1. Run `pnpm db:migrate` and `pnpm build`, start the API (`NODE_ENV=development`) and the web app, and sign in as an Owner whose workspace has a default phone country.
2. Open Contacts and expect "No contacts yet" with "New contact".
3. Choose New contact and submit it empty: expect "Enter a first or last name." Enter last name "Okafor", email `Sam@Example.TEST`, phone `020 7946 0018`, and an active company from the picker. Create, and expect the detail page with the phone shown as `+44 20 7946 0018` and the company as a link.
4. Create another contact with email `sam@example.test`. Expect "Another active contact already uses this email address." on the email field.
5. Open the company: its Contacts section lists the contact. "New contact" there pre-selects the company.
6. Archive the contact from the list's ⋯ menu. Create another contact with the same email: this now succeeds. Open the archived one and choose Restore: expect the conflict message, and the contact stays archived.
7. As a Rep, open a contact of yours linked to a company you don't own: expect "Restricted company" with no link, no ⋯ menu, and no owner filter on the list.

**Security and performance.**
- Every query runs inside the tenant unit of work with RLS, and visibility is re-checked under the transaction.
- The uniqueness conflict carries no details about the other contact. Company names are joined only for companies in the viewer's scope.
- `q` is escaped and bounded; all SQL is parameterized.
- Name sort and search use `lower(concat_ws(...))` and ILIKE with no index yet, as §F allows until M08. Measure in M09 (§K).
- One count query per list page (D59).

**Deviations and decisions.**
- **D59 (proposed):** contact lists take numbered pages and return a visible total, as D57 does for companies. Reversible: the contract only adds fields.
- **List search** matches name and email. The wireframe placeholder said "name, email or phone"; phone search needs normalizing the typed number and is left for M04-C04's basic filters. **[OPEN]** Should search also match phone?
- **Company detail** shows Contacts as a section, not a tab: it is the only tab until Deals (M05) and the timeline (M06) arrive.

**Open items.** D59 needs the owner's decision. D58 (sign-up inside the invitation, proposed 2026-12-06) is untouched by this chore and still open, including where its chore goes in the roadmap.

**Uncommitted.** Yes: all of the above (including row 14 in the readiness checklist §4), plus the earlier uncommitted D58 proposal (`docs/decisions.md`, `docs/governance/readiness-checklist.md`, `docs/review-log.md`), the two browser-test wait fixes in `companies-browser.test.mjs` and `tenancy-members-browser.test.mjs`, and the temporary `pnpm-workspace.yaml` release-age exemption. None were changed by this chore except by appending to the shared documents.

**Follow-up (owner request, 2026-12-06).** The contact form marks the name pair as one required group: a "Name" legend with the red `*` (D56) and the hint "A first name, a last name or both." The dialog subtitle is now "Fields marked * are required." Neither input is marked required on its own, because BR-CUS-011 needs only one of them. Checks: `pnpm lint` clean, `pnpm build --filter=@folio/web` 3 of 3, `contacts-browser.test.mjs` passes (it now also asserts the marker, the hint, and that First name has no `aria-required`). Screenshot reviewed at 1440 px.

**Next proposed step.** M04-C03 (leads), after the owner approves M04-C02 and decides D59.


### 2026-12-06 · Change proposal D60 · REVIEW

**Summary.** Proposes D60: each module specification gets an **Input fields** table per write operation (required, optional, group and conditional rules, update behaviour, form marker, BR/AC IDs), later backed by a contract drift test, a form helper and an API checklist line. Requested by the owner after required fields were missed in implementation. Applied now: the Customers §G table only.

**Classification.** The Customers table is a correction (change management §3): it restates BR-CUS-010 to 015, the `customers` YAML input schemas, `packages/contracts/src/customers.ts` and `apps/api/src/customers/contacts.ts` (update name rule) and changes no behaviour. The convention across modules, the test and the helper are a behaviour change to the standards and need D60's acceptance.

**Impact trace.** No requirement, criterion, chore or test ID is added, changed or withdrawn, so the traceability matrix and `docs/prompt.md` are unchanged. The table cites existing AC-CUS-002, 003, 005, 008, 011, 012, 016 and 017. Dependants once accepted: the Leads, Sales, Engagement and Tenancy specifications (§G), `docs/openapi/README.md` (checklist), and a new chore for the test and helper, to be placed by the owner.

**Files changed.** `docs/modules/customers/specification.md` (status line, §G "Input fields"), `docs/decisions.md` (status line, D60 row and record), `docs/governance/readiness-checklist.md` (§4 row 15), `docs/review-log.md` (this entry). No code, contract, migration or generated file.

**Findings recorded, not changed.**
- `UpdateCompanyInput` and `UpdateContactInput` use `minProperties: 2`, which allows `{expectedVersion, phoneRegion}`; Zod rejects that body. Runtime is stricter; fix the YAML in the next Customers contract change.
- **[OPEN]** The contact form marks neither name field with `*`; D56 has no rule for a group requirement. The owner decides.

**Checks.** `pnpm docs:check` exit 0: "Checked 63 documents, 93 requirements, 296 criteria, 76 test cases. No problems." (links, anchors and traceability). `pnpm api:check` not run: no YAML or generated file changed.

**Status.** REVIEW. Next: the owner accepts or rejects D60 and answers the group-marker question (readiness checklist §4 row 15).

### 2026-12-06 · M04-C02 · APPROVED

The owner approved M04-C02 (contacts) and accepted D59 (contact lists show a total and numbered pages), including the follow-up that marks the name pair as one required group. Updated: `docs/decisions.md` (D59 accepted), `docs/progress.md` (DONE, 14 of 45), `docs/README.md`, readiness checklist §4 row 14 (only the phone-search question stays open, for M04-C04).

Committed on `dev` in logical groups, at the owner's request. Left uncommitted:
- `pnpm-workspace.yaml`: its temporary release-age exemption for `radix-ui` expired on 2026-12-05 at 21:46 UTC, so it can now be removed rather than committed (owner's call).
- The D60 proposal (Customers §G input-field table and its decision, checklist and log entries), which is still in review. Its contact-name row still says "no `*`"; the form now marks the name pair as one required group (see the M04-C02 follow-up above), so that row needs updating if D60 is accepted.

Next: M04-C03 (leads).

### 2026-12-06 · M04-C03 Leads · REVIEW

**Scope.** REQ-LEA-001–005, 007, 009. Criteria AC-LEA-001–003, 005–014, 017, 018, 031–033, the read, edit, transition and assign parts of AC-LEA-015, and the lead operations of AC-LEA-034. Built to wireframes C03 (D53). Baseline revision `8cd8c32`. Duplicate hints (REQ-LEA-006, AC-LEA-004, 016) are M04-C04; conversion (REQ-LEA-008) is M05-C03.

**What was built.**
- **Contract:** new `docs/openapi/modules/leads/{paths,schemas}.yaml` with `listLeads`, `createLead`, `getLead`, `updateLead`, `assignLead`, `transitionLead`, `archiveLead`, `restoreLead`, the `LeadId` parameter and the `leads` tag. `ApiConflict` lists `LEAD_FINAL` and `INVALID_TRANSITION`. Bundle, client types and the legacy Nest document were regenerated by command.
- **Database:** `packages/database/src/schema/leads.ts`; migrations `0012_leads.sql` (generated) and `0013_leads_rls.sql` (RLS fails closed; DELETE and TRUNCATE revoked).
  - Checks: names and company name 1–200, BR-LEA-010 (one identifying field), email form, E.164 phone, the source and status lists, and the reason (1–500, line breaks kept) set exactly when `DISQUALIFIED`.
  - The conversion fields are set exactly when `CONVERTED`; their foreign keys arrive in M05-C03.
  - `normalized_email` is generated as `lower(email)`. There is no uniqueness: lead emails may repeat (BR-LEA-011).
  - All §F indexes, including the two converted-record ones for M06.
- **Validation:** `packages/contracts/src/leads.ts` holds the status and source lists, the BR-LEA-013 transition table (`leadTransitions`, `canTransition`, `isCorrection`, `isFinalLead`), the input schemas, `listLeadsQuery` (`status` may repeat), and `leadName` (BR-LEA-020). It reuses the contact field rules through `recordFields` in `customers.ts`, as BR-LEA-011 says.
- **API:** new context `apps/api/src/leads/` (module, controller, service, cursor, Swagger mirrors), registered in `app.ts`.
  - Visibility follows the scope; hidden and foreign leads return 404.
  - A final lead returns 409 `LEAD_FINAL` for edit, transition and assign; archive and restore still work.
  - A transition outside the table, or to `CONVERTED`, returns 409 `INVALID_TRANSITION`.
  - Owner rules follow BR-LEA-016, including no self-claim for anyone (AC-LEA-011) and 404 for a Manager on an unassigned lead (AC-LEA-033).
  - Audit entries: `lead.created`, `lead.updated`, `lead.reassigned`, `lead.status-changed`, and `lead.disqualified` with the reason recorded as `{changed: true}`; also `lead.archived` and `lead.restored`.
  - The list filters by status (repeatable), owner, source, `q` (names, company, email) and archived. The default sort is newest first. Numbered pages with a visible total (D61, proposed).
- **Web:** `apps/web/features/leads/`, routes `/w/{id}/leads` and `/w/{id}/leads/{leadId}`, and Leads in the sidebar.
  - **List:** status chips, search, owner (not for Reps), source, Active/Archived/All, badges with colour and text, stacked rows below 768 px, numbered pages.
  - **Detail:** progress steps; "Move to" with only the allowed steps, labelled "Back to … (correction)"; Disqualify dialog (reason required, counter); read-only banners for Disqualified (reason as text) and Converted; Assign or Reassign; archive and restore.
  - **Form:** names, company name, email, phone (shared `PhoneFields`), source, owner (create only).
  - **Shared:** `Badge` gains `success` and `danger` tones. `ReassignDialog` takes a `verb` ("Assign" for unassigned leads) and the `lead` noun. Customers' web `public.ts` exports `PhoneFields`, `checkPhone`, `ReassignDialog` and `useOwnerOptions` for Leads.

**Tests (happy, edge and negative paths, at the owner's request).**
- `lead-transitions.test.mjs` (TC-LEA-001 unit): all 25 status pairs against BR-LEA-013, finality, corrections, and the reason rules (required, blank, 500 vs 501 code points, CRLF normalized, control characters, refused for other statuses).
- `leads.test.mjs` (17 subtests): every criterion above, plus:
  - **Edge:** 200 vs 201 code points for each name field (astral characters, surrounding whitespace); email 254 vs 255 bytes; phone with +, with an explicit region, and with no region and no workspace default; whitespace-only values not counting as identifying; wrong types; unknown owner; `source: null` clearing.
  - **Negative:** malformed and unknown path IDs; `expectedVersion` 0, -1, 1.5, "1", null and 2^31 on every command; missing, unknown and misspelled body fields; query strings on commands; list bounds; unauthenticated (401), deactivated member and non-member (404); a check that nothing changed after each refusal.
  - **Concurrency and scope:** a Manager in and out of scope; a transition racing an assignment; two disqualifications racing (one audit entry); archive racing an edit.
- `leads-browser.test.mjs` (TC-LEA-008):
  - **Happy paths:** capture, status steps, assign without self-claim, archive, chips, source and search in the URL.
  - **Failure states:** the empty form; email and phone errors on leaving a field; a stale status change refused in place with the latest status shown; the reason required and its 501 limit (nothing saved); a final lead read-only; a Rep without assign or archive; an edit clearing every identifying field refused before any request; another member's lead shows "Lead not found".
  - Also: markup shown as text; no horizontal scroll at 320–1440 px.
- `tenancy-permissions.test.mjs` adds `TC-LEA-007`: the exact list of Leads routes and permissions.
- `foundation.test.mjs`: 14 migrations and the `leads` table in the exact inventory.

**Commands and results (2026-12-06).**
- `pnpm install --frozen-lockfile` without the `pnpm-workspace.yaml` exemption, which was removed at the owner's request: passes (619 entries).
- `pnpm api:lint` valid; `pnpm api:bundle`, `pnpm api:generate`, `pnpm openapi` regenerated; `pnpm api:check` passes; `pnpm api:diff HEAD`: no breaking changes.
- `pnpm build` 6 of 6, `pnpm typecheck` 9 of 9, `pnpm lint` (320 files) clean, `pnpm architecture:check` 2 of 2.
- `pnpm test`: the **first full run failed 2 of 109**, in `teams-invitations.test.mjs` (Tenancy, untouched by this chore; the failing subtest was not captured). That file then passed alone, and two further full runs passed 109 of 109 (database 4 of 4, exit 0). **[OPEN]** An intermittent Tenancy failure under full-suite load; capture the subtest on its next occurrence.
- `pnpm audit --audit-level high`: passes (6 moderate, unchanged). `pnpm db:migrate`: current. The local dev Swagger (`/api/docs-json`) lists all eight lead operations.

**Visual check.** Screenshots reviewed: list (320 and 1440), form (1440), disqualified detail (320 and 1440). The status badges pair colour with text, chips wrap at 320 px, long names wrap, markup shows as text, and the read-only banner keeps the reason's line breaks. Not screenshotted: the open lead's status section and the assign dialog (both covered by the browser test).

**Interpretations and deviations (owner to confirm).**
- **Final before table:** for a Converted or Disqualified lead every transition returns `LEAD_FINAL` (AC-LEA-013) rather than `INVALID_TRANSITION`. AC-LEA-008's "every other pair" is applied to open leads.
- **Archived open leads stay editable,** as BR-CUS-021 for Customers; the Leads specification does not say. **[OPEN]**
- **D61 (proposed):** numbered pages and a visible total for leads.
- **Search** matches names, company name and email, not phone, the same open question as contacts (readiness row 14).
- **The lead form** has no `*`: one of five fields is enough (BR-LEA-010), so the dialog says "One detail is enough" and shows a form-level message on submit. How to mark such group rules is D60's open question.
- **Source** uses a native select (10 fixed values), per the select-field guidance.
- **Leads has its own copy of the list cursor,** as Tenancy and Customers do; sharing it would amend Platform §H.

**Security and performance.** Every query runs in the tenant unit of work with RLS; scope and role are re-read under the transaction; finality and version are checked under a row lock. The reason is never audited. `q` is escaped and bounded. Name sorting and searching use expressions without an index, which §F allows until measured (M09).

**Uncommitted.** Yes: this chore and the D61 records, plus the separate D60 proposal (another session, still in review).

**Next proposed step.** M04-C04 (duplicate hints, basic filters, permission regression), after the owner approves M04-C03 and decides D61.

### 2026-12-06 · D62 required fields for contacts and leads · applied (with M04-C03 in REVIEW)

**Summary.** The owner reported that forms let records be created with almost no data and asked for minimal required fields, kept in the docs for future agents. The owner chose: contact = last name plus email or phone; lead = last name plus email or phone, company name optional (B2C). Recorded as D62 (accepted) and applied across M04-C02 (approved and committed) and M04-C03 (in review).

**Changed.**
- **Docs:**
  - `docs/decisions.md` (D62), Customers specification (BR-CUS-011, §F note, §G contact rows), Customers AC-CUS-003, Leads specification (BR-LEA-010, §F note, new §G Input fields table), Leads AC-LEA-001 and 002, WF-03 happy path.
  - `CLAUDE.md`: required fields are defined in each specification's §G Input fields table.
  - Readiness checklist row 17.
- **Contract:** `CreateContactInput` and `CreateLeadInput` require `lastName` (string, 1–200, not nullable); the update inputs refuse null `lastName`; the descriptions state the email-or-phone rule. Regenerated by command.
- **Code:**
  - `packages/contracts` gains `lastNameMessage`, `contactMethodField` (`emailOrPhone`), `contactMethodMessage` and `hasContactMethod`; `leadIdentityMessage` and `contactNameMessage` are removed.
  - Services check the rule against the stored record on field edits. Reassigning a contact alone is not blocked: an edge test found this, and it was fixed.
  - Forms: Last name `*`; a shared `ContactMethodGroup` fieldset ("Email or phone *") for contacts and leads; the lead company hint says "Optional."
- **Database:** unchanged; see D62's database note and `[OPEN]` row 17.

**Tests changed (the rule changed; no assertion loosened).**
- Happy-path fixtures in `contacts.test.mjs` and `leads.test.mjs` now go through a `complete()` helper that adds a last name and, when neither is given, a phone. Tests of the rule send raw bodies.
- **New and rewritten cases:**
  - the minimum passes (email, phone or both; company absent for leads);
  - a missing, empty, whitespace, null or non-string last name gives 400 under `lastName`;
  - no email and no phone (missing, blank, whitespace or null) gives 400 under `emailOrPhone`, even with a first name, job title or company;
  - an invalid phone is reported as a phone error;
  - nothing is saved after any refusal;
  - edits refuse to clear the last name or the last email or phone;
  - swapping email for phone works;
  - records created before D62 are refused on a field edit until completed, while reassign, archive, restore, transition and assign still work.
- AC-LEA-001 now captures a last name plus a phone. The leads browser test's display name is "Price", not the phone.
- **Browser tests:** markers (Last name `*`, the "Email or phone" group with `*` and hint, no marker on First name or Email); tabbing past an empty email does not flag the group; the submit order is last name, then email or phone; nothing saved; contacts created from a company page include an email.

**Checks (2026-12-06).**
- `pnpm api:lint` valid, `pnpm api:check` passes. `pnpm api:diff HEAD` reports breaking changes on `createContact` (`lastName` required, not nullable, minLength 1) and `updateContact` (`lastName` not nullable, minLength 1). These are intended (D62); nothing is deployed.
- `contacts.test.mjs`, `leads.test.mjs` and `lead-transitions.test.mjs`: 36 of 36. `contacts-browser` and `leads-browser`: pass. Screenshots of both forms reviewed.
- The full-suite results are in the follow-up line below.

**Open.** Row 17: the database checks after the two local pre-D62 records are completed.


**Follow-up (full checks after D62).** `pnpm build` 6 of 6, `pnpm typecheck` 9 of 9, `pnpm lint` (322 files) clean, `pnpm architecture:check` 2 of 2, `pnpm test` exit 0: database 4 of 4, API, web and workspace 109 of 109 (the earlier intermittent Tenancy failure did not recur), `pnpm docs:check` no problems.

### 2026-12-06 · M04-C03 · APPROVED

The owner approved M04-C03 (leads) and accepted D61 (lead lists show a total and numbered pages), together with D62 (required fields, applied the same day). Updated: `docs/decisions.md` (D61 accepted), Leads specification §G (`page`, `total`, default sort), `docs/progress.md` (DONE, 15 of 45), `docs/README.md`, readiness checklist (row 16 removed).

Committed on `dev` in logical groups at the owner's request. D60 (the input-field table convention, proposed by another session) is committed as its own proposal commit, because D62's tables are written in its format; D60 itself stays Proposed. The leads code and D62's contact changes share files (contracts, generated types, shared form parts), so they are one code commit.

Next: M04-C04 (duplicate hints, basic filters, permission regression).


### 2026-12-07 · M04-C04 Duplicate hints, basic filters, permission regression · REVIEW

**Scope.** Customers REQ-CUS-006, Leads REQ-LEA-006; criteria AC-CUS-019, 022, 023, 026 and AC-LEA-004, 016; TC-CUS-005, 007 and TC-LEA-005, 008; the permission regression across Customers and Leads (Customers §M, Leads §M). Built to wireframe C04 (D53). Baseline revision `7d3c322`. Owning contexts: Customers (`companies`, `contacts`) and Leads (`leads`); no table, migration or event changes; no new dependency.

**What was built.**
- **Contract** (YAML first, lint clean): `findDuplicateCompanies` (GET `/companies/duplicates`: `name`, `domain`, `excludeId`), `findDuplicateContacts` (GET `/contacts/duplicates`: `email`, `phone`, `phoneRegion`, `excludeId`), `findDuplicateLeads` (GET `/leads/duplicates`, as contacts); schemas `CompanyDuplicate(s)Response`, `ContactDuplicate(s)Response`, `LeadDuplicate(s)Response` (at most 5 items, `matchedOn`). 400, 401, 404, 429 and 503 documented. Bundle, client types and the legacy Nest document regenerated by command.
- **Matching (D63, proposed):** company domain equal after BR-CUS-012 normalization, or name starting with the typed name (case-insensitive, `%`, `_`, `\` literal), exact first; contact and lead email equal after lowercasing; phone equal after reading the typed value as E.164 (BR-CUS-013, `phoneRegion` else the workspace default, AC-CUS-022). Input that is not yet a valid domain or readable phone matches nothing (200) instead of failing.
- **API:** `Companies.duplicates`, `Contacts.duplicates`, `Leads.duplicates` run in the tenant unit of work (RLS) with the viewer's scope, `archived_at is null` and `excludeId` inside the query, so hidden and archived records are never read into the response and an "only hidden matches" answer is byte-identical to "no match" (AC-CUS-023, AC-LEA-016). Contacts name their company only when visible (BR-CUS-020). The routes are declared before `:id` routes. One shared limit of 60 hint calls per minute per member across the three operations (`duplicate-hints:{workspace}:{membership}`), checked after validation, failing closed (503) without Redis (TM-24). New `customers/public.ts` exports `limitDuplicateHints` and `hintPhone` for Leads (LEA → CUS, registry row 6 direction).
- **Web:** `DuplicateHintPanel` (polite live region, warning tint, links open in a new tab with `rel="noopener noreferrer"` and an "(opens in a new tab)" label, reason badges in words) and `useDuplicateHints` (300 ms debounce, abort on newer input, last result kept while loading, any failure shows nothing, no retry). Contact form: panel under email or phone; company form: under name and domain; lead form: look-alike leads **and** contacts in one panel. Edit forms send `excludeId`. Only valid emails and readable phones are sent, so half-typed input costs no request.
- **Basic filters:** already delivered by C01–C03 (owner, status, company, text; leads status, owner, source, text, archived); covered again by the regression matrix (`q` filter per role). No change needed.

**Tests (happy, edge and negative paths).**
- `duplicate-hints.test.mjs` (14 subtests): AC-CUS-022 (national, default-region and `+` forms; partial, wrong-region and malformed input give 200 and nothing); AC-CUS-023 (Rep, Manager, unassigned; response identical to "no match"; no count key); BR-CUS-020; AC-CUS-019 (company and contact archive and restore, default list, linked contact shows the company as archived); D63 (prefix, exact first, five at most, domain normalization, no partial domains, `%` `_` `\` literal, `excludeId`, Rep scope); AC-LEA-004 (same email saved, the other lead shown, order, BR-LEA-020 name, disqualified still hinted, archived not); AC-LEA-016; cross-tenant both ways, non-member, deactivated, signed out, unknown workspace; 21 malformed-parameter cases (400) and passing boundaries (200 code points incl. astral characters, 201 refused; 254-character email; 32-character phone; 253-character domain); `duplicates` never read as an ID; no audit or row changes; the shared 60-call window across all three operations with Retry-After, per member, malformed requests not counted; Redis paused gives 503 and recovers.
- `m04-permissions.test.mjs` (permission regression): for companies, contacts and leads, every role (Owner, Admin, Manager, Rep) × record owner (the Manager, a team Rep, an outside Rep, unassigned) × operation (get, list with `q`, hints, edit, archive, restore, reassign or assign, transition), each on a fresh record, checking the status against Customers §I and Leads §I and that refused commands left the version unchanged; plus create-for-owner rules per role with row counts.
- `duplicate-hints-browser.test.mjs` (10 subtests, Chromium): panels in all three forms, new-tab links, debounce (≤ 2 requests while typing an email), national phone, hidden and archived records give no panel, the W8 conflict for a hidden contact names nobody anywhere in the dialog, markup in contact and company names shown as text, 429 and network failure hide the panel and save still works, edit sends `excludeId`, a slow older response never replaces the newer answer, saving with a hint shown, 320 px without sideways scroll.
- `tenancy-permissions.test.mjs`: the route inventories gain `duplicates:companies.read`, `duplicates:contacts.read`, `duplicates:leads.read`.
- **Changed existing assertions (flagged for review, not loosened):** `contacts-browser.test.mjs` line 165 checked that the *whole* dialog never shows "Okafor" after the email conflict. With hints, the Owner (who can see Sam Okafor) now sees him in the hint panel by design; the assertion now checks the conflict messages and alerts name nobody and that the hint shows the visible contact. The hidden-contact case (nothing names them anywhere) is a new, stronger test. `companies-browser.test.mjs` line 70 now waits for the second "New company" button before counting it (failed once under full-suite load: count 0 of 2); the expected count is unchanged.
- **Mutation check:** removing the scope filter from `Contacts.duplicates` made AC-CUS-023 fail (and one more subtest); restored and rebuilt.

**Code review (engineering:code-review, self-review; findings and outcome).**
- Fixed: Postgres refuses a constant (`false`) in ORDER BY when name or domain is absent (500→503); found by the tests.
- Fixed: companies with no domain compared as NULL and sorted first under DESC, pushing name-only matches ahead of the domain match; now `is true`.
- Fixed: hint lengths counted UTF-16 units, so a valid 200-code-point name with emoji was refused and the panel silently hidden; now code points (server and client), with tests.
- Fixed (style): the hint hook's `fetch` parameter shadowed the global.
- Accepted, noted: company name prefix matching has no index (bounded ILIKE allowed by Customers §F until M08); email and phone matches use the existing §F indexes. The lead form makes two hint calls per settled change (60/min still ample). Leads depends on Customers' public interface for the shared limit; a Platform home for it can be considered when a third module needs hints.

**Commands and results (2026-12-07).**
- `pnpm api:lint` valid; `pnpm api:bundle`, `pnpm api:generate`, `pnpm openapi` regenerated; `pnpm api:check` passes; `pnpm api:diff HEAD` (baseline `7d3c322`): no breaking changes.
- `pnpm build` 6 of 6; `pnpm typecheck` 9 of 9; `pnpm lint` (328 files) clean; `pnpm architecture:check` 2 of 2; `pnpm audit --audit-level high` passes (6 moderate, unchanged); `pnpm docs:check` no problems.
- Individual runs: `duplicate-hints` 14 of 14, `m04-permissions` 7 of 7, `duplicate-hints-browser` 10 of 10, `tenancy-permissions` 7 of 7, `companies-browser`, `contacts-browser`, `registration` pass.
- `pnpm test`, first full run: 131 of 136. Failures: `companies-browser` (count before render, fixed above), `contacts-browser` (assertion changed above), the lead-save step of `duplicate-hints-browser` (timed out once under load; passed in every later run), `registration` (`docker pause` failed: "OCI runtime pause failed: unable to freeze", Docker host; passes alone).
- `pnpm test`, second full run after the fixes: **138 of 140**. Every M04 file passed. The one failing file is `teams-invitations.test.mjs` (Tenancy, untouched): **the intermittent failure recorded in M04-C03 is now captured**: subtest "TC-TEN-006 TC-TEN-007 concurrent invites and team creation, and edge cases", line 596: after the workspace goes from `ERASURE_REQUESTED` back to `ACTIVE`, accepting the same invitation link returned 400 instead of 200. The file passes alone (10 of 10). **[OPEN]** for Tenancy.

**Browser checks.**
- Automated screenshots reviewed (contact, company and lead forms at 1440; lead form at 320): panels match wireframe C04 (warning tint, heading with icon, link with external-link icon, secondary text, reason badge, note).
- `playwright-cli` session against a disposable stack (own Postgres, Redis, API and web on random ports; your local data untouched; the temporary harness was deleted): accessibility tree shows a `status` region with a level-3 heading and the link "Sam Okafor (opens in a new tab)"; the link is reachable by Tab; a hidden contact's email shows no panel; the lead form at 375 px shows the panel without horizontal overflow; no console errors or warnings.

**Manual test steps.**
1. As a Rep, open Contacts → New contact; type the email of one of your contacts → after a moment "This person may already exist" lists them with "Email matches"; the link opens in a new tab and the form keeps its input.
2. Type that contact's phone in national form with the country set → "Phone matches".
3. Type the email of a colleague's contact you cannot see → no panel; saving gives "Another active contact already uses this email address." naming nobody.
4. Companies → New company; type the start of an existing name, or its domain in capitals → "Similar companies"; archived companies never appear. Save still works.
5. Leads → New lead; type the email of an existing lead → "Possible duplicates" with "Lead · New"; Create lead saves anyway.
6. Swagger (`/api/docs`): `findDuplicateContacts` with `email=` an existing address → 200 with at most 5 items; with no parameters → 400; 61 calls within a minute → 429 with Retry-After.

**Security and performance.** Scope, archive and exclude filters are in SQL inside the RLS unit of work; parameters are bound; LIKE wildcards escaped; no counts; hint responses identical for "no visible match" and "only hidden matches"; shared rate limit fails closed; names rendered as text. No new queries outside indexed equality except the bounded company-name prefix (allowed until measured, M08–M09).

**Open items for the owner.**
- **D63 (proposed):** how hints match (company name starts-with, domain equal, `phoneRegion` parameter, partial input → nothing, shared fail-closed window). D53's open question is answered by it.
- **UX note:** the hint panel appears under the email or phone fields and can push the form's buttons down while the pointer is moving to them (D55 asks that messages never move the control being pressed). One automated run under heavy load may have hit this. Options: keep as is, or reserve space or place the panel elsewhere. **[OPEN]**
- **Tenancy intermittent failure** captured above (teams-invitations line 596). **[OPEN]**

**Uncommitted.** Yes: all of the above (source, tests, generated contract files, docs). Nothing committed or pushed.

**Next proposed step.** Owner review of M04-C04 and D63. Approval closes M04 (4 of 4 chores). Then M05-C01, which waits on D05 and the open D50 items.

### 2026-12-07 · M04-C04 · APPROVED

The owner approved M04-C04 (duplicate hints, basic filters, permission regression) and accepted D63 (how duplicate hints match). M04 Customers & leads is complete: 4 of 11 milestones, 16 of 45 chores. Updated: `docs/progress.md` (DONE), `docs/README.md`, `docs/decisions.md` (D63 accepted), Customers and Leads specification status lines.

Still open from the M04-C04 entry: the hint panel can move the form buttons while the pointer approaches them (D55), and the intermittent Tenancy failure at `teams-invitations.test.mjs:596`. Neither blocks M05.

Committed on `dev` in logical groups at the owner's request.

Next: M05-C01 (pipelines, stages, settings), which waits on D05 and the open D50 items.

### 2026-12-07 · D64 D05 and D50 accepted with architectural constraints · applied

**Summary.** The owner accepted D05 (current-state reports, explicit stage probabilities) and D50's open items (`STAGE_HAS_DEALS` with a count; closed columns by category), with constraints: an append-only, transactional deal lifecycle history with snapshots; fixed Won 100 and Lost 0 probabilities; no hard deletion or category change of stages; no new assignments to archived stages; closed deals grouped by category; Sales and Analytics loosely coupled; MVP report limits written down; no advanced analytics or snapshots now. Recorded as D64 and applied across the owning documents. Design-only: no code, migrations or infrastructure.

**Changed.** `docs/decisions.md` (D05 row, D64 row and entry); Sales specification (status Ready, §A, REQ-SAL-008, BR-SAL-010, 023, new BR-SAL-024 to 028, §F `deal_history` replacing the planned `deal_stage_history`, append-only grants and trigger, §G, §H, §I threat row, §J, §L, §M, §N); Sales criteria (AC-SAL-006, 010, 026, 034, 044 amended; AC-SAL-045 to 051 added); `docs/requirements.md` (historical reporting limitations); Analytics specification (BR-ANL-011, index note); domain model; database design; module registry; event catalog; sales-lifecycle workflows; roadmap; `docs/prompt.md` M05 chore lines; traceability matrix; readiness checklist rows 6 and 6a; `docs/progress.md`; `docs/README.md`.

**Correction included.** AC-SAL-006 moves from M05-C01 to C02, and AC-SAL-007 and AC-SAL-043 to C04, because each needs deals (C02) or closed deals (C04); C01 keeps the parts it can test. The traceability rows for M05 were corrected in the same change.

**OpenAPI and tests.** The Sales YAML and tests do not exist yet; the new criteria are assigned to the M05 chores that will write them (C01: AC-SAL-045 and parts of 046; C02: 006, 046, 047 and parts of 048, 049, 051; C03: 051; C04: 007, 043, 048, 049; C05: 050).

**Checks.** `pnpm docs:check`: 63 documents, 93 requirements, 303 criteria, 77 test cases, no problems.

**Open.** How per-stage reports show archived stages (before M08-C04).

**Uncommitted.** Yes: the documents above.

**Next proposed step.** M05-C01 (pipelines, stages, settings), now unblocked: Sales readiness is Ready.

### 2026-12-07 · M05-C01 · Pipelines, stages, settings with the template · REVIEW

**Summary.** Sales context with pipelines and stages (REQ-SAL-001 to 003): create a pipeline with its stages (template pre-filled, BR-SAL-022), rename, archive and restore pipelines; add, rename, re-weight, reorder, archive and restore stages. Won is fixed at 100 % and Lost at 0 % (D64); a stage's category never changes (API has no field, database trigger refuses); pipelines and stages are never deleted (no operation, no DELETE/TRUNCATE grant, restricting foreign key). Limits 20 active pipelines and 30 active stages (BR-SAL-012). The pipeline's version guards the pipeline and all its stages. Web: Settings → Pipelines (Owner and Admin edit, everyone reads), and the Deals page with the AC-SAL-041 empty states and one column per active stage.

**Criteria.** AC-SAL-001, 002, 003, 004, 005, 008, 009, 041, 045; the `LAST_STAGE_OF_CATEGORY` part of 006; the no-delete-operation, no-delete-grant and category parts of 046; the pipeline operations of 042. Deferred as planned: the open-deal guards of `archiveStage` and `archivePipeline` (C02).

**Files.** API `apps/api/src/sales/` (module, controller, pipelines service, Swagger types), `app.ts` (module, tag, strict inputs); contracts `packages/contracts/src/sales.ts`; database `packages/database/src/schema/sales.ts`, migrations `0014_sales.sql` (generated) and `0015_sales_rls.sql` (RLS, revoked DELETE/TRUNCATE, fixed-category trigger, deferrable position exclusion); OpenAPI `docs/openapi/modules/sales/`, shared `PipelineId`/`StageId`, conflict codes; generated bundle and client types (by command); web `apps/web/features/sales/` (api, queries, labels, pipeline form, settings, board), routes `deals` and `settings/pipelines`, navigation (Deals, Settings → Pipelines); tests `pipelines.test.mjs`, `pipelines-browser.test.mjs`, the Sales route inventory in `tenancy-permissions.test.mjs`, migration count and tables in the database foundation test.

**Migrations.** 0014 and 0015, additive. No backfill, no data change.

**Interpretations for the owner (not new rules).**
- `restorePipeline` takes `{expectedVersion}` like every other restore (§G leaves its request empty); stale versions get 409.
- `createStage.position` is optional (omitted means last); positions are 1-based among active stages; a restored stage returns as the last column.
- Editing an archived stage returns 409 `ALREADY_ARCHIVED` ("restore it first"); stages of an archived pipeline can still be configured, and restoring re-checks name and limit.
- Reordering uses move up/down buttons (keyboard and touch) instead of drag (§J says drag): no new dependency. Each move is announced in the status region.
- Audit: `pipeline.created` records the name and stage count, with one `stage.created` per stage (keeps each entry under the 8 KiB limit with 30 long names). Requests that change nothing write no entry and keep the version.
- No ordering rule between categories (a Won stage may sit between Open stages); the spec states none.

**Code review (self, `/engineering:code-review`).** Fixed: (1) commands did not write the returned pipeline into the cache, so a quick second move could send the old version and get a false 409; (2) moves were silent for screen readers; (3) confirmations of components that leave the list on success (restored pipeline, archived pipeline, archived stage) moved into the command, because a component's own mutate callbacks are dropped on unmount; (4) the board's `sr-only` labels escaped its scroll container (no containing block) and widened the page by 1,098 px at 320 px; (5) `sm:` breakpoints do not exist in this theme (md and lg only), so the stage editor used the stacked layout on desktop. Accepted, noted: `listPipelines?includeArchived=true` is unbounded in archived pipelines (the contract caps the array at 1,000); JS and PostgreSQL lowercase a few characters differently, so the name checks under lock are backed by the unique indexes, whose violations also map to 409 `DUPLICATE_NAME`.

**Testing (`/testing-engineering`).** Added after review: concurrent renames to one name (one 409), concurrent stage inserts at one position (one 409, positions stay 1..n), empty update, unknown IDs, version 0, missing `expectedVersion`, no session (401), explicit `includeArchived=false`, no audit or version change for no-op requests, archive and restore audit content, and in the browser a quick second move. Mutation check: removing the fixed-probability guard failed AC-SAL-045, and removing the last-of-category guard failed AC-SAL-006; both restored.

**Commands and results (2026-12-07).**
- `pnpm api:lint` valid; `pnpm api:bundle`, `pnpm api:generate`, `pnpm openapi` regenerated; `pnpm api:check` passes; `pnpm api:diff 77655d6`: no breaking changes.
- `pnpm build` 6 of 6; `pnpm typecheck` 9 of 9; `pnpm lint` (349 files) clean; `pnpm architecture:check` 2 of 2; `pnpm audit --audit-level high` passes (6 moderate, unchanged); `pnpm docs:check` no problems.
- `pipelines.test.mjs` 20 of 20; `pipelines-browser.test.mjs` passes (twice); `tenancy-permissions.test.mjs` 8 of 8; database foundation 4 of 4.
- `pnpm test` (before the review fixes): **159 of 160**. The failure is `tenancy-browser.test.mjs` AC-TEN-010: after switching workspace, Next.js sidebar prefetches still queued for the previous workspace (`/settings`, `/companies`, `/contacts`, `/leads`, `/deals` route shells, `_rsc`) were sent after the switch. Passes alone twice. The new Deals link lengthens that prefetch queue. These are page shells with no workspace data (data is fetched per workspace by React Query), but the assertion is right to flag requests for the previous workspace. **[OPEN]** Options: disable prefetch on workspace-scoped navigation links, or cancel pending prefetches on switch. Not loosened.

**Browser checks.** Screenshots reviewed at 320 and 1440: create-pipeline dialog (one line per stage on desktop; name, then kind and %, then buttons on mobile), settings (long names wrap, markup shown as text), board columns scroll inside the board only, empty states for Owner and Rep. No page errors or browser dialogs.

**Manual test steps.**
1. As an Owner of a workspace without pipelines, open Deals → "Create your pipeline" → the dialog lists New 10, Qualified 25, Proposal 50, Negotiation 75, Won 100, Lost 0 (Won and Lost read-only). Name it and create → the Deals page shows six columns.
2. As a Rep, open Deals in a workspace without pipelines → "No pipeline yet. Ask an Owner or Admin to set one up.", no create button.
3. Settings → Pipelines: move a stage up and down; Edit an Open stage to 37 % → saved; Edit Won → probability read-only 100 %.
4. Archive the only Won stage → refused with "needs at least one Open, one Won and one Lost stage".
5. Add a stage, archive it, open "Archived stages", Restore → it returns as the last column.
6. Swagger: `updateStage` on a Won stage with `probability: 99` → 400; with `category` → 400; `DELETE /pipelines/{id}` archives (row remains); a 21st active pipeline → 409 `LIMIT_REACHED`.

**Security and performance.** Every route runs authentication, active membership and `pipelines.read`/`pipelines.manage`; the service rechecks `pipelines.manage` under the transaction; RLS on both tables; parameterized queries; CSRF and Origin on every command (tested); cross-tenant IDs look missing. Locks: per-workspace advisory lock for name and count changes, then the pipeline row, then its stages in ID order; no path takes them in another order. Queries are per pipeline and bounded by the limits.

**Deals page redesign (owner request, `/ui-design` and `/frontend-engineering`, by a subagent).** `apps/web/features/sales/deals-board.tsx` redesigned and `pipelines-browser.test.mjs` extended (assertions added only). Header with a "Manage pipelines" link for Owner and Admin; the current pipeline always named; columns show the stage, win probability, a count and a total in the workspace currency; one Won and one Lost column per pipeline, grouping stages of that category (BR-SAL-028), with a success or danger top border plus text; archived stages have no column; the board region scrolls by itself and is reachable by keyboard; the skeleton has the board's shape. Checks: `pnpm lint` clean, `pnpm typecheck` 9 of 9, web build, `pipelines-browser` passes (3 runs), `tenancy-browser` passes. Screenshots reviewed at 320, 768 and 1440. Decisions for the owner: (1) the count and total are fixed at 0 until deals exist; M05-C02/C05 must replace them with `getBoard` figures (or remove them now); (2) the Won and Lost columns follow the stage order, so an Open stage placed after Won appears to its right; whether to pin closed columns to the end is **[OPEN]**; (3) when several stages share a category, that column's header is taller than its neighbours (accepted).

**Uncommitted.** Yes: all of the above. Nothing committed or pushed.

**Next proposed step.** Owner review of M05-C01 and the interpretations above; then M05-C02 (deals, deal contacts, history, currency lock).

### 2026-12-07 · M05-C01 · APPROVED

The owner accepted M05-C01 with the Deals page redesign ("enough, move to next"). The two board questions were left unanswered, so the reversible defaults stand: the column count and total show 0 until M05-C02/C05 supply real figures, and the Won and Lost columns follow the stage order (pinning them to the end stays **[OPEN]**). The interpretations listed in the M05-C01 entry stand as implemented. Still open: the Tenancy prefetch-after-switch failure under load (`tenancy-browser.test.mjs`, AC-TEN-010). Not committed (no commit requested).

Next: M05-C02.

### 2026-12-08 · M05-C02 · REVIEW

Summary: deals with contacts, the append-only deal history (`CREATED` and `AMOUNT_CHANGED` entries), the open-deal guards on archiving stages and pipelines, the currency lock on the first deal, and the deal list, form and detail UI. A previous session had written most of the chore without a review-log entry. This session checked that work against every cited criterion, wired the UI into routes, fixed a form bug, added the browser test, and ran every check.

**Criteria.** AC-SAL-006, 010–019, 039, 046, 047; the open-deal part of AC-SAL-007; the `CREATED` and `AMOUNT_CHANGED` parts of AC-SAL-048 and 049; the `createDeal` part of AC-SAL-051; the read part of AC-SAL-035; the deal operations of AC-SAL-042; REQ-TEN-004 (AC-TEN-012, through `lockCurrency`). Each has a named test in `apps/api/tests/deals.test.mjs` (20 subtests, integration against PostgreSQL and Redis, every response validated against the bundled contract). AC-SAL-039 and the UI flows are in the new `apps/api/tests/deals-browser.test.mjs`.

Files changed:
- Created: `packages/database/migrations/0016_deals.sql`, `0017_deals_rls.sql` (+ snapshots); `apps/api/src/sales/deals.ts`, `deals-controller.ts`, `cursor.ts`; `apps/api/src/customers/references.ts`; `apps/web/features/sales/deal-detail.tsx`, `deal-form.tsx`, `deals-list.tsx`, `filters.ts`; `apps/web/features/customers/contact-picker.tsx`; `apps/web/app/w/[workspaceId]/deals/[dealId]/page.tsx`; `apps/api/tests/deals.test.mjs`, `deals-browser.test.mjs`.
- Updated: `packages/database/src/schema/sales.ts`, migrations journal; `apps/api/src/sales/{module,pipelines,types}.ts`, `apps/api/src/customers/public.ts`, `apps/api/src/app.ts`; sales and shared OpenAPI YAML, with the regenerated bundle and types; `packages/contracts/src/sales.ts`; `apps/web/features/sales/{api,labels,queries,public}.ts`, `deals-board.tsx`; `apps/web/features/customers/{api,public,queries}.ts`, `reassign-dialog.tsx`; `apps/api/tests/tenancy-permissions.test.mjs`, `pipelines-browser.test.mjs`; `packages/database/tests/foundation.test.mjs`.

Migrations: `0016_deals.sql` (deals, deal_contacts, deal_history with composite FKs, checks and §F indexes) and `0017_deals_rls.sql` (RLS that fails closed; no DELETE or TRUNCATE on deals for `folio_app`; INSERT and SELECT only on history; a trigger refusing UPDATE, DELETE and TRUNCATE on history for every role). Additive, no backfill. Applied locally with `pnpm db:migrate`.

Checks (2026-12-08, run from the repo root):
- `pnpm lint` → exit 0, 363 files, no warnings
- `pnpm typecheck` → exit 0, 9 of 9 tasks
- `pnpm architecture:check` → fail 0
- `pnpm api:lint` → valid; `pnpm api:check` → bundle reproduced, inventory, wire schemas and security match the baseline
- `pnpm api:diff e9d4974` → no breaking changes
- `pnpm build` → exit 0
- `node --test apps/api/tests/deals.test.mjs` → 20 of 20 pass
- `node --test apps/api/tests/deals-browser.test.mjs` → pass. Before the form fix it failed on the stale-edit step, which shows the test catches the bug.
- `pnpm test` → exit 0, 184 subtests pass, 0 fail, 0 skipped (all Chromium suites included; the AC-TEN-010 tenancy flake did not occur in this run)
- Not run: a Swagger UI visual check (the contract is checked by `api:check` and by validating every response in the tests); a memory profile (board moves are M05-C05).

**Fix made in this session.** In `deal-form.tsx`, the reset effect ran whenever its inputs changed. After a 409 the deal query is refetched, so the conflict message was wiped as soon as it appeared. A parent re-render could also clear the create form while someone typed, because `startable` was a new array on every render. Now the form resets fully only when the dialog opens, and a newer version of the deal reloads the fields but keeps the message. `startable` is memoized in `deals-board.tsx`. A regression test covers this: the stale edit shows the message, the field holds the latest title, and nothing is saved.

**Interpretations (reversible, for the owner).**
1. **The list is the default Deals view** (`/deals`), with a Board/List switch kept in the URL (`?view=board`). The board's cards, counts and totals come from `getBoard`, which is M05-C05. Until then the C01 board frame shows 0, which would contradict real deals. `pipelines-browser.test.mjs` now opens the board through the switch or `?view=board`, with no other change to its assertions. To keep the board as the default instead, change one constant in `deals-board.tsx` and those three test lines.
2. "New deal" is shown to members with `deals.create` when some active pipeline has an active Open stage (BR-SAL-014, BR-SAL-027).
3. Deal history shows the stage as it is named today, marked when archived, plus the probability and amount recorded at the time (BR-SAL-024).

Manual test steps (local, `pnpm --filter @folio/web dev` with the API running):
1. As an Owner with a pipeline, open Deals. Expected: the list view with "No deals yet" and "New deal"; List is marked current.
2. New deal → submit empty. Expected: "Enter a title." and the amount message; nothing is saved. Enter amount `1.234`. Expected: the amount error.
3. Fill in a title, amount `12500.5`, a date, and a contact, then create. Expected: the deal page shows €12,500.50, the contact is marked Primary, and the History tab has one "Created" entry.
4. Edit the amount to 15000. Expected: History adds "Amount changed €12,500.50 → €15,000.00".
5. Archive from the ⋯ menu. Expected: the deal leaves the default list; the Archived filter lists it; Restore brings it back.
6. As a Rep, open the Owner's deal URL. Expected: "Deal not found".
7. Try to archive a stage or pipeline that holds an open deal. Expected: 409, with the open-deal count for a stage.

Security and performance notes: every query runs in the workspace unit of work under RLS and is also scoped to the workspace explicitly. Visibility comes from Tenancy's `visibilityScope`; hidden or cross-tenant IDs return 404; Customers is reached only through `customers/public.ts` (`assertVisible`, `summaries`). Owner rules are enforced on the server (AC-SAL-016, AC-SAL-017). CSRF and Origin are required on every command (AC-SAL-042). History is append-only at grant and trigger level (AC-SAL-047). Lock order: pipeline (shared) → stage (for update, on create) → deal (for update) → version check. Contacts, stages and customer summaries are loaded in batches, with no per-row queries. A list page runs one count query for the visible total (D61).

Open items and blockers: the board's figures and the Won/Lost column placement remain **[OPEN]** from M05-C01 and are due in M05-C05. Not built here, by scope: stage moves, close and reopen, `STAGE_CHANGED`/`WON`/`LOST`/`REOPENED` entries (M05-C04); `createDealForConversion` (M05-C03).

Uncommitted: yes, every file listed above. Nothing committed or pushed.

Next proposed step: owner review of M05-C02 and interpretation 1; then M05-C03.

### 2026-12-08 · M05-C02 · APPROVED

The owner approved M05-C02, including interpretation 1: the deal list is the default Deals view and the board opens through the List/Board switch (`?view=board`) until M05-C05 supplies the board's figures. Interpretations 2 and 3 stand as implemented. Still open from M05-C01, due in M05-C05: the board figures and the Won and Lost column placement. Committed on request in purpose-grouped commits (tables; API and contract; web; docs). Not pushed.

Next: M05-C03.

### 2026-12-08 · M05-C03 · REVIEW

Summary: lead conversion (Leads REQ-LEA-008, WF-10). In one unit of work owned by Leads, a Qualified lead becomes a contact (new or reused), an optional company (new or reused) and an optional deal in an Open stage. The lead becomes Converted with the produced IDs. The command needs an Idempotency-Key and is safe against double submits and races. Customers offers `createForConversion` and `assertReusable` (REQ-CUS-009), and Sales offers `createDealForConversion` (REQ-SAL-010). The lead page gains the Convert dialog, and the converted banner links to the records.

**Criteria.** AC-LEA-015 (conversion part), 019–030, 034 (conversion part); AC-SAL-032, 033, 051 (conversion part). They are covered by `apps/api/tests/lead-conversion.test.mjs` (14 subtests, contract-validated) and `apps/api/tests/lead-conversion-browser.test.mjs`. `tenancy-permissions.test.mjs` lists the new route under `leads.convert`.

Files changed:
- Created: `packages/database/migrations/0018_lead_conversion.sql` (+ snapshot); `apps/api/src/customers/conversion.ts`, `apps/api/src/sales/public.ts`; `apps/web/features/leads/convert-dialog.tsx`, `apps/web/components/shared/radio-group-field.tsx`; `apps/api/tests/lead-conversion.test.mjs`, `lead-conversion-browser.test.mjs`.
- Updated: `packages/database/src/schema/leads.ts`, migrations journal; `packages/contracts/src/leads.ts` (`convertLeadInput`); Leads YAML (`convertLead` path; `ConvertLeadInput`, `LeadConversionResponse` and parts), root `openapi.yaml`, shared 400/409 descriptions, with the regenerated bundle, `docs/openapi.json` and both type files; `apps/api/src/leads/{leads,controller,types}.ts`, `apps/api/src/sales/deals.ts` (create core extracted to `createDealIn`, shared by `createDeal` and `createDealForConversion`), `apps/api/src/customers/public.ts`, `apps/api/src/tenancy/{directory,public}.ts` (`isActiveMember`), `apps/api/src/app.ts`; `apps/web/features/leads/{api.ts,lead-actions.tsx,lead-detail.tsx,leads-list.tsx}`, `apps/web/features/sales/public.ts`; tests `tenancy-permissions.test.mjs`, `leads.test.mjs` (a CONVERTED seed now points at a real contact, as the new foreign key requires), `packages/database/tests/foundation.test.mjs` (migration count 18 → 19).

Migrations: `0018_lead_conversion.sql` adds composite foreign keys from `leads.converted_contact_id`, `converted_company_id` and `converted_deal_id` to contacts, companies and deals (restrict). It is additive and needs no backfill, because no converted leads with real records existed before.

Checks (2026-12-08, repo root):
- `pnpm lint` → exit 0, 370 files
- `pnpm typecheck` → exit 0
- `pnpm architecture:check` → fail 0
- `pnpm api:lint` → valid; `pnpm api:check` → bundle reproduced, matches the Nest document
- `pnpm api:diff 6de8dba` → no breaking changes
- `pnpm build` → exit 0
- `node --test apps/api/tests/lead-conversion.test.mjs` → 14 of 14 pass
- `node --test apps/api/tests/lead-conversion-browser.test.mjs` → pass
- `pnpm test` → exit 0, 200 of 200 pass
- Earlier full runs in this session: (1) the foundation migration count, updated; (2) the `leads.test.mjs` seed, fixed as above; (3) `tenancy-browser` AC-TEN-010 once, the known prefetch-after-switch issue under load. It passed twice when run alone and in the final full run.
- Not run: a Swagger UI visual check (the contract is checked by `api:check` and by response validation in every test).

**Fixes found by the browser test.** The dialog's reset effect depended on `lead`. After a successful conversion the refetched lead re-ran that effect, which reset the mutation in flight and dropped its `onSuccess`, so the dialog stayed open. Now the dialog resets only when it opens, and invalidation is not awaited by the mutation. The browser test covered the successful conversion and failed before the fix.

**Interpretations (reversible, for the owner).**
1. A new contact is linked to the conversion's company, whether new or reused (WF-10 does not say; a reused contact is never changed).
2. The deal gets the conversion's company, and the converted contact as its primary contact (Sales §H says "the converted contact as primary").
3. **[OPEN]** An archived Qualified lead can be converted: no rule forbids it, so the server allows it.
4. Convert is offered on the lead page only, not in the list's row menu (Leads §J places the dialog on the detail).
5. The deal title is not pre-filled (WF-10: "entered in the dialog").
6. `EMAIL_IN_USE` from conversion carries no `details` at all (AC-LEA-026). The dialog explains it on the email field and suggests reusing the existing contact.
7. Tenancy gained `isActiveMember` (a read that `assertActiveMember` now uses), so Leads can report `OWNER_INACTIVE` instead of the generic `INACTIVE_MEMBER`. The rules are unchanged.
8. The new shared component `RadioGroupField` (native radios in a fieldset, ui-ux §5) is used twice in the dialog.

Manual test steps:
1. As a Rep with a Qualified lead that has a company name, open the lead. Expected: "Convert…" shows; a New lead has none.
2. Open the dialog. Expected: the contact fields come from the lead, "Create a company" is selected with the lead's company name, and the records will belong to the lead owner.
3. Clear the last name, tick "Also create a deal", enter amount `1.234`, then Convert. Expected: field errors on the last name, title and amount; focus goes to the last name; nothing is created.
4. Fix the fields and convert. Expected: "Lead converted."; a banner with Open contact, Open company and Open deal; the deal shows the contact as Primary and the company.
5. Convert a lead whose email an active contact already uses. Expected: an error on the email field and nothing created.
6. Choose "Use an existing contact" and pick one. Expected: the conversion succeeds and the contact is unchanged.

Security and performance notes: `leads.convert` is rechecked under the transaction. The lead must be visible (404 otherwise, including on a replay). Lock order: idempotency advisory lock → lead row → reused contact and company (share) → pipeline (shared) → stage → currency. Records are owned by the lead's active owner. Reused records must be visible and are never written. CSRF and Origin are required (tested). The command does about 10–15 statements in one transaction; p95 is to be measured in M09.

Open items and blockers: interpretation 3 ([OPEN]); AC-TEN-010 under load (existing).

Uncommitted: yes, every file above. Nothing committed or pushed.

Next proposed step: owner review of M05-C03; then M05-C04 (move, close, reopen, which needs Platform §7 outbox).

### 2026-12-08 · M05-C03 · APPROVED, with amendment D65 in REVIEW

The owner approved M05-C03 and settled interpretation 3 the other way: archived leads must not be directly convertible (D65). The amendment below is delivered with M05-C03 and awaits owner review.

**Change management.** D65 recorded (register row and record). Leads specification: status line, new BR-LEA-021, §G `convertLead` adds 409 `LEAD_ARCHIVED`, §I threat row, §J Convert button and archived banner, §L TC-LEA-006. Leads criteria: new AC-LEA-035. WF-10 failure table row. prompt.md M05-C03 line and traceability matrix (REQ-LEA-008, M05-C03 now 18 criteria). OpenAPI: `convertLead` description and the shared 409 code list (description only; no schema change).

**Behaviour.**
- `Leads.convert` checks `archivedAt` right after taking the lead's row lock, before the final and Qualified checks: 409 `LEAD_ARCHIVED`, and nothing is written (no records, audit entry, idempotency key or lead change).
- Archive and restore are unchanged: `leads.archive` permission, tenant-scoped visible lookup, row lock with `expectedVersion`, audited `lead.archived` and `lead.restored`; they keep status, owner, produced-record IDs and history.
- A restored Converted lead stays final: converting again gives 409 `LEAD_FINAL`.
- An idempotent replay of a conversion completed before the archive still returns the stored result and creates nothing (D65 point 7).
- UI: Convert is offered only on Qualified, non-archived leads. An archived Qualified lead's banner says "Restore it to convert it." for members who can restore, otherwise "It must be restored before it can be converted.". A `LEAD_ARCHIVED` refusal closes the dialog with "This lead was archived, so it was not converted. Restore it to convert it."

**Files.** `apps/api/src/leads/leads.ts`; `apps/web/features/leads/lead-actions.tsx`, `convert-dialog.tsx`, `lead-detail.tsx`; `apps/api/tests/lead-conversion.test.mjs`, `lead-conversion-browser.test.mjs`; `docs/openapi/modules/leads/paths.yaml`, `docs/openapi/shared/responses.yaml` and the regenerated `docs/openapi/generated/openapi.json`, `docs/openapi.json`, `packages/api-client/src/generated/schema.ts`, `packages/contracts/openapi.d.ts`; `docs/decisions.md`, `docs/modules/leads/specification.md`, `acceptance-criteria.md`, `docs/workflows/lead-lifecycle.md`, `docs/prompt.md`, `docs/planning/traceability-matrix.md`, `docs/progress.md`, `docs/README.md`. No migration.

**Tests added.**
- `lead-conversion.test.mjs` (now 19 subtests), AC-LEA-035: archived Qualified lead is 409 for Rep, Manager and Owner with totals and the lead row unchanged; a Rep cannot archive (403); after restore it converts and the audit trail reads archived → restored → converted. A converted lead archived: new key 409 `LEAD_ARCHIVED`, same key replays; restored: 409 `LEAD_FINAL`, IDs unchanged, no duplicate records, only `lead.restored` audited. Natural race of archive and convert (6 rounds, alternating send order): exactly one outcome committed and audited each time (only "archive wins" occurred). Deterministic race: a separate connection holds the row lock, the conversion queues first (checked through `pg_locks`), the archive second; the conversion wins and the archive gets 409 `VERSION_CONFLICT`.
- `lead-conversion-browser.test.mjs`: archived Qualified lead shows no Convert and the restore advice; archived while the dialog is open → dialog closes with the explanation and nothing is created; the Owner restores and Convert reappears with the status still Qualified.
- Proved the tests can fail: with the archived check commented out, 3 of the new subtests failed (the deterministic race passes either way, as the conversion wins it).

**Checks (2026-12-08).**
- `pnpm lint` exit 0; `pnpm typecheck` exit 0; `pnpm architecture:check` exit 0.
- `pnpm api:lint` valid; `pnpm api:check` bundle reproduced, inventory matches; `pnpm api:diff 6de8dba` no breaking changes.
- `pnpm docs:check`: 63 documents, 93 requirements, 304 criteria, 77 test cases, no problems.
- `node --test apps/api/tests/lead-conversion.test.mjs` 19/19; `node --test apps/api/tests/lead-conversion-browser.test.mjs` 1/1.
- `pnpm test`: 204/204, exit 0.
- Visual: screenshot of the archived Qualified lead at 1440 px inspected (banner, Archived badge, no Convert).

**Manual steps.**
1. As an Owner, archive a Qualified lead and open it. Expected: no "Convert…"; banner "This lead is archived. … Restore it to convert it."
2. `POST …/leads/{id}/convert` with a new `Idempotency-Key`. Expected: 409 `LEAD_ARCHIVED`; nothing created.
3. Restore it, then Convert. Expected: success.
4. Archive and restore the converted lead, then convert again. Expected: 409 `LEAD_FINAL`; the banner links are unchanged.

**Not verified.** The archived banner was inspected at 1440 px only; the existing no-overflow checks cover the dialog and converted page, not the archived banner at 320 px.

Uncommitted: yes. Nothing committed or pushed.

Next proposed step: owner review of the D65 amendment; then M05-C04.

### 2026-12-08 · M05-C03 · DONE

The owner approved the D65 amendment ("update m05-c03 done", 2026-12-08). M05-C03 is DONE. No further changes to the chore.

### 2026-12-08 · Repository-wide engineering review · REVIEW

Reviewed the working tree based on f882e5c, including ongoing M05-C04 edits. Overall assessment 7.5/10 for the implemented commercial CRM MVP. Keep transaction-local tenant isolation, record visibility checks and atomic lead conversion. The clearest opportunities to simplify are retiring the parallel OpenAPI generation paths after migrating their consumers and keeping one current chore-status table.

Release finding: infrastructure/staging/deploy.sh tags images with HEAD but builds the local tree. Its tracked-change guard excludes pnpm-workspace.yaml and misses untracked build inputs. Build both images and configuration from the reviewed revision before the first staging deployment. No deployment performed.

Checks: pnpm.cmd lint initially exited 1 in the in-progress stage dialog, then exited 0 after the working tree changed independently. pnpm.cmd typecheck, pnpm.cmd build, pnpm.cmd architecture:check, pnpm.cmd api:check and pnpm.cmd docs:check each exited 0. pnpm.cmd test exited 1 in the foundation test at line 70, with 21 applied migrations against 19 expected. Its next table inventory also omits outbox_events. Compare the applied journal to the committed migration journal and verify the new table and its policies.

This review changed docs/review-log.md only. No migration or chore status change. Existing M05-C04 changes were uncommitted. Follow up on the foundation test in the active chore and validate release inputs before staging. Manual release verification should build from a reviewed SHA and confirm a local untracked application file cannot enter the resulting image.

Independent runtime verification: node --test apps/api/tests/*.test.mjs tests/workspace.test.mjs exited 1 with 219 of 225 passing (Node also counts failed parent tests). Chromium measured 88 px of horizontal overflow at 320 px on deal detail and with the move dialog open. The members browser test lost its local web connection. A duplicate-hints browser subtest also failed during the broad run. The separate command node --test apps/api/tests/duplicate-hints-browser.test.mjs exited 0 with 10 of 10 passing. The Sales route inventory failure reproduced with node --test --test-name-pattern='every Sales route' apps/api/tests/tenancy-permissions.test.mjs, exit 1. The new move and reopen routes both declare deals.update and the expected inventory omits them. The lead-conversion concurrency and rollback suite passed. Manual follow-up: open a deal at 320 px, then open Move. Both states should fit without horizontal page scroll.

### 2026-12-08 · M05-C04 · REVIEW · Move, close, reopen, history snapshots, `deal-won` outbox write

Baseline revision: `f882e5c`. Sources: Sales REQ-SAL-006, 007, 009 (§E BR-SAL-005, 016, 019, 024, 027; §F; §G `moveDeal`, `reopenDeal`; §J), WF-13, WF-14, Platform §7 (producer), event catalog `EVT-sales.deal-won.v1`.

**API (contract first).** `moveDeal` POST `/deals/{dealId}/move` `{expectedVersion, targetStageId, closingAmount?, lostReason?}` and `reopenDeal` POST `/deals/{dealId}/reopen` `{expectedVersion, targetStageId}`, both `deals.update`, CSRF and Origin, 200 `DealResponse`. Shared codes added: 400 `LOST_REASON_REQUIRED`; 409 `DEAL_NOT_CLOSED`, `DEAL_ARCHIVED`. `pnpm api:diff f882e5c`: no breaking changes (additive).

**Behaviour.**
- Lock order (Sales §F): deal's pipeline (shared) → target stage (`FOR UPDATE`, only when it belongs to the pipeline) → deal (`FOR UPDATE`) → `expectedVersion`. Only one stage is locked, so moves cannot wait on stages in opposite order.
- Check order after the lock: version (409 `VERSION_CONFLICT`) → archived deal (409 `DEAL_ARCHIVED`, proposed D66) → closed/open state (409 `DEAL_CLOSED` / `DEAL_NOT_CLOSED`) → stage in pipeline (400 `STAGE_NOT_IN_PIPELINE`; another workspace's stage is hidden by RLS and reports the same) → close fields → archived stage or pipeline (400 `STAGE_ARCHIVED`) → category.
- Open target: moves, places the deal last among the stage's open deals, appends `STAGE_CHANGED`, audits `deal.moved`. Moving to the current stage changes nothing (version unchanged). `closingAmount`/`lostReason` with an Open target: 400.
- Won/Lost target: closes; closing amount defaults to the amount (BR-SAL-016); Lost needs a 1–500 code point reason (line breaks kept, 400 `LOST_REASON_REQUIRED` when missing, 400 `INVALID_INPUT` when malformed); a reason with Won is 400. Appends `WON`/`LOST` with stage, category, probability, closing amount and reason snapshots; audits `deal.won`/`deal.lost` (reason recorded as `{changed: true}`, BR-AUD-003). Won also writes one `sales.deal-won` v1 outbox row `{dealId, stageHistorySequence}` in the same transaction, on every Won close (AC-SAL-030).
- Reopen: active Open stage only; clears close time, closing amount and reason; appends `REOPENED`; audits `deal.reopened`. Earlier history entries never change.
- Platform `outbox.add(tx, {type, version, payload, actorMembershipId})`: workspace from the transaction's tenant setting, correlation ID from the request ID, `PENDING`, `occurred_at`/`available_at` at statement time.

**Migrations.** `0019_outbox_and_deal_close.sql` (additive): `outbox_events` per Platform §7 with checks (type format, version ≥ 1, status, published-at coherence, payload an object of at most 16 KiB) and index `(status, available_at)`; deals checks `deals_close_fields` (close time ⇔ closing amount) and `deals_lost_reason_closed` (reason only when closed). Existing rows satisfy both (no closed deals before this chore except test fixtures, which set both). `0020_outbox_rls.sql`: RLS (fail closed) for `folio_app`; `UPDATE`, `DELETE`, `TRUNCATE` revoked from `folio_app`. The relay role, processed events and failures are M07-C01.

**UI.** Deal detail: Move…, Close… (open deals), Reopen… (closed deals); none on archived deals (D66). One `StageDialog` (move, close, reopen) with native radios, the closing amount pre-filled, the loss reason (required marker, counter) only for Lost; client validation with the shared contract rules before anything is sent; server field errors on fields; never optimistic. After a conflict the latest deal is shown and, if it no longer fits the dialog (e.g. reopened elsewhere), only the explanation and "Back to deal" remain. History shows "closed at …" and the reason. Header actions now wrap (no overflow at 320 px).

**Files.** API: `apps/api/src/platform/outbox.ts` (new), `platform/public.ts`, `sales/deals.ts`, `sales/deals-controller.ts`, `sales/types.ts`, `sales/public.ts` (`dealWonEvent`, `DealWonPayloadV1`), `app.ts` (strict DTO list). Contracts: `packages/contracts/src/sales.ts` (`moveDealInput`, `reopenDealInput`, `lostReason`, `closeFieldRules`). Database: `schema/platform.ts`, `schema/sales.ts`, migrations 0019, 0020 and snapshots, journal. Web: `features/sales/stage-dialog.tsx` (new), `deal-detail.tsx`, `api.ts`, `labels.ts`. OpenAPI: `modules/sales/paths.yaml`, `schemas.yaml`, `openapi.yaml`, `shared/responses.yaml`, regenerated `generated/openapi.json`, `docs/openapi.json`, `packages/api-client/src/generated/schema.ts`, `packages/contracts/openapi.d.ts`. Tests: `apps/api/tests/deal-moves.test.mjs` (new, 19 subtests), `deal-moves-browser.test.mjs` (new); `packages/database/tests/foundation.test.mjs` and `apps/api/tests/tenancy-permissions.test.mjs` inventories updated for the two migrations, the new table and the two routes (the assertions stay exact). Docs: `decisions.md` (D66 proposed), `progress.md`, `README.md`, this log.

**Tests (criteria).** `deal-moves.test.mjs`: AC-SAL-048 full sequence with snapshots, request IDs matching audit, probability change leaves snapshots; AC-SAL-025 reason bounds (empty, spaces, 501 code points incl. emoji, control characters; 500 accepted, CRLF normalized), audit hides the text, no outbox row for Lost; closing amount bounds and close fields refused for wrong targets; no-op same-stage move; placement last; AC-SAL-026/018 closed deal refuses move and amount, reopen clears fields and keeps earlier entries; AC-SAL-028; AC-SAL-021 other pipeline, other workspace, unknown stage, FK refusal for the app role; close-field DB checks; AC-SAL-044 archived stage (move, reopen, archived Won stage) and stage of an archived pipeline; AC-SAL-007/043 with API closes; AC-SAL-020 natural race (6 rounds) and deterministic race on the row lock (checked via `pg_locks`); AC-SAL-030 two outbox rows for win → reopen → lost → reopen → win, payloads, actors, correlation = `X-Request-Id` = history request ID; AC-SAL-049/031/AC-PLT-015 failures in history (move, won, lost, reopen) and a deferred commit-time failure after the outbox write leave deal, history, audit and outbox unchanged; outbox RLS (no context, other workspace), no update/delete, payload checks; AC-SAL-035 Rep/Manager scope and cross-tenant 404s; D66; AC-SAL-042 CSRF and Origin. Browser (TC-SAL-008, detail part): move by keyboard, close-as-lost validation (nothing sent until valid), reason with markup shown as text on detail and history, stale reopen, close as won (outbox row), reopen, archived deal without stage actions, Rep closes own deal, no overflow 320–1440 px with each dialog open.
- Proved the tests can fail: skipping the outbox write and the `DEAL_CLOSED` guard made 6 subtests fail (7 with the parent); source restored and rebuilt.

**Checks (2026-12-08).**
- `pnpm lint` exit 0; `pnpm typecheck` exit 0; `pnpm build` exit 0; `pnpm architecture:check` 2/2.
- `pnpm api:lint` valid; `pnpm api:check` exit 0 (bundle reproduced, inventory and schemas match the Nest document); `pnpm api:diff f882e5c` no breaking changes.
- `pnpm docs:check`: 63 documents, 93 requirements, 304 criteria, 77 test cases, no problems.
- `pnpm db:migrate` applied 0019 and 0020 locally; `drizzle-kit check` fine; `drizzle-kit generate` reports no schema drift.
- `node --test apps/api/tests/deal-moves.test.mjs` 20/20 (19 subtests); `node --test apps/api/tests/deal-moves-browser.test.mjs` 1/1; `tenancy-permissions.test.mjs` 8/8; `@folio/database` tests 4/4.
- `pnpm test` (final run): 225 API tests, 222 passed, 3 failed: `registration.test.mjs` (`docker pause` refused by the Docker daemon, "unable to freeze"; passes alone 4/4) and `duplicate-hints-browser.test.mjs` (a timing-dependent subtest; it failed again once alone in another subtest, then passed 10/10 twice). Neither file nor the code it covers changed in this chore; the previous full run (before the route-inventory fix) passed both. Recorded as pre-existing flakiness, not fixed here.
- Visual: screenshots inspected at 320 and 1440 px: move, close (Lost with reason), reopen dialogs, conflict state, closed-lost detail, history with reason, Rep's closed-won detail.

**Manual steps.**
1. As an Owner, open an open deal. Expected: Move…, Close…, Edit, Reassign…; no Reopen….
2. Move… → choose a stage → Move deal. Expected: "Deal moved to …"; History shows "Stage changed A → B · p %".
3. Close… → Lost, clear the reason, Close deal. Expected: "Enter a reason of up to 500 characters."; nothing saved. Add a reason, change the amount → "Deal closed as lost."; detail shows Closed, Closing amount, Loss reason; only Reopen… is offered.
4. Reopen… → choose an Open stage. Expected: "Deal reopened in …"; close fields gone; History keeps the Lost entry.
5. Close… → Won. Expected: "Deal closed as won."; one `outbox_events` row with type `sales.deal-won` and `PENDING`.
6. `POST …/deals/{id}/move` with a stale `expectedVersion`. Expected: 409 `VERSION_CONFLICT`, nothing written.
7. Archive a deal and open it. Expected: no Move/Close/Reopen; the API returns 409 `DEAL_ARCHIVED`.

**Security and performance.** Tenant: every statement in the workspace unit of work (RLS); visibility scope on the deal (404); target stage filtered by workspace and pipeline; composite FK backs it. Outbox: app role inserts only its workspace's rows and cannot change them; payload holds IDs only. CSRF/Origin tested. Each command is about 10 statements in one transaction; Won closes in one pipeline serialize briefly on the Won stage row (the placement lock); move p95 to be measured in M09 (target 300 ms). `nextSortOrder` filters by workspace, pipeline and stage to match the `deals_board` index.

**Interpretations (for owner review).**
1. D66 (proposed): archived deals do not move, close or reopen (409 `DEAL_ARCHIVED`). The Sales specification is amended only on acceptance.
2. Neighbour placement (`beforeDealId`/`afterDealId`, 409 `STALE_NEIGHBOUR`) is deferred to M05-C05 with reorder and rebalance (AC-SAL-022–024); C04 places a moved or reopened deal last. Adding the fields later is additive.
3. Moving an open deal to its own stage is a no-op (200, unchanged version), like unchanged values in `updateDeal`.
4. `closingAmount` with an Open target and `lostReason` with an Open or Won target are 400, rather than ignored.
5. The `deal-won` event contract lives in `sales/public.ts` (`dealWonEvent`, `DealWonPayloadV1`) until the worker consumes it in M07; `packages/events` stays empty.

**Not verified.** Board drag, keyboard board moves and the 50-move memory profile (M05-C05). The relay and consumer (M07). Screen readers and non-Chromium browsers.

Uncommitted: yes, every file above. Nothing committed or pushed.

Next proposed step: owner review of M05-C04 and D66; then M05-C05 (board, reorder and rebalance, keyboard board, concurrency tests).

### 2026-12-08 · M05-C04 · DONE

The owner approved M05-C04 ("start c05 but first commit and update status 04", 2026-12-08). D66 is recorded as accepted with it and applied to the Sales specification §G. The owner noticed the Deals board showing no deals while the list showed one: the board is still the M05-C01 frame (columns only, no `getBoard`), which looks like a real empty state; M05-C05 replaces it. Committed on `dev` with the owner's permission.

### 2026-12-08 · M05-C05 · REVIEW · Board, reorder and rebalance, keyboard board, concurrency tests

Baseline revision: `5e6831e`. Sources: Sales REQ-SAL-006, 012 (§E BR-SAL-018, 019; §F lock order; §G `getBoard`, `reorderDeal`, `moveDeal` neighbours; §J board interaction), WF-13, ui-ux interaction rules and performance and memory acceptance. Criteria: AC-SAL-022–024, 027, 034–038, 040, 042, 050.

**API (contract first).** `getBoard` GET `/pipelines/{pipelineId}/board` (`deals.read`; query `stageId`, `state` = `won`|`lost`, `cursor`, `limit` 1–100 default 50, `owner` = membership ID or `unassigned`) → `BoardResponse {pipelineId, columns[≤32]: {key, category, stageId|null, count, total (decimal string), deals[≤100], nextCursor}}`. `reorderDeal` POST `/deals/{dealId}/reorder` (`deals.update`, CSRF and Origin) `{expectedVersion, afterDealId?, beforeDealId?}` (at least one, different) → 200 `DealResponse`. `MoveDealInput` gains optional `afterDealId`/`beforeDealId`. Shared 409 `STALE_NEIGHBOUR` added. `pnpm api:diff 5e6831e`: no breaking changes (additive).

**Behaviour.**
- Board: one column per active Open stage in board order, one Won and one Lost column placed at the first active stage of that category and grouping all its stages (archived included); closed columns show deals closed in the last 30 days (`closed_at >= statement_timestamp() - 30 days`), newest first. Counts and totals cover every visible deal of the column, not only the page (open: amount; closed: closing amount); totals summed in SQL as `numeric(30,2)` text. Keyset cursors (`sort_order, id` / `closed_at, id`) bound to `{pipeline, column, owner}`; a cursor for another column or filter is 400. Visibility scope applies (Rep: own; Manager: team; Owner/Admin: all); `owner=unassigned` outside the all-scope returns empty columns. A `stageId` that is not an active Open stage of the pipeline is 400 `STAGE_NOT_IN_PIPELINE`.
- Reorder (BR-SAL-018): lock order pipeline (share) → the deal's stage (update) → deal (update); then version → `DEAL_ARCHIVED` → `DEAL_CLOSED` → stage changed since the first read (409 `VERSION_CONFLICT`). Neighbours must be visible, open, non-archived deals of the same stage, adjacent and in order, else 409 `STALE_NEIGHBOUR` (a hidden deal looks stale, so nothing leaks); the deal itself as a neighbour is 400. Midpoint of the gap; with no gap the stage is renumbered (`SORT_GAP` 1024) in the same transaction (BR-SAL-019), and each renumbered row is written only if it is still an open deal of that stage when its lock is granted. No history, no audit; version + 1.
- Move with neighbours: same stage → acts as reorder; another Open stage → placed between the neighbours; neighbours with a Won/Lost target → 400. Move, reorder and reopen are retried on deadlock (`retrySafe`).
- Every placement in a stage (create, move, reopen, reorder, restore) holds that stage's row lock, so positions stay distinct. Restore now also locks the stage and puts an open deal last.

**UI.** Deals `?view=board` (lazy `next/dynamic` chunk): pipeline picker, owner filter (not for Reps), columns with name, count, win probability and total in the workspace currency (tabular numbers); grouped Won/Lost columns list their stages. Cards: title link, amount (closing amount when closed), owner, expected close or closed date, archived-stage badge. Moves: native drag and drop with a drop marker; grip button with arrow keys (Up/Down within the stage, Left/Right to the adjacent Open stage), focus stays on the moved card; card menu "Move to …", "Close as won…", "Close as lost…", "Reopen…". A drop on Won/Lost opens the close dialog (outcome preselected), never closes directly. Optimistic moves with rollback; on 409 the board shows "This deal changed. The board was refreshed." and refetches. Every outcome is announced in a polite live region. Empty Open column: "No deals in this stage" + "New deal" (form opens in that stage). "Show more (n)" per column; a refetch keeps as many cards as were shown, and a refetch in flight during "Show more" is cancelled and repeated so the page is not dropped. The board scrolls sideways inside its own focusable region.

**Files.** API: `sales/deals.ts` (`board`, `reorder`, `positionIn`, `reposition`, neighbours in `move`, stage lock in `restore`), `sales/controller.ts` (board route), `sales/deals-controller.ts` (reorder route), `sales/types.ts`, `app.ts` (strict DTO list). Contracts: `packages/contracts/src/sales.ts` (`reorderDealInput`, neighbours, `boardQuery`, `boardPage`). Web: `features/sales/board-view.tsx` (new), `deals-board.tsx`, `queries.ts` (`useBoard`, `useBoardMore`, `useBoardMove`, `applyMove`), `api.ts`, `stage-dialog.tsx` (`initialStageId`), `deal-form.tsx` (`defaultStageId`). OpenAPI: `modules/sales/paths.yaml`, `schemas.yaml`, `openapi.yaml`, `shared/responses.yaml`, regenerated `generated/openapi.json`, `docs/openapi.json`, `packages/api-client/src/generated/schema.ts`, `packages/contracts/openapi.d.ts`. Tests: `apps/api/tests/board.test.mjs` (new, 15 subtests), `board-browser.test.mjs` (new), `tenancy-permissions.test.mjs` (two routes in the inventory), `stack.mjs` (`adminSession` for a second connection). Docs: `progress.md`, `README.md`, this log. No migration (the `deals_board` index from M05-C02 serves the board queries).

**Tests (criteria).** `board.test.mjs`: board structure and empty totals; AC-SAL-027 counts and totals across pages per scope (Rep, Manager, Owner, owner filter, unassigned), paging with cursors and cursor misuse; AC-SAL-019/050 closed columns (30-day window, grouping incl. archived stages, closing amounts); query validation and 404s (other workspace, archived or unknown pipeline); reorder placement with no history or audit; move with neighbours; AC-SAL-022 stale, hidden, closed, archived and self neighbours; rebalance when no gap; restore placement; AC-SAL-023 50 concurrent reorders with forced rebalances, and 30 concurrent reorders into the same gap; a deterministic race (row lock held via a second connection, wait checked in `pg_locks`) proving a rebalance never renumbers a deal that left the stage; AC-SAL-024 20 clients moving, reordering and configuring stages for 60 s (only 200/409, no deadlock error, distinct positions, all 40 deals kept); AC-SAL-034 history of 120 entries paged; AC-SAL-035 scope and AC-SAL-042 CSRF/Origin on reorder. Browser (TC-SAL-008, board part): columns, counts, totals, probabilities; AC-SAL-037 keyboard reorder and stage move announced, focus kept, edge announced; pointer drag between columns; drop on Won opens the close dialog (cancel writes nothing; confirm via the menu closes); "Move to" menu; AC-SAL-036 stale move rolled back with the message, then the same move succeeds; AC-SAL-039 title with markup shown as text; AC-SAL-038 board region scrolls, page never overflows 320–1440 px; AC-SAL-040 empty column "New deal" preselects the stage; "Show more" to 52 cards; Rep sees no owner filter; 50-move memory profile.
- Proved the tests can fail: removing the stage lock in `reorder` failed both AC-SAL-023 subtests (duplicate positions such as `1025,1025,1026,1026,1026`); removing the stage predicate from the rebalance UPDATE failed the deterministic race subtest. Both mutations were first missed by the original suite, which is why the same-gap and deterministic subtests were added. Source restored byte-identical (`cmp`) and rebuilt.
- The browser test found two defects, fixed here: a board refetch after "Show more" dropped the extra cards (positions announced "of 50" instead of "of 52"), and every Open column listed all Open stages under "Stages:" (meant for grouped Won/Lost columns only; now asserted absent).

**Memory (ui-ux performance and memory acceptance).** 50 consecutive keyboard moves on a 52-card column, sampled through CDP after forced GC: after 10 moves 1,545 DOM nodes, 573 listeners, 10.8 MB heap; after 50 moves 1,545 nodes, 573 listeners, 10.9 MB (an earlier run: 1,554 / 573 / 10.8 → 1,554 / 573 / 10.9–11.0). No sustained growth; the test asserts ≤ 10 % growth in nodes and listeners and ≤ 25 % in heap between the two samples. Two samples are a trend check, not a proof of no leaks.

**Checks (2026-12-08).**
- `pnpm lint` exit 0 (379 files); `pnpm typecheck` exit 0; `pnpm build` exit 0; `pnpm architecture:check` 2/2.
- `pnpm api:lint` valid; `pnpm api:check` exit 0; `pnpm api:diff 5e6831e` no breaking changes; legacy `pnpm openapi` regenerated.
- `pnpm docs:check`: 63 documents, 93 requirements, 304 criteria, 77 test cases, no problems.
- `node --test apps/api/tests/board.test.mjs` 16/16 (15 subtests, AC-SAL-024 at the full 60 s); `node --test apps/api/tests/board-browser.test.mjs` 1/1, three consecutive passes.
- `pnpm test`: database 4/4; API 242 tests, 241 passed, 1 failed: `tenancy-browser.test.mjs` TC-TEN-009 saw Next.js route prefetches (`?_rsc=`) for the previous workspace's sidebar links right after a switch. It passed 3/3 run alone; neither the file nor the shell changed in this chore. Recorded as pre-existing timing sensitivity, not fixed here.
- Visual: screenshots inspected at 1440 px (board, close dialog from a drop, conflict message, Rep view) and 320 px (board scrolling inside its region, no page overflow).

**Manual steps.**
1. Deals → Board. Expected: one column per Open stage, then Won and Lost; each with count, probability and total.
2. Focus a card's grip, press ↓, then →. Expected: the card moves down, then into the next stage; a screen reader hears "… moved to …, position n of m"; focus stays on the card.
3. Drag a card to another Open column. Expected: drop marker, card placed there; reload keeps the order.
4. Drag a card onto Won. Expected: the close dialog with Won chosen; Cancel leaves the card in place.
5. In another tab change the deal, then move it on the board. Expected: the card returns, "This deal changed. The board was refreshed."
6. Narrow the window to 320 px. Expected: the board scrolls sideways inside itself; the page does not.
7. `POST …/deals/{id}/reorder` with a neighbour from another stage. Expected: 409 `STALE_NEIGHBOUR`, nothing written.

**Security and performance.** Every board and reorder statement runs in the workspace unit of work (RLS) with the visibility scope; hidden neighbours report `STALE_NEIGHBOUR` like moved ones. Board: one query per column page plus one count/total aggregate, bounded by 32 columns × 100 cards; keyset paging on the `deals_board` index. A reorder locks one stage row, so reorders in one stage serialize briefly; a rebalance touches every open deal of the stage (bounded by the stage's size). p95 not measured (M09).

**Interpretations (for owner review).**
1. Closed columns are paged with `state=won|lost`; the specification names only `stageId` for column paging.
2. Closed-column totals sum closing amounts (the amount the deal closed at), open columns sum amounts.
3. Restore now places an open deal last in its stage under the stage lock (it kept its old position before, which could collide after rebalances).
4. A same-stage move with neighbours acts as a reorder (no history), consistent with BR-SAL-018.
5. A keyboard move pressed while the previous one is still saving is not queued; it announces "Still saving the last move. Try again in a moment."
6. The memory thresholds in the browser test (10 % nodes and listeners, 25 % heap between move 10 and move 50) are test heuristics, not requirements.

**Not verified.** Screen readers and non-Chromium browsers; touch drag (native HTML5 drag and drop has no touch support, the card menu is the touch path); board p95 under load (M09).

Uncommitted: yes, every file above. Nothing committed or pushed.

Next proposed step: owner review of M05-C05; then M06-C01 (activities and quick log).

### 2026-12-08 · M02 auth UI refinement (owner request, D67) · REVIEW

Summary: the sign-in, registration, forgot-password, reset-password, verification and entry screens now share one layout (`AuthLayout` → `AuthBrandPanel` + `AuthFormContainer`) and shared form parts, with standard terms, the backend password rule on screen, blur validation, outcome views, rate-limit and reference messages, and a duplicate-submit guard. No API, OpenAPI, contract, schema, migration or security-behaviour change. Baseline `8e0c917`.

Files changed.
- Created: `apps/web/components/shared/password-input.tsx` (toggle moved out of FormField), `components/shared/submit-button.tsx`, `features/auth/auth-status-view.tsx`, `features/auth/field-check.ts`, `features/auth/password-requirements.tsx`, `apps/api/tests/auth-ui-browser.test.mjs`.
- Updated: `apps/web/app/{page,login/page,register/page,forgot-password/page,reset-password/page,verify/page}.tsx`, `components/shared/form-field.tsx` (`labelAction`, hint as node), `features/auth/{auth-layout.tsx,split-screen.css,mutation.ts,transport.ts}`, `app/design-system.css` (`--form-width` 26rem, `--text-heading` 28–32 px, label row, icon toggle, spinner), `apps/web/DESIGN.md`, `docs/ui-ux.md`, `docs/decisions.md` (D67 proposed); tests `apps/api/tests/{auth-layout.mjs,sessions.mjs,registration.test.mjs}`, `tests/workspace.test.mjs`.
- Test edits are copy and layout values only, same strength: "Login" → "Sign in", "Register" and "Create an account" → "Create account", "Confirm Password" → "Confirm password", entry heading "Folio CRM" → "Welcome to Folio CRM", brand panel 43.6 % / 41 % → 40 %. `checkAuthLayout` gained assertions (panel visible only from 768 px, compact logo below it, form ≤ 416 px, heading 28–32 px).

Migrations: none.

Checks (2026-12-08).
- `pnpm lint` exit 0 (385 files); `pnpm typecheck` exit 0; `pnpm build` exit 0; `pnpm architecture:check` 2/2; `pnpm docs:check` no problems (63 documents).
- `node --test apps/api/tests/auth-ui-browser.test.mjs` 7/7 subtests (sign-in label row, tab order, focus ring, autofill attributes; blur validation; password requirement counted in characters incl. 12 emoji and 129 characters; independent toggles; one request despite a resubmit while in flight, double click and Enter; focus on outcome heading; 429 with Retry-After 840 s / 12 s / none; 401 and 429 without reference; 503 with reference; enumeration-safe recovery copy; incomplete and unusable links; 320/375 px logo above form, no overflow).
- `node --test apps/api/tests/registration.test.mjs` 4/4 (registration, verification, sessions, recovery journeys against the real API); `tenancy-browser.test.mjs` and `tenancy-members-browser.test.mjs` 2/2 (onboarding, workspaces and invitations on the shared layout); `node --test tests/workspace.test.mjs` 4/4.
- `pnpm test`: 250 tests, 249 passed, 1 failed (`tests/workspace.test.mjs` home page heading, the copy change above); fixed and re-run 4/4. The full suite was not re-run after that fix.
- Mutation check: removing the in-flight guard in `useAccountMutation` made the duplicate-submit subtest fail (2 requests instead of 1); restored byte-identical (`cmp`) and rebuilt. The first two versions of that subtest did not catch the mutation and were strengthened.
- Defect found and fixed during testing: the sign-in password blur check (non-empty only) re-ran right after a submit click and cleared the stricter submit-time error; it now uses the contract's rule.
- Visual: screenshots inspected at 1440 px (sign in, registration with met requirement, forgot-password service error, unusable reset link, onboarding), 768 px (registration) and 320/375 px (sign in, registration, forgot password, onboarding).

Manual test steps.
1. Open `/login` at 1440 px. Expected: navy panel on the left (40 %), "Sign in" heading, "Forgot password?" at the end of the Password label row, "New to Folio CRM? Create account" under a divider.
2. Tab from Email. Expected: Forgot password? → Password → Show password → Sign in → Create account, each with a visible blue outline.
3. Type "x" in Email and tab away. Expected: "Enter a valid email address." under the field; it clears as you fix it.
4. On `/register`, type a password. Expected: "Use 12 to 128 characters." turns green with a tick at 12 characters.
5. Narrow to 375 px. Expected: no navy panel, the logo above the heading, no sideways scroll.
6. Request a reset for any address. Expected: "Check your inbox" with the same message whether or not the account exists; focus on the heading.
7. Open a used reset link and submit. Expected: "This reset link can't be used" and "Request a new link".

Security and performance notes: account-enumeration wording unchanged (credentials, registration conflict, recovery); request references are shown only for unavailable, forbidden and unknown errors; `Retry-After` is read from the existing 429 response. The duplicate-submit guard only blocks a client resubmit while a request is in flight. No new dependency.

Identified weaknesses not fixed here (owner decision or a later chore):
- W-A1: a background session check (tab becomes visible) on `/login` unmounts the form and loses typed input. Session logic, left unchanged.
- W-A2: "Create account" from `/login#invitation=…` does not carry the invitation through registration; the invitee must reopen the email link after verifying.
- W-A3: the pending submit button is `disabled`, so a mouse user's focus leaves it while pending (existing pattern; tests rely on `isDisabled`).
- W-A4: the reset form has no hidden username field, so some password managers cannot link the new password to the account.
- W-A5: the brief's colours (`#0D1D35`, `#1454DB`, `#E2E8F0`, `#64748B`) were not adopted; the approved tokens are kept for contrast (D67 §3).

Not verified: screen readers, Safari and Firefox, real password-manager extensions (only the attributes are tested), touch devices, browser zoom beyond the default root size.

Uncommitted: yes, every file above, plus the owner's earlier uncommitted edit to `docs/progress.md` (untouched). Nothing committed or pushed.

Next proposed step: owner review of this refinement and D67; then M06-C01 as planned.

Approval: owner approved the refinement and accepted D67 on 2026-12-08; committed at the owner's request.

### 2026-12-08 · M02/M03 verification, post-login and onboarding refinement (owner request, D68) · REVIEW

Summary: the registration outcome is now a "Check your email" view (recipient, resend behind a 60 s client pause, spam guidance, address correction); verification has distinct confirmation, success and unusable-link views; /login sends a signed-in user straight to the invitation or workspace entry; onboarding gains a step indicator, calling codes, an offered (not pre-filled) currency and shared pending/error/success states. Web only: no API, OpenAPI, contract, schema, migration or business-rule change. Four items that need an API or rule change are proposals P-1 to P-4 in D68. Baseline `17711d2`.

Files changed.
- Created: `apps/web/features/auth/verification-pending.tsx`.
- Updated: `apps/web/app/{register,verify,login}/page.tsx`, `features/auth/{auth-status-view.tsx (help slot),split-screen.css}`, `features/tenancy/{onboarding.tsx,options.ts,workspace-entry.tsx}`, `docs/decisions.md` (D68 proposed), `docs/ui-ux.md` (§4 note).
- Tests: `apps/api/tests/{auth-ui-browser.test.mjs,registration.test.mjs,sessions.mjs,tenancy-browser.test.mjs,tenancy-members-browser.test.mjs}`.
- Test changes, same or greater strength: copy ("Check your inbox" → "Check your email" for registration only, "Verify email" → "Verify email address", "Return to registration" → "Get a new link"); the session test's refresh race and cross-tab sign-out now run on onboarding, where sign-in lands, instead of the removed "signed in" page; invitation and workspace tests assert the redirect instead of clicking the removed link. Added: the token is not consumed by opening the link (DB check); waiting page (long address, 60 s pause stepped with Playwright's clock, identical resend body, 429 Retry-After, 409, change address); confirmation, unusable and temporary-failure verify states; onboarding suggestions, step indicator and calling code.
- Test race fixed: `tenancy-browser` AC-TEN-010 now waits for network idle before it starts counting requests. The page's own link prefetches, issued before the switch, were sometimes counted as "after switching". Baseline passed 3/3; this change failed 1/3 then 0/3 before the fix (timing only: no app-shell code changed); 4/4 after. The assertion itself is unchanged. **Owner to confirm this test change.**

Migrations: none.

Checks (2026-12-08).
- `pnpm lint` exit 0 (386 files); `pnpm typecheck` 9/9 tasks; `pnpm build` 6/6; `pnpm architecture:check` 2/2; `pnpm docs:check` no problems (63 documents).
- `node --test apps/api/tests/auth-ui-browser.test.mjs` 10/10 subtests; `registration.test.mjs` 4/4 (registration, verification, sessions, recovery against the real API); `tenancy-members-browser.test.mjs` pass; `tenancy-browser.test.mjs` pass 3/3 after the race fix, again after the last CSS change.
- `pnpm test`: 252 tests, 248 passed, 4 failed: `board.test.mjs` AC-SAL-023 and AC-SAL-024 (503 under concurrent load) with their parent, and `contacts-browser.test.mjs` (duplicate-hint link timeout). None touch changed code; rerun alone: board 16/16, contacts 1/1. The full suite was not re-run green.
- Visual: screenshots at 1440 px (check email with a 73-character address, verify confirmation, unusable link, onboarding) and 375 px (onboarding; a wrapped step connector was found and fixed).

Manual test steps.
1. Register at `/register`. Expected: "Check your email" with your address in bold, "Resend verification email" disabled with a countdown from 60 s, spam guidance, "Use a different email address", "Back to sign in".
2. After 60 s press Resend. Expected: "We sent a new link…" and a second email in Mailpit.
3. Press "Use a different email address". Expected: the form, name and password kept, Email empty and focused.
4. Open the email link. Expected: "Verify your email address"; nothing verified until you press "Verify email address"; then "Email verified" and "Sign in".
5. Open the same link again and verify. Expected: "This verification link can't be used" with "Sign in" and "Get a new link".
6. Sign in with no workspace. Expected: straight to onboarding with "Account verified → Workspace setup"; phone country from your browser locale with its calling code; currency empty with "Use XXX" when a region is known.
7. Create a workspace. Expected: "Creating workspace…", then "Workspace created. Opening …" and the workspace. With several workspaces, sign-in lands on "Choose a workspace".

Security and performance notes: the verification token is still spent only by the explicit POST; invalid, expired and used links still share one response. Resend uses the existing endpoint and its server limit; the 60 s pause is client courtesy. The password stays in page memory while the waiting view is open. Redirects are navigation only; each target page and API call authorizes on the server. The phone-number library loads only with onboarding (calling codes are added there, not in `options.ts`, which tenancy's public interface re-exports).

Open items and weaknesses.
- D68 P-1 to P-4 (owner): unverified-login message (recommend no), email-only resend with a per-account limit, pending-invitations read, last-used workspace.
- W-V1: resend does not survive a page reload (needs P-2); the restart is to register again with the same details.
- W-V2: correcting the address leaves the earlier unverified account holding that address (SEC-02, open).
- W-V3: locale suggestions use language settings, not location; a Dhaka user with "en-US" still gets United States and USD suggested (now visibly marked as a suggestion; currency never pre-filled).
- W-V4: the waiting page's Resend is a secondary button, not primary as in the brief's mock: the main action happens in the inbox, and a disabled primary button for 60 s reads as broken. Design deviation for owner review.
- W-V5: unverified sign-in still shows the generic credential error (AC-IDN-004).
- Not verified: screen readers, Safari and Firefox, real mail clients' spam handling, touch devices.

Uncommitted: yes, every file above, plus the owner's earlier uncommitted edit to `docs/progress.md` (untouched). Nothing committed or pushed.

Next proposed step: owner review of this refinement, D68 and the AC-TEN-010 test-race fix; decide P-1 to P-4.

### 2026-12-09 · D68 R-1 session loading on sign in and sign out (owner request, review finding) · REVIEW

Summary: /login no longer shows "Checking session…" and skeleton bars. The form renders at once; the session check behind it only navigates a signed-in user on or shows `ErrorState` (reference, retry) beside the form; quiet re-checks (tab return, other tab) never clear typed input. Sign in keeps one pending button until the next page; sign out shows "Signing out…" with the page inert until /login, and a failed sign out is now visible (it was screen-reader only) with reference and retry. After sign in the workspace renders without a second check screen; after sign out /login asks nothing. Concurrent checks share one request; an epoch discards checks overtaken by sign in, sign out or a cross-tab change; a data request that finds the session ended sends every tab to sign in. Server-first session resolution is recorded as a future improvement (D68 R-1). Before this work the D68 refinement was committed at the owner's request (`f19f40b`, `bd25c83`).

Files changed.
- Created: `apps/api/tests/session-loading-browser.test.mjs`.
- Updated: `apps/web/features/auth/{session.ts,public.ts}`, `apps/web/app/login/page.tsx`, `apps/web/features/tenancy/{session.tsx,api.ts,app-shell.tsx,workspace-entry.tsx,invitation-accept.tsx}`, `apps/web/features/customers/contacts-list.tsx`, `apps/web/features/leads/convert-dialog.tsx`, `apps/web/app/{workspaces,onboarding,reset-password}/page.tsx`, `docs/decisions.md` (D68 R-1), `docs/ui-ux.md` (§4 note and the owner's "Loading indicator text standards"), `docs/progress.md`, `docs/README.md`.
- No existing test changed. Existing tests never asserted the removed "Checking session…", skeleton or "Opening your…" states.

Migrations: none. API contract: unchanged (no YAML, bundle or generated client change).

Checks (2026-12-09).
- `pnpm lint` exit 0 (387 files, after replacing `innerText` with `textContent` in the new test); `pnpm typecheck` 9/9 tasks; `pnpm architecture:check` 2/2 pass; `pnpm build` 6/6 tasks.
- `node --test apps/api/tests/session-loading-browser.test.mjs` 11/11 subtests (12 with the parent), real API, PostgreSQL, Redis and Chromium: signed-out visit with `/auth/me` held (form shown, typed input kept, no skeleton or "Checking session" observed); 503 check (ErrorState, "Reference: req-session-503", retry); network failure (connection message, no reference); slow sign in (pending disabled button, second Enter sends no second request, spinner not animated under reduced motion); failed sign out (visible alert with reference, page not inert, retry signs out); slow sign out ("Signing out…", page inert, no `/auth/me` on /login after); check in flight during sign out; back navigation after sign out; session ended on the server then a data request (lands on sign in); second user in the same tab (no previous workspace shown, previous workspace API not 200); cross-tab sign out keeps a typed draft, cross-tab sign in sends the other tab on.
- Regression: `auth-ui-browser.test.mjs` 10/10; `registration.test.mjs` 4/4 (includes sessions and the cross-tab refresh race); `tenancy-browser.test.mjs` pass; `tenancy-members-browser.test.mjs` pass.
- After applying the loading text standard: `pnpm lint` exit 0, `pnpm typecheck` 9/9, `pnpm docs:check` no problems, `pnpm build` 6/6; `session-loading-browser` 12/12, `tenancy-members-browser` (invitation acceptance) pass, `tenancy-browser` pass. `auth-ui-browser` and `registration` were not re-run after this last step (files they cover did not change).
- Mutation check: removing the epoch guard (restore always stores and returns its answer) still passed 12/12. The shared Web Lock already runs a check started before sign out ahead of it, and sign out then stores "signed out", so the browser cannot observe the race. The guard is defence in depth for callers that keep waiting across a sign out; it is not proven by a failing test.
- Visual (1440 px screenshots): sign-in form with a check pending, check failure ErrorState above the form, "Signing in…", "Signing out…" status over the shell, failed sign out alert (first version spanned the viewport; fixed to content width, not re-screenshotted).

Manual test steps.
1. Signed out, open `/login` (DevTools, Slow 4G). Expected: the form at once, no grey bars or "Checking session"; type an email, it stays.
2. Sign in. Expected: "Signing in…" on the button until the workspace (or workspace choice, or onboarding) appears; no "Checking session" screen in between.
3. Account menu, Sign out. Expected: "Signing out…" bottom right, page not clickable, then the sign-in form with no loading state.
4. With the API stopped, open `/login`. Expected: the form plus "The service is temporarily unavailable" or "Check your connection" with Try again.
5. Two tabs on `/login`; type in tab B; sign in in tab A. Expected: tab B goes to the workspace. Sign out in tab A while tab B is on `/login` with a draft: the draft stays.
6. Signed in, block `/api/v1/auth/logout` in DevTools and sign out. Expected: "Could not sign out. Try again." with a reference and Try again; the page still works.

Security and performance notes: no change to cookies, CSRF, session endpoints or authorization. The identity kept in memory is navigation state only; every API call is still authorized and it is cleared on sign out, on any announced change and on an expired session. Sign out no longer clears the query cache before navigation; it cancels queries, makes the page inert and clears the cache when the gate unmounts. Fewer `/auth/me` calls: none on /login after sign out, none blocking the workspace after sign in, shared among concurrent callers.

Open items and weaknesses.
- W-S1: a signed-in user opening `/login` in a new tab sees the form for one request before being sent on. Only server-first resolution removes it (future improvement, D68 R-1).
- W-S2: the epoch guard is not proven by a failing test (see mutation check); request sharing is not asserted directly.
- Owner loading text standard (added mid-chore): workspace entry and the invitation page no longer show routine loading text (announced only, skeleton shown).
- Owner follow-up (same day): the last two routine loading texts are gone. Lead conversion shows a skeleton of the "Also create a deal" row while pipelines load (announced "Loading pipelines…"). The contacts company filter shows the picked name at once; only a pasted URL (ID only) shows a control-height skeleton until the name loads (announced), instead of a picker reading "Loading…". "Loading…" on "Show more" buttons is progress for a user action and conforms. Checks: `pnpm lint` exit 0, `pnpm typecheck` 9/9, `pnpm build` 6/6, `contacts-browser.test.mjs` pass (picks the filter, then reloads the pasted URL and waits for the name), `lead-conversion-browser.test.mjs` pass. Not visually inspected: neither skeleton was screenshotted.
- W-S3: when pipelines fail to load, lead conversion still says "No pipeline has an open stage yet" (pre-existing; not a loading text). Proposed follow-up.
- Not verified: mobile-width screenshots of the new states (the auth layout itself is checked at 320 px by the existing session test), screen readers, Safari and Firefox.

Uncommitted: yes, every file above. Nothing committed or pushed. The owner's earlier edit to `docs/progress.md` (M05 rows) is untouched.

Next proposed step: owner review of D68 together with R-1.


### 2026-12-09 · D69 code comment standard and cleanup (owner request) · REVIEW

Comment-only cleanup of the codebase plus a commenting standard for future work. No code, contract, schema, test assertion or behaviour change.

**Standard.** `docs/engineering-standards.md` § Code comments (new), a summary bullet in `CLAUDE.md` Conventions, decision D69 (table row and section) in `docs/decisions.md`, D69 noted in `docs/progress.md`.

**Cleanup.** About 480 production comment lines in `apps/api/src`, `apps/web`, `packages` and `scripts`, plus three CSS comments: removed chore and milestone IDs, requirement, criterion and workflow lists, decision and review finding IDs, specification section pointers and schema or document paths; rewrote stale notes ("conversion arrives in M05-C03", "Deals (M05) … arrive", "relay arrives in M07") in the present tense; replaced comments that were bare ID lists with a short statement of the rule; rewrapped touched paragraphs to 120 columns. `BR-*` IDs stay where a check enforces a specified rule. In `apps/api/tests`, 40 milestone references removed; `TC-*`, `AC-*`, `BR-*` and decision IDs kept (testing.md traceability).

**Preserved on purpose.** Lock-order, RLS, tenancy and enumeration-safety explanations, race and retry notes, accessibility rationale, `biome-ignore` directives with reasons, the Swagger-mirror notes that point to the YAML source of truth.

**Not edited.** Hand-written SQL migrations (applied history) and `infrastructure/staging/README.md` (documentation, not code). After owner approval, comments in `.github/workflows/ci.yml` and `infrastructure/` (Dockerfile, Caddyfile, Compose, cloud-init, shell scripts, smoke test, env example) were cleaned the same way; comment lines only. Untracked test files from concurrent work were not touched.

**Commands.** `pnpm lint` exit 0 (397 files); `pnpm typecheck` exit 0 (9 tasks); `pnpm architecture:check` exit 0 (2 pass); `pnpm docs:check` exit 0 (63 documents, no problems); `pnpm build` exit 0; `pnpm api:check` exit 0 (bundle reproduced, baseline matches); `pnpm test` exit 1: 270 of 272 pass. Failing: `registration.test.mjs` (web server `ERR_CONNECTION_REFUSED`) and `tenancy-browser.test.mjs` (an RSC request for the previous workspace after a switch); both reproduce alone. Not investigated further at the owner's request: another session was changing the web app's code (loading states, `Button` pending state, session gate) during this run, and the comment changes do not alter compiled behaviour.

**Manual check.** `git diff` on any file in the change shows only comment lines changed by this work; non-comment lines in `apps/web` belong to the concurrent session.

**Next.** Owner review of D69.

### 2026-12-09 · D70 loading-state architecture (owner request) · REVIEW

Summary: one loading-state architecture across the web app, with five categories each owned by one place: the session gate, route `loading.tsx`, component skeletons, `Button pending` and silent background refresh. Real-browser probes before the change found that following a link gave no feedback, and that a failed background refetch replaced valid data with an error (a lead vanished after a successful status change). Both are fixed and covered by a new browser test, alongside these fixes: loading regions now announce to screen readers; every action button has the same pending state; offline loads fail visibly; the conversion dialog no longer shows "no pipelines" when pipelines failed to load (W-S3); and the old workspace's navigation is inert during a switch. Auth loading was already done in D68 R-1 and is unchanged.

Files changed.
- Created: `apps/web/components/ui/spinner.tsx`, `apps/web/components/shared/{loading-status,page-skeleton}.tsx`, `apps/web/app/w/[workspaceId]/loading.tsx` and `{companies,contacts,leads,deals,settings}/loading.tsx`, `apps/api/tests/loading-states-browser.test.mjs`.
- Updated (web): `components/ui/button.tsx` (`pending`, `pendingLabel`), `components/shared/{error-state.tsx (RefreshFailure),confirm-dialog.tsx}`, `features/tenancy/{api.ts (failureScope, failureReference),public.ts,session.tsx (networkMode, Spinner),app-shell.tsx (inert switch, refresh notice),workspace-switcher.tsx,workspace-entry.tsx,workspace-home.tsx,general-settings.tsx,members-settings.tsx,invitations-section.tsx,teams-settings.tsx}`, `features/customers/{companies-list,contacts-list,company-detail,contact-detail,company-contacts,company-actions,contact-actions,reassign-dialog}.tsx`, `features/leads/{leads-list,lead-detail,lead-actions,convert-dialog}.tsx`, `features/sales/{deals-list,deal-detail,deals-board,board-view,pipeline-settings}.tsx`.
- Updated (docs): `docs/ui-ux.md` (§10 "Loading state and async UI", §4 foundations list), `docs/architecture.md` ("Web client: loading and asynchronous state"), `AGENTS.md` (one frontend rule), `docs/decisions.md` (D70), `docs/progress.md`, `docs/README.md`.
- Not registered as a `docs/prompt.md` chore line: like D67 and D68 it is a cross-cutting refinement with no specification criteria of its own; tracked as D70 under "Non-chore work also under review".

Migrations: none. API contract: unchanged (no YAML, bundle or generated client change). No new dependency.

Checks (2026-12-09, final build).
- `pnpm lint` exit 0 (397 files); `pnpm typecheck` 9/9 tasks; `pnpm architecture:check` 2/2 pass; `pnpm docs:check` no problems; `pnpm build` 6/6 tasks.
- `node --test apps/api/tests/loading-states-browser.test.mjs` 11/11, real API, PostgreSQL, Redis and Chromium, production build. It covers:
  - a cold list load: busy skeleton, never the empty state, layout shift under 0.1;
  - a first load failing with 503: reference shown, retry recovers;
  - section-to-section and list-to-detail navigation with the route payload held: page skeleton at once, the old page replaced, sidebar and header the same DOM elements;
  - back and forward: cached pages, no empty state;
  - settings tabs: the same element across tab navigation;
  - a pending action: disabled at once, one request for repeated submits, typed reason kept, recovery on 503, spinner still under reduced motion and turning without it;
  - a background refresh failing with 503 on the detail and on the list: data kept, `RefreshFailure` with reference, retry; no sideways scroll at 320 px;
  - a refresh answered 404: data dropped, "Lead not found";
  - a pipelines load failing with 503: an error, not "no pipelines"; offline, retry shows "Check your connection"; online, it recovers;
  - the drawer at 375 px: route skeleton, no sideways scroll.
- Stability: loading-states passed 10/10 twice before the offline subtest was added, then 11/11 twice after it, and once in the final run.
- Mutation checks:
  - Restoring the old `isError`-first branch on lead detail made subtest 7 (refresh failure) fail.
  - Setting queries back to `networkMode: "online"` made subtest 9 fail; subtest 10 then failed as a cascade because the dialog stayed open.
  - Both were restored and the build re-run.
- Regression on the final build: `session-loading-browser` 12/12, `auth-ui-browser` 10/10, `duplicate-hints-browser` 10/10, `registration` 4/4, and `leads`, `companies`, `contacts`, `deals`, `board`, `deal-moves`, `pipelines`, `lead-conversion`, `tenancy` and `tenancy-members` browser tests each pass.
- AC-TEN-010 (`tenancy-browser`): with the route boundaries added, the test failed because a hover prefetch of the old workspace's route code fired as the switcher menu closed over the sidebar. Moving the `loading.tsx` files aside made it pass (2/2), which isolates the cause. The fix is in code, not the test: the old workspace's navigation is inert during the switch transition. After the fix it passed 2/2, then failed once in a full sequence with no details captured, then passed 6 consecutive runs plus the final run. The assertion was not changed.
- Baseline probe, before the change (production build, route payload delayed 1.5 s): 400 ms after the "Deals" click the URL and the old page were unchanged with no busy state; navigation took 1.6 s. After a successful status change, a 503 on the refetch replaced the whole lead page with an error.
- Visual (screenshots, Chromium): the route skeleton at 1440 and 375 px; the list skeleton; the pending "Disqualifying…" with the reason kept; the refresh warning over kept data at 320 and 1440 px. All match the shell and spacing.

Manual test steps.
1. DevTools "Slow 4G". From Leads, click Deals in the sidebar. Expected: the sidebar and header stay; the page area shows grey blocks at once, then the Deals page.
2. Open a lead, block `GET …/leads/<id>` in DevTools (request blocking), click a status step. Expected: the status changes; a yellow "Could not refresh. Showing what was loaded earlier." with Try again above the lead; the lead stays. Unblock and press Try again: the notice goes.
3. Settings → General: wait 30 s, block `GET /api/v1/workspaces/<id>`, then open Members and come back to General (the stale settings refetch on return). Expected: the form with the workspace shown and a "Could not refresh" notice, not an error in place of the form. Not run as a test; the same rule is browser-tested on lead detail and the leads list.
4. Any dialog action (for example Reassign…): click Save twice quickly. Expected: one "Reassigning…" with a spinner, one request.
5. Open a Qualified lead, block `…/pipelines`, reload, open Convert…. Expected: an error with Try again in the Deal section, not "No pipeline has an open stage yet".
6. Switch workspace from the switcher. Expected: the old navigation cannot be clicked during the switch; no old-workspace content appears.
7. OS reduced motion on: spinners do not turn.

Security and performance notes: no change to authentication, cookies, CSRF, contracts, authorization or tenancy. Data from a refresh is kept only for transient failures (network, 5xx, 429). A 403 or 404 drops it, so data the server says is gone or forbidden is not kept on screen. The inert switch removes the one path by which a request for the previous workspace (route code only, no data) was made after a switch. Route boundaries add link prefetches of the loading state for visible links; these carry route code only. Their count was not measured against a budget.

Open items and weaknesses.
- W-L1: a link clicked before its prefetch arrives (for example in the mobile drawer, right after opening it) waits one round trip for the skeleton.
- W-L2: offline, a URL change (navigation, list filters, sort, page) fails in the router and the browser shows its own offline page. Fixing it would mean in-page filter state or a router-level offline guard. Proposed follow-up; owner decision.
- W-L3: the route skeleton and then the page's own skeleton can show one after the other (different shapes). Accepted in D70.
- W-L4: one unexplained `tenancy-browser` failure in a full sequence (later runs pass).
- Not done: a determinate progress bar (no measurable long operation exists yet).
- Not verified: screen readers (announcements checked only as DOM `role="status"` text), Safari and Firefox, real slow mobile networks, 200% zoom.
- Not visually inspected: the settings, board and conversion-dialog skeletons after the change.

Uncommitted: yes, every file above, together with the uncommitted D68 R-1 work, the concurrent D69 comment changes and the owner's edit to `docs/progress.md` (M05 rows), all preserved. Nothing committed or pushed.

Next proposed step: owner review of D70 (with D68 R-1 and D69); decide on W-L2.

### 2026-12-09 · D71 motion scale and overlay motion (shell refinement, step 1) · REVIEW

Summary: the owner asked for a refined shell, sidebar, header, switcher, user menu and home page, with the shared design system and motion first. This step adds one motion scale and shared entry and exit motion for every overlay, and animates the sidebar collapse. It also fixes two defects found on the way: square corners app-wide, and lost focus when a form dialog closes. Steps 2 to 4 (grouped sidebar, switcher redesign, remembered collapse and tooltips, user menu, breadcrumbs, home getting-started) are not started.

Files changed:
- Updated: `apps/web/app/design-system.css`, `apps/web/app/tailwind.css`, `apps/web/components/ui/{dialog,sheet,dropdown-menu,button}.tsx`, `apps/web/components/shared/{toast,combobox-field}.tsx`, `apps/web/features/tenancy/{app-shell,workspace-switcher}.tsx`, `apps/web/DESIGN.md`, `docs/ui-ux.md`, `docs/decisions.md` (D71), `docs/progress.md`, `docs/README.md`.
- Created: `apps/api/tests/motion-browser.test.mjs`.

Migrations: none.

Root causes:
- The overlay primitives had no animation, so they mounted and unmounted in one frame. Radix keeps a closing element mounted only while a CSS animation runs on `data-state="closed"`, which is why exits are keyframes.
- `@theme inline` emitted `--radius-control: var(--radius-control)` into an unlayered `:root` block loaded after the design system. The cycle invalidated the token. Measured in Chromium with the built CSS: `rounded-control` and `.primary-action` were 0px before and 8px after `@theme inline reference`. Compiling HEAD's stylesheet shows the same self-reference, so the defect predates this change.
- Dialogs opened from state have no `DialogTrigger`, and Radix returned focus to the body.

Checks:
- `pnpm lint` → pass (398 files).
- `pnpm --filter @folio/web typecheck` → pass.
- `pnpm build` and `pnpm --filter @folio/web build` → pass.
- `node --test apps/api/tests/motion-browser.test.mjs` → 7/7.
- `node --test --test-concurrency=3 apps/api/tests/*-browser.test.mjs` → 13 of 15 suites pass. `deals-browser` and `duplicate-hints-browser` failed with `ERR_CONNECTION_REFUSED` (their web server stopped mid-run, no assertion failed). Re-run alone: `deals-browser` 1/1, `duplicate-hints-browser` 10/10.
- Not run: the full `pnpm test` (API and integration suites; this change is web-only) and `pnpm architecture:check` (no module or dependency change).

Visual check (Chromium screenshots via `FOLIO_SCREENSHOTS`): the collapsed rail at 1440 px (icons centred under the workspace mark), the user menu, the New company dialog with backdrop, and the drawer at 375 px. Corners are rounded again.

Manual test steps:
1. With OS animations on, open the account menu, a New company dialog and (below 768 px) the navigation drawer, then close each with Escape. Expected: each fades, scales or slides in, then out; focus returns to the button that opened it.
2. Click Collapse and Expand in the sidebar. Expected: the width changes over about a quarter second, labels fade and icons do not move.
3. Click the account button rapidly several times. Expected: the menu ends fully open or fully closed, never stuck half-faded.
4. Turn reduced motion on in the OS. Expected: everything opens and closes instantly; the sidebar resizes at once.
5. Save a change in Settings → General. Expected: the toast rises in and fades out after 4 s.

Security and performance notes: no change to authentication, authorization, tenancy, contracts or data. Only opacity, scale and translate animate, and no new dependency was added.

Open items and weaknesses:
- W-M1: while a modal closes (150 ms), Radix keeps the page inert, so a click in that window is lost.
- W-M2: the toast exit path is not covered by an automated test.
- Not verified: Safari and Firefox, screen readers, 200% zoom.

Uncommitted: yes, every file above. Nothing committed or pushed.

Next proposed step: owner review of D71; then step 2 (grouped sidebar, switcher redesign, remembered collapse preference in localStorage, collapsed-state tooltips).

### 2026-12-09 · D72 grouped sidebar and switcher, D73 header and user menu (shell refinement, steps 2 and 3) · REVIEW

Summary:
- Step 2: navigation is grouped under Workspace, Customers, Sales and Administration from configuration, and filtered by permissions. When the sidebar is collapsed, headings take no space: the icons sit exactly 42 px apart, the owner's requirement. Collapsed items show tooltips, and the collapsed state is remembered on the device. The workspace switcher is redesigned: roles, the current row marked, a scrolling list, the owner cap reflected, and loading and failure states.
- Step 3: the breadcrumb shows group, section, then the page or record kind, with the section linking back to its list. The user menu has a shared avatar and offers only Sign out, because no profile or security pages exist.
- Step 4 (home getting-started) is not started.

Files changed:
- Created: `apps/web/components/ui/{tooltip,avatar}.tsx`, `apps/api/tests/shell-browser.test.mjs`.
- Updated: `apps/web/features/tenancy/{app-shell,workspace-switcher,labels,api}.ts(x)`, `apps/web/app/{design-system,tailwind}.css`, `apps/api/tests/motion-browser.test.mjs`, `apps/web/DESIGN.md`, `docs/ui-ux.md`, `docs/decisions.md` (D72, D73), `docs/progress.md`, `docs/README.md`.

Migrations: none.

Defect found and fixed: in TanStack Query v5 a refetch of a query with no data resets it to `pending`. The switcher showed its skeleton for `pending`, which unmounted the open menu when the user pressed Try again. The menu now stays mounted, and focus moves to the first item when the answer arrives.

Checks:
- `pnpm lint` → pass (401 files).
- `pnpm --filter @folio/web typecheck` → pass.
- `pnpm --filter @folio/web build` → pass.
- `node --test apps/api/tests/shell-browser.test.mjs` → 17/17, five consecutive runs after fixing two test-timing bugs (a focus wait that matched the menu container, and breadcrumbs read before the route rendered).
- `node --test --test-concurrency=2 apps/api/tests/*-browser.test.mjs` on the step 2 build → every existing suite passes. The 3 failures were the new step 3 subtests running against that older build.
- After the step 3 build: `motion-browser` 7/7, `session-loading-browser` 12/12 (sign out through the new menu), `companies-browser` 1/1.
- Not run after step 3: the other browser suites. Step 3 touches only the header, and those suites do not read it beyond the account button.
- Not run: `pnpm architecture:check`, because no module or dependency changed.

Visual check (Chromium screenshots): grouped sidebar at 1440 px; collapsed rail with even spacing and a tooltip; switcher with 3 and with 15 workspaces (scrolling, disabled create with its reason); 320 px drawer; breadcrumb on Deals; user menu at 1440 px and at 320 px with a long name and email.

Manual test steps:
1. Collapse the sidebar. Expected: headings disappear with no gaps left; every icon is evenly spaced; hovering or tabbing to an icon shows its name beside the rail.
2. Reload. Expected: still collapsed, with no animation on load. Expand it and reload again: still expanded.
3. Open the switcher. Expected: "Your workspaces", each workspace with your role, the current one tinted with a check and focused. With more than about 6 workspaces the list scrolls and "Create workspace" stays visible. As the Owner of 10 workspaces, "Create workspace" is disabled and says why.
4. Open a contact. Expected: the breadcrumb reads "Customers › Contacts › Contact", and Contacts returns to the list.
5. Open the account menu. Expected: your name and email, then Sign out only.

Security and performance notes: no change to authentication, authorization, tenancy, contracts or data. Hiding navigation and disabling "Create workspace" are display only; the server still enforces permissions and the cap (403 `WORKSPACE_LIMIT`). `localStorage` holds one boolean display preference.

Open items and weaknesses:
- W-S1: the loading skeleton before the shell is server-rendered expanded, so a user with a collapsed preference briefly sees it at 240 px.
- W-S2: focus moves to the current workspace two frames after the switcher opens; a key pressed within those frames can be overridden.
- W-S3: detail pages show the record kind in the breadcrumb, not the record's name.
- Owner choices still open: per-workspace mark colours (kept navy under the one-accent rule), and profile and account-security pages (not in the MVP as built).
- Not verified: Safari and Firefox, screen readers, 200% zoom.

Uncommitted: yes, every file above, together with step 1 (D71). Nothing committed or pushed.

Next proposed step: owner review of D71 to D73; then step 4, permission-aware getting-started actions on the home page based on actual workspace data.

### 2026-12-09 · D74 workspace home getting-started steps (shell refinement, step 4) · REVIEW

Summary: the static "Your workspace is ready" panel is replaced by four first steps. Each step's status comes from the workspace's real data: contacts, an active pipeline, other active members, and pending invitations. Steps are shown and linked by permission, and loading and failure are handled per step. The home page moves to a `features/home` composition feature so tenancy and customers do not import each other. This completes the four-step shell refinement request.

Files changed:
- Moved and rewritten: `apps/web/features/tenancy/workspace-home.tsx` → `apps/web/features/home/workspace-home.tsx`.
- Created: `apps/web/features/home/public.ts`, `apps/api/tests/home-browser.test.mjs`.
- Updated: `apps/web/app/w/[workspaceId]/page.tsx`, `apps/web/features/customers/{queries,public}.ts`, `apps/web/features/tenancy/public.ts`, `apps/web/features/sales/queries.ts`, `apps/web/components/shared/page-header.tsx`, `apps/api/tests/tenancy-browser.test.mjs` (two assertions follow the new copy; see D74 §5), `apps/web/DESIGN.md`, `docs/decisions.md` (D74), `docs/progress.md`, `docs/README.md`.

Migrations: none.

Checks:
- `pnpm lint` → pass.
- `pnpm typecheck` → pass.
- `pnpm architecture:check` → 2/2.
- `pnpm --filter @folio/web build` → pass.
- `node --test apps/api/tests/home-browser.test.mjs` → 7/7, two consecutive runs.
- `node --test --test-concurrency=2 apps/api/tests/*-browser.test.mjs` on the final build → 17 suites, 84/84 subtests, including every suite from D71 to D74 and TC-TEN-009 with its updated assertions.
- Not run: the API and integration suites in `pnpm test`, because no API, schema or contract changed.

Visual check (Chromium screenshots): a new workspace at 1440 px (1 of 4 done, a link on each open step); a Rep at 1440 px (no pipeline link, with who can); everything complete; 320 px with a long name (wraps, no sideways scroll).

Manual test steps:
1. Create a new workspace. Expected: "Welcome, {name}", then "1 of 4 steps done" with links to Contacts, Settings → Pipelines and Settings → Members.
2. Add a contact, create a pipeline from Deals, and invite someone, then return Home. Expected: 3 of 4 done; the team step says "1 invitation is waiting to be accepted."
3. Once the invitation is accepted. Expected: 4 of 4, and the panel reads "Your workspace is set up" with no links.
4. Sign in as a Rep. Expected: no link on the pipeline step, and "An Owner or Admin sets up pipelines."
5. In DevTools, block `…/contacts?…` and reload. Expected: the contact step says "Could not check this step." with a reference and Try again; the other steps still show.

Security and performance notes: no change to authentication, authorization, tenancy or data. Links are hidden by permission only for display; the target pages and API still enforce. Unreadable data is never requested, because queries are disabled without the read permission. The home page makes at most four light reads, and the contacts one shares the contacts list's cache.

Open items and weaknesses:
- W-H1: for a Rep who sees no contacts, the contact step stays open even if colleagues have added contacts.
- W-H2: the panel stays on the page once complete and cannot be dismissed.
- Not verified: Safari and Firefox, screen readers, 200% zoom.

Uncommitted: yes, every file above, together with D71 to D73. Nothing committed or pushed.

Next proposed step: owner review of D71 to D74 together; then commits grouped by purpose when the owner asks.

### 2026-12-10 · M06-C01 · REVIEW

Summary: activities on leads, contacts, companies and deals. Members log a call, email, meeting or note on exactly one visible record. The author edits it; Owner and Admin archive it; nobody deletes it. Each change is audited in the same transaction, with the description recorded as changed but not its text. Each record's detail page gains an Activity section with the "Log activity" quick form (type tabs) and the record's own activities. D75 records the interpretations.

**Criteria.** AC-ENG-001 to 007 and AC-ENG-037. Also the activity part of AC-ENG-036 and the activity operations of AC-ENG-038. Tests:
- `apps/api/tests/activities.test.mjs` (TC-ENG-001 and TC-ENG-007, 13 subtests against PostgreSQL and Redis; every response is validated against the bundle). AC-ENG-001 and REQ-ENG-001 every target type; AC-ENG-002 (400 for no, null, two, partial or foreign-kind targets; database check `activities_one_target` and the composite FK); AC-ENG-003 (hidden deal, lead or company, unassigned contact for a Manager, missing and other-workspace IDs: 404 with nothing saved; a Manager may log on a team member's deal; archived but visible records accept logs; timeline 404 for hidden records); AC-ENG-004 (+10 min and +5 min 1 s give 400, +4 and +5 min are accepted, a past offset time is stored in UTC, malformed times give 400, and edits follow the same rule); AC-ENG-005 (subject 0, blank, 201 and 201 emoji, control characters and line breaks give 400; 1 and 200 code points are accepted; description 5,000 accepted and 5,001 refused, with CRLF counted as LF; database bounds; edit bounds; unknown fields and query parameters give 400); AC-ENG-006 (Manager, Owner and Admin get 403 on another member's activity; the author's edit is audited without description text; an author who lost sight of the target gets 404; cross-tenant IDs give 404); AC-ENG-007 (Rep and Manager get 403; an Admin archive hides the activity from every timeline and keeps it; stale version 409; 409 `ALREADY_ARCHIVED`; editing an archived activity 409 `ACTIVITY_ARCHIVED`; the app role cannot DELETE); concurrency (two edits from one version give one 200 and one 409; an edit racing an archive has one outcome; no-op edits); AC-ENG-037 (exactly one entry per action, and a failed audit insert rolls back log, edit and archive); AC-ENG-038 (missing CSRF token, forged token or foreign Origin give 403 on log, edit and archive with nothing changed; no session gives 401); timeline paging (cursor bound to its record; bad cursor, limit, type and ID give 400); RLS.
- `apps/api/tests/activities-browser.test.mjs` (TC-ENG-008, activity part): the quick form on contact, lead, company and deal pages; the required subject marker and error with nothing sent; the 5-minute rule in the form; a server field error and a network failure shown in place with the input kept; arrow keys across the type tabs; markup and `<script>` in subject and description shown as text with no script run (AC-ENG-036); the time shown in the workspace zone (America/New_York) with its abbreviation; the author's edit; a stale edit refreshed; no actions for a Rep on another member's activity; long descriptions clamped with "Show more"; Owner archive; no sideways scroll from 320 to 1440 px.
- `apps/api/tests/tenancy-permissions.test.mjs`: the catalogue includes the four `activities.*` permissions with their grants, and a new TC-ENG-007 route test checks that every Engagement route declares a permission and only the archive takes `expectedVersion`.

Files changed:
- Created:
  - `packages/database/src/schema/engagement.ts`, `packages/database/migrations/0021_activities.sql`, `0022_activities_rls.sql` (with snapshots).
  - `packages/contracts/src/engagement.ts`, `docs/openapi/modules/engagement/{paths,schemas}.yaml`.
  - `apps/api/src/engagement/{module,controller,activities,types,cursor}.ts`, `apps/api/src/leads/{public,references}.ts`, `apps/api/src/sales/references.ts`.
  - `apps/web/features/engagement/{api,queries,time,activity-timeline,public}.ts(x)`.
  - `apps/api/tests/activities.test.mjs`, `activities-browser.test.mjs`.
- Updated:
  - `packages/database/{package.json,migrations/meta/_journal.json,tests/foundation.test.mjs}` (migration count 23 and the `activities` table), `packages/contracts/package.json`.
  - `docs/openapi/openapi.yaml`, `shared/parameters.yaml` (ActivityId), `shared/responses.yaml` (`ACTIVITY_ARCHIVED`), and the regenerated `docs/openapi/generated/openapi.json`, `packages/api-client/src/generated/schema.ts`, `docs/openapi.json` and `packages/contracts/openapi.d.ts` (by command).
  - `apps/api/src/app.ts`, `apps/api/src/tenancy/permissions.ts`, `apps/api/src/sales/public.ts`, `apps/api/tests/tenancy-permissions.test.mjs`.
  - `apps/web/features/{leads/lead-detail,customers/contact-detail,customers/company-detail,sales/deal-detail}.tsx`.
  - `docs/decisions.md` (D75), `docs/progress.md`, `docs/README.md`, `docs/planning/traceability-matrix.md`.

Migrations:
- `0021_activities.sql`: `activities` with composite FKs to leads, contacts, companies, deals and the author membership; checks for one target, type, subject and description bounds, and version; the four per-target partial timeline indexes.
- `0022_activities_rls.sql`: RLS that fails closed; DELETE and TRUNCATE revoked from `folio_app`.

Both are additive, with no backfill. They were applied to the local stack with `pnpm db:migrate` (23 migrations recorded, RLS on).

Checks (2026-12-10, repo root):
- `pnpm api:lint` → valid. `pnpm api:bundle`, `pnpm api:generate`, `pnpm openapi` → regenerated.
- `pnpm api:check` → bundle reproduced; inventory, wire schemas and security match.
- `pnpm api:diff HEAD` (39a594f) → no breaking changes.
- `pnpm lint` → exit 0, 423 files.
- `pnpm typecheck` → exit 0, 9 of 9.
- `pnpm architecture:check` → 2 of 2.
- `pnpm build` → exit 0.
- `node --test apps/api/tests/activities.test.mjs` → 14 of 14 (13 subtests). A mutation run with the author rule disabled in the build failed AC-ENG-006 and AC-ENG-007, which shows the tests can fail.
- `node --test apps/api/tests/activities-browser.test.mjs` → pass.
- `node --test apps/api/tests/tenancy-permissions.test.mjs` → 9 of 9.
- `pnpm test` → 323 tests, 321 pass, 2 fail (one subtest and its parent): `motion-browser.test.mjs` › "a menu animates in, stays mounted while it leaves…" (`'' !== 'motion-fade-out'`). This failure predates the chore. It failed the same way in a baseline run before any M06-C01 code was built (307 tests, 305 pass). `node --test apps/api/tests/motion-browser.test.mjs` alone passes 7 of 7, twice. It is a timing race under full parallel load: the leaving menu's exit animation has ended, or not started, when the test reads it. Not fixed here (out of scope).
- Not run: a Swagger UI visual check (the contract is covered by `api:check` and response validation in tests); other browsers and screen readers.

Visual check: Chromium screenshots of the contact and deal pages at 320 and 1440 px, with the empty state, logged items, markup shown as text, the clamp expanded and the time zone hint. After review, the selected type tab uses a subtle border instead of a shadow, and tab icons no longer shrink at narrow widths.

Manual test steps (local, API and `pnpm --filter @folio/web dev`):
1. Open a contact. Expected: an Activity section with "No activity yet. Log the first call or note." and the form with Call selected.
2. Press "Log call" with an empty subject. Expected: "Enter a subject.", focus on Subject, nothing saved.
3. Set When an hour ahead. Expected: "Choose a time no more than 5 minutes from now."
4. Choose Meeting, enter a subject and a two-line description, then log. Expected: a toast "Activity logged."; the meeting is first; author "(you)"; time with the workspace zone abbreviation; line breaks kept.
5. ⋯ → Edit… on your activity, then change the subject. Expected: "Activity saved."
6. As an Owner, ⋯ → Archive… on any activity. Expected: it leaves the list. In the database, `archived_at` is set.
7. As a Rep, open another member's activity on a record you can see. Expected: no ⋯ menu.

Security and performance notes:
- Every statement runs in the workspace unit of work under RLS and is also scoped by `workspace_id`.
- Target visibility goes through Customers', Leads' and Sales' public `assertVisible` only; Engagement never reads their tables. Hidden, missing and foreign targets and activities give the same 404.
- Role and authorship are re-read inside the transaction.
- CSRF, Origin and session checks are the shared workspace pipeline's.
- Text is rendered as text, and descriptions never enter the audit.
- The timeline reads one page through the per-target partial index (keyset on `occurred_at DESC, id`); authors are described in one batch.
- No new dependency.

Open items and blockers:
- D75 interpretations, for the owner.
- `[OPEN]` No lower bound on `occurredAt` (none stated).
- The specification's readiness list (§N) still shows D06/D07 unaccepted and M05 incomplete. The owner authorized this chore regardless.
- Not built, by scope: W11 composition, the "From lead" badge and the 500-record bound (M06-C02); tasks (C03); reminders (C04).
- Pre-existing: the `motion-browser` timing race above.

Uncommitted: yes, every file above. The owner's own uncommitted edits to `apps/api/tests/shell-browser.test.mjs` and `apps/web/features/tenancy/workspace-switcher.tsx` were not touched. Nothing committed or pushed.

Next proposed step: owner review of M06-C01 and D75; then M06-C02.

### 2026-12-10 · M06-C01 (test reliability, part of the M06-C01 review) · REVIEW

Summary: `pnpm test` failed differently from run to run. Root causes were two product defects that showed up under load, four test races, and a harness concurrency that starved the machine. Each is fixed at its cause, and no assertion, count or timeout was loosened. `pnpm test` then passed twice in full.

Root causes and fixes:
- Board deadlocks, so AC-SAL-024 returned 503 after the bounded retry (product, pre-existing). Moving or reopening a deal wrote a history entry whose foreign key to the deal's current stage takes a key-share lock on that stage. It took the lock late, after the deal's own lock, so it deadlocked with a reorder that held the stage and was waiting for the deal. Evidence: a diagnostic build logged `40P01 deadlock detected` three times on the `deal_history` insert. A clean run counted 48–49 deadlocks, all retried. Fix: `DealsService.lockForStageChange` (`apps/api/src/sales/deals.ts`) now takes the stage locks in ID order before the deal: the target exclusively, the current stage key-shared. After the fix the 60 s contention run counts 0 deadlocks, against 48–49 before, and makes about twice as many successful changes (2,444 and 2,327, against 1,113). New regression subtest in `board.test.mjs`, "AC-SAL-024 a move waits for a reorder holding its current stage…". It failed before the fix ("1 !== 0" deadlocks) and passes after.
- Lead, contact and company forms wiped typed input (product, pre-existing). The dialog's reset effect depended on the workspace's default phone region. When the settings answered after the dialog opened (on a slow connection or a busy machine), the form was reset: typed values and shown errors were lost. This caused the `leads-browser` and `duplicate-hints-browser` "Enter a last name." and "dialog never closes" timeouts. A reproduction that holds `GET /workspaces/{id}` gave `'' !== 'Price'` before the fix. Fix: `lead-form.tsx`, `contact-form.tsx` and `company-form.tsx` reset only when the dialog opens or the record changes, the pattern `deal-form.tsx` already uses. A late region fills in only an untouched region. New regression steps in `leads-browser.test.mjs` hold the settings, type a national number, release the settings, then check that the input survives and the number saves as `+442079460123`.
- `session-loading-browser` "an expired session found by a data request…" (test race). The navigation links render only after the membership request answers; the account button needs only the session. The test ended the sessions before the links existed, so the membership request, not the click, found the expiry. The test now waits for the Companies link first.
- `motion-browser` closing states (test race, the one recorded above). It read `data-state`, the animation and pointer events in separate round trips after Escape, but the exit animations last 150–200 ms. It now records them in the page at the moment `data-state` becomes "closed", with a MutationObserver (`closingState`), and also asserts that the overlay is still mounted. The menu, dialog and drawer checks all use it.
- `registration` "password recovery…" `boundingBox()` null (test race). `checkAuthLayout` measured the page during a client-side navigation. `recovery.mjs` and `registration.test.mjs` now wait for the destination URL and a control on it first.
- Suite contention (harness). `node --test` defaulted to 7 files at once on this 8-thread machine. Each file starts its own Compose stack, API, web server and Chromium. Under that load, AC-SAL-023's 50 reorders, which queue on one stage lock with a pool of 5, waited more than the pool's 5 s acquire timeout. A diagnostic build logged `timeout exceeded when trying to connect` five times for the five 503s. `loading-states` missed its 1 s "skeleton at once" budget for the same reason. Fix: `package.json` `test` now runs `node --test --test-concurrency=3`, which is what CI's 4-vCPU runner already uses by default. Full runs took 465–606 s, against 451–495 s before.

Files changed: `apps/api/src/sales/deals.ts`; `apps/web/features/leads/lead-form.tsx`, `apps/web/features/customers/contact-form.tsx`, `apps/web/features/customers/company-form.tsx`; `apps/api/tests/board.test.mjs`, `leads-browser.test.mjs`, `session-loading-browser.test.mjs`, `motion-browser.test.mjs`, `recovery.mjs`, `registration.test.mjs`; `package.json`.
Migrations: none.
Checks:
- `node --test apps/api/tests/board.test.mjs` after the fix → 17 of 17, twice (0 deadlocks).
- `node --test` alone, twice each, all pass: `leads-browser` 1/1, `motion-browser` 7/7, `session-loading-browser` 12/12, `loading-states-browser` 11/11, `duplicate-hints-browser` 10/10, `registration` 4/4.
- `pnpm typecheck` → exit 0. `pnpm build` → exit 0. `pnpm exec biome lint apps packages tests scripts --error-on-warnings` → 329 files, clean.
- `pnpm lint` → exit 1, only from 20 diagnostics in the untracked `design/mockups/` (not part of this work).
- `pnpm test` run 1 → database 4/4; API 324 tests, 324 pass, 0 fail (606 s). Run 2 → database 4/4; 324 of 324 (465 s).
Not run: a test at HEAD in a separate worktree. Each defect was shown by a failing reproduction against the pre-fix build instead.
Manual test steps: open a lead, contact or company form on a throttled connection (DevTools "Slow 3G"), type a last name and a national phone number before the page finishes loading, and wait. Expected: the input stays, the phone country becomes the workspace default, and the record saves.
Security and performance notes: the lock change adds one key-share row lock on the source stage of a move or reopen, so a move waits for an in-flight reorder of its source stage. No tenant, RLS or authorization change.
Open items and blockers:
- `[OPEN]` The same late key-share pattern remains in a deal amount change (`update` → `lockDeal`, then the AMOUNT_CHANGED history entry's foreign key to the deal's stage), which can deadlock with a rebalance in that stage. That call is not retried. No failing test covers it, so it was not changed here.
- `[OPEN]` The contact and company form fix has no dedicated regression test. The lead form test covers the shared pattern.
- `[OPEN]` `pnpm lint` fails on the untracked `design/mockups/` files.
- The earlier `fetch failed` at API startup (two `board.test.mjs` runs at 19:56) did not recur in more than 10 later runs. Not investigated.
Uncommitted: yes, the files above, together with the rest of M06-C01. The owner's edits to `shell-browser.test.mjs` and `workspace-switcher.tsx` were not touched, and none of the failures traced to them. Nothing committed or pushed.
Next proposed step: owner review of M06-C01 including these fixes.

### 2026-12-10 · M06-C02 · REVIEW

Summary: every record's timeline is now composed per W11. A contact shows its own activities and those of the leads converted into it; a deal its own and its originating lead's; a company its own and its contacts' and deals'; a lead its own. Every item's record is visible to the viewer, each activity appears once, at most 500 related records are considered, and the page says when some related history is not shown. Converted lead history carries a "From lead" badge. Customers, Sales and Leads each offer one new read-only capability (TA-2 and `convertedLeadsFor`). D76 records the interpretations.

**Criteria.** AC-ENG-008 to AC-ENG-013 (REQ-ENG-003, REQ-LEA-010, TA-2). Tests:
- `apps/api/tests/timeline.test.mjs` (TC-ENG-002 and TC-ENG-007 for `getTimeline`, 16 subtests; every response validated against the bundle):
  - AC-ENG-008: "a contact converted from a lead shows the lead's two activities once, marked as lead history" (Rep, Manager, Owner, Admin; `fromLead`; the lead's own timeline unmarked; Otto 404) and "converted lead history follows the lead's own visibility; leads converted into one contact all count" (Otto's lead reused into Rae's contact is absent for Rae and named nowhere; Owner sees both; unconverted leads add nothing).
  - REQ-LEA-010: "a deal shows the lead it was converted from; a company does not (W11)".
  - AC-ENG-009: "a company shows its own, its contacts' and its deals' visible activities, each once, newest first" (a contact reachable through the company and the company's deal appears once; another company's contact and a contact-only deal are absent).
  - AC-ENG-010: "a hidden, missing or other workspace's record's timeline is 404" (all four types for Rep and Manager; missing; another workspace; a company ID as a deal).
  - AC-ENG-011: "Rep, Manager and Owner each see only the related activities of records they can see" (no hidden IDs in the body, no count, flag false; losing sight of a contact removes its activities at once).
  - AC-ENG-012: "at most 500 related records: 500 shows all with no notice, 501 and 600 set the notice" (exactly 500: own + 500, flag false; 501: the oldest contact drops out, flag on every page; 600: still 500, the deal kept; a Rep who sees none of the 600 gets no notice).
  - AC-ENG-013: "260 activities on a deal, paged 100 at a time, each once and in order, with ties" (groups of 10 share an instant).
  - Edges: archived activities excluded and archived related records still counted (BR-ENG-012); an empty timeline is exactly `{data: [], nextCursor: null, relatedHistoryTruncated: false}` (BR-ENG-023); cursor paging across company, contact and deal with ties at limits 1, 2 and 5 equals the single page, and a newer activity between pages does not shift the next page; cursors bound to workspace and record (other record, other type, re-signed workspace, tampered sort value or ID, garbage → 400); limit 0 and 101, bad targetType and targetId → 400.
  - TA-2 owner side: `contactIdsForCompany` (Rep, Manager, Otto, Owner scopes; unowned contacts for Owner only; newest first; limit; 0; missing and other-workspace company → []), `dealIdsFor` (company, contact through deal contacts, both once each, scopes, limit, no relation → []), `convertedLeadsFor` (contact, company and deal; newest conversion first; scopes; limit; contact without a converted lead → []); RLS without tenant context.
- `apps/api/tests/timeline-browser.test.mjs` (TC-ENG-008, composed timeline): "From lead" badge and lead link on the contact and the deal; on the company the deal's and contact's activities badged "Deal" and "Contact" with working links, the company's own unbadged, Otto's deal's call absent for Rae, no lead history; skeleton and "Loading activities" status before the first answer, never the empty state; a failed first load (503) with its reference and a retry that recovers; the empty state; the notice on a company with 501 related contacts; no sideways scroll from 320 to 1440 px; no page errors.
- Mutation runs against the built API: bound raised to 600 → the AC-ENG-012 subtest failed; `dealIdsFor` visibility filter removed → AC-ENG-011, AC-ENG-012 and the TA-2 `dealIdsFor` subtests failed. Rebuilt afterwards.

Files changed:
- Created: `apps/api/tests/timeline.test.mjs`, `apps/api/tests/timeline-browser.test.mjs`.
- Updated (these files are also part of the uncommitted M06-C01 work):
  - `apps/api/src/engagement/activities.ts` (W11 composition, `TimelineEntry`, bound and flag), `apps/api/src/engagement/types.ts` (`TimelineActivity`, `relatedHistoryTruncated`).
  - `apps/api/src/customers/{references,public}.ts` (`contactIdsForCompany`), `apps/api/src/sales/{references,public}.ts` (`dealIdsFor`), `apps/api/src/leads/{references,public}.ts` (`convertedLeadsFor`).
  - `docs/openapi/modules/engagement/{paths,schemas}.yaml`; regenerated by command: `docs/openapi/generated/openapi.json`, `packages/api-client/src/generated/schema.ts`, `docs/openapi.json`, `packages/contracts/openapi.d.ts`.
  - `apps/web/features/engagement/{api.ts,activity-timeline.tsx}` (badge, link, notice; empty state also under the notice).
  - `docs/decisions.md` (D76), `docs/progress.md`, `docs/README.md`, `docs/planning/traceability-matrix.md`.

Migrations: none.

Checks (2026-12-10, repo root):
- `pnpm api:lint` → valid. `pnpm api:bundle`, `pnpm api:generate`, `pnpm openapi` → regenerated.
- `pnpm api:check` → bundle reproduced; inventory, wire schemas and security match.
- `pnpm api:diff HEAD` (39a594f) → "No breaking changes to report". HEAD has no Engagement contract yet (M06-C01 is uncommitted), so this compares against no `getTimeline` at all; against the C01 shape the change only adds response fields.
- `pnpm lint` → exit 0, 426 files.
- `pnpm typecheck` → exit 0, 9 of 9.
- `pnpm architecture:check` → 2 of 2.
- `pnpm build` → exit 0.
- `node scripts/check-docs.mjs` → no problems.
- `node --test apps/api/tests/timeline.test.mjs` → 17 of 17 (16 subtests).
- `node --test apps/api/tests/timeline-browser.test.mjs` → pass. `activities.test.mjs` → 14 of 14. `activities-browser.test.mjs` → pass.
- `pnpm test` (with `--test-concurrency=3`) → exit 0. Database 4 of 4; API and workspace 342 tests, 342 pass, 0 fail (481 s).
- Query plan (local dev database, inside a rolled-back transaction: a company with 500 contacts, 20,200 related and 200,000 unrelated activities): the composed query took 58 ms with a parallel sequential scan and top-N sort; with sequential scans disabled the planner uses a BitmapOr over `activities_company_timeline` and `activities_contact_timeline` (41 ms), so the partial indexes are usable for the `IN` lists. Not a load test; §K's 300 ms target is measured in M09.
- Not run: Swagger UI visual check (contract covered by `api:check` and response validation); other browsers and screen readers.

Visual check: Chromium screenshots of the contact, company and crowded-company timelines at 320 and 1440 px. Found, not changed (M06-C01 surface): at 320 px the quick form's four type tabs squeeze their labels into each other ("Email" and "Meeting" overlap their icons); they do not wrap.

Manual test steps (local, API and `pnpm --filter @folio/web dev`):
1. Qualify a lead, log a call on it, and convert it with contact, company and deal. Open the contact. Expected: the call with a "From lead" badge and "Open lead"; your own contact activities without a badge.
2. Open the deal. Expected: the same lead call marked "From lead".
3. Open the company, log a call on its contact and on its deal. Expected: both on the company's timeline with "Contact" and "Deal" badges and links; the lead's call is not there.
4. As a Rep, open a company of yours that has a deal owned by another Rep outside your team. Expected: that deal's activities do not appear and nothing mentions them.
5. Give a company more than 500 contacts (fixture SQL) with activities. Expected: "Some related history is not shown…" above the list.

Security and performance notes:
- Root visibility is checked first (404 for hidden, missing and foreign records); related IDs come only from the owners' public reads, which apply the same visibility scopes, so every item's record is visible. Engagement reads no other context's table.
- All statements run in the workspace unit of work under RLS and also filter by `workspace_id`. SQL is parameterized; the cursor's sort value is validated before any cast.
- The notice counts visible records only, so it reveals nothing about hidden ones.
- One composed query per page (an `OR` of the root's target and up to three `IN` lists of at most 500 IDs), plus at most three bounded ID reads. No caching.

Open items and blockers:
- D76 interpretations, for the owner. D75 still awaiting review.
- `[OPEN]` `leads.converted_deal_id` has no index, so a deal's `convertedLeadsFor` filters the workspace's converted leads through `leads_status`. Fine at current volumes; an additive index is the fix if M09 measurement shows it.
- `[OPEN]` Record names on related items need Leads and Sales `summaries`, which do not exist yet.
- The 320 px type-tab overlap above (M06-C01).

Uncommitted: yes, everything above and the rest of M06-C01. The owner's edits to `apps/api/tests/shell-browser.test.mjs` and `apps/web/features/tenancy/workspace-switcher.tsx`, and the untracked `design/` folder, were not touched. Nothing committed or pushed.

Next proposed step: owner review of M06-C01 with D75 and M06-C02 with D76; then M06-C03 (tasks).

### 2026-12-10 · M06-C01 and M06-C02 · combined review · REVIEW

Summary: Orchestrator review of M06-C01, M06-C02 and the test-reliability fixes (code, test adequacy and security), plus the owner's decision D77 (test concurrency 3, `design/` excluded from lint). No blocking findings; product code unchanged by this review.
Files changed: updated `biome.json` (exclude `design`), `docs/decisions.md` (D77), this log.
Migrations: none.
Checks: `pnpm lint` → exit 0, 424 files (after the `design` exclusion). Earlier the same day, before C02: `pnpm lint`, `pnpm typecheck`, `pnpm architecture:check`, `pnpm api:check` → exit 0; `pnpm build` → exit 0; `pnpm test` → 313/323 (failures diagnosed and fixed in the test-reliability entry). After C02 the implementing agent reports `pnpm test` 342/342 and the other gates green; the orchestrator did not re-run the full suite after C02. Not run: the built-in `/security-review` command (it diffs against `origin/HEAD`, which this repository lacks, and the work is uncommitted); a manual security review was done instead.
Review findings (none blocking):
- Code: tenant filters plus RLS on every statement; cross-context reads only via `public.ts`; parameterized SQL; cursor values validated before the SQL cast; impossible calendar dates rejected by Zod; author and role re-read inside the write transaction. Nit: `apps/web/features/engagement/time.ts` line 1 cites a spec section, which the comment rules forbid in production code.
- Performance: `leads.converted_deal_id` has no index, so every deal timeline page scans the workspace's converted leads (D76 open item); an additive Leads index is the fix if M09 measurement shows a need.
- Tests: every AC in scope (AC-ENG-001–013, 036 activity part, 037, 038 activity operations) has a named test; no skips; boundaries, wrong role, cross-workspace, stale version, races and cursor tampering covered. Gaps: no dedicated regression test for the contact and company form reset fix (the lead form test covers the shared pattern); the deal amount-change deadlock path is untested and unfixed (open item from the reliability entry).
- Security: hidden, missing and foreign records are one 404; timeline items come only from visible related IDs, and the truncation notice counts visible records only; DELETE and TRUNCATE revoked from the app role; descriptions never enter audit; user text rendered as React text (no `dangerouslySetInnerHTML`); CSRF, Origin and 401 cases tested for every unsafe operation.
Manual test steps: as in the M06-C01 and M06-C02 entries above.
Open items and blockers: D75, D76 awaiting the owner; the deal amount deadlock path; the 320 px quick-log tab overlap; `converted_deal_id` index; record names on related timeline items.
Uncommitted: yes, all M06-C01, M06-C02 and reliability work, `biome.json`, the owner's edits to `shell-browser.test.mjs` and `workspace-switcher.tsx`, and the untracked `design/` folder.
Next proposed step: owner review of M06-C01 (D75) and M06-C02 (D76); then M06-C03 (tasks).

### 2026-12-10 · M06-C01 review follow-ups and the deal amount deadlock · REVIEW

Summary: Fixed the three items the owner asked for after the combined review: the deal amount-change deadlock, the 320 px overlap of the quick-log type tabs, and a comment that cited a specification section.
Files changed: updated `apps/api/src/sales/deals.ts` (`lockDeal` takes the deal's stage key-shared before the deal when an amount is sent), `apps/api/tests/board.test.mjs` (new AC-SAL-024 amount-change test), `apps/web/features/engagement/activity-timeline.tsx` (type tabs: two by two below md, one row from md; no shrinking below the label), `apps/api/tests/activities-browser.test.mjs` (every width checks that no type tab is squeezed), `apps/web/features/engagement/time.ts` (comment), `docs/progress.md`, this log.
Migrations: none.
Root cause (deadlock): an amount change locked the deal, then its history entry's foreign key took a key-share lock on the stage; a reorder holds that stage exclusively and then waits for the deal. The amount change now locks the stage first, as moves already do. If the deal moves between the two reads, its version changed and the request is 409.
Checks:
- Red first: with the lock change removed and the API rebuilt, `FOLIO_CONTENTION_MS=1000 node --test apps/api/tests/board.test.mjs` → 16 pass, 2 fail (the new test, 503 UNAVAILABLE from the deadlock, and its parent). With the old tab classes and the web rebuilt, `node --test apps/api/tests/activities-browser.test.mjs` → fail, "contact activity: type tabs squeezed at 320px". Both fixes restored and rebuilt afterwards.
- `pnpm build`, `pnpm lint`, `pnpm typecheck` → exit 0.
- `node --test apps/api/tests/board.test.mjs` (60 s contention) → 18/18, twice. `deal-moves-browser` 1/1, `companies` 15/15, `activities-browser` 1/1 twice.
- Full `pnpm test` before these fixes: 326/342; all 16 failures were the per-file test PostgreSQL containers stopping mid-run (`57P01 terminating connection due to administrator command`; two containers exited 0 without removal) plus one deal-moves browser timeout. Each affected file passed alone afterwards. Docker has 8 GB and 4 CPUs. Cause of the container stop not established.
- Full `pnpm test` with these fixes (`pnpm build` first): exit 0; database 4/4; API, web and workspace 343/343, 0 fail (575 s). No test container stopped in this run.
Note: a first red attempt with `--test-name-pattern` ran no subtests and reported a false pass; it was discarded.
Manual test steps: on a narrow phone (320 px), open a contact: the four type tabs show two by two, each icon beside its full label; from 768 px they sit in one row.
Open items and blockers: D75, D76 awaiting the owner; `converted_deal_id` index; record names on related timeline items; the intermittent test-container stop under full-suite load.
Uncommitted: committed on `dev` at the owner's request in five commits; the owner's `shell-browser.test.mjs` and `workspace-switcher.tsx` edits, `design/` and `.hallmark/` left uncommitted.
Next proposed step: owner review of M06-C01 (D75) and M06-C02 (D76); then M06-C03 (tasks).

### 2026-12-11 · D78 visual refresh to the approved mockups · REVIEW

Summary: At the owner's request, the built UI through M06 moved to the approved mockups in `design/mockups` (cool gray canvas, near-white panels, deep blue `#1f4fd1`, IBM Plex Sans, radius by nesting level, 36 px desktop controls, three page measures, record rail beside the timeline, pipeline-ledger board, Settings heading over its tabs, sign-in form left of a deep blue panel with a capture of the real board). The Folio logo is unchanged (owner instruction: "don't change my brand icon"). The UI/UX guide describes the new design. No API, contract, schema, permission or business rule changed.
Files changed:
- Created: `apps/web/components/shared/person.tsx` (`Person`, `OwnerName`), `apps/web/components/shared/record-layout.tsx` (`RecordColumns`, `Fact`), `apps/web/features/auth/showcase-deals.png` (captured at 2x from the restyled board with local sample data).
- Updated, design system: `apps/web/app/design-system.css` (tokens, fixed logo tokens, responsive `--control-height`, phone input size, skeleton shimmer, `segmented`, `record-link`, `quiet-link`), `apps/web/app/tailwind.css` (new token mappings, type scale, `xl` breakpoint), `apps/web/app/layout.tsx` (IBM Plex Sans via `next/font/google`).
- Updated, primitives and shared: `components/ui/{avatar,badge,button,dialog,dropdown-menu,sheet,skeleton,tooltip}.tsx`, `components/shared/{combobox-field,error-state,page-header,page-skeleton,pagination,radio-group-field,select-field,toast}.tsx`.
- Updated, features: auth layout and CSS; shell, switcher (class names only; the owner's uncommitted focus changes kept), settings nav and the four settings pages; companies, contacts, leads and deals lists; the four detail pages; activity timeline; board view and deals board; dialogs and forms (labels, panels).
- Updated, tests (design values D78 replaces, invariants kept): `apps/api/tests/registration.test.mjs` and `apps/api/tests/sessions.mjs` (brand panel = viewport − 600 px form column from 1024 px, was 40 %); `apps/api/tests/shell-browser.test.mjs` one line (collapsed step 34 px for 32 px items, was 42 px for 40 px items; even spacing still asserted). The owner's uncommitted additions to that file are untouched.
- Updated, docs: `apps/web/DESIGN.md`, `docs/ui-ux.md` §4, `docs/ui-design.md`, `docs/decisions.md` (D78), `docs/progress.md`, `docs/README.md`, this log.
Migrations: none.
Checks:
- `pnpm lint` → exit 0 (428 files). `pnpm typecheck` → exit 0. `pnpm architecture:check` → exit 0. `pnpm docs:check` → "No problems" (63 documents). `pnpm build` → exit 0 (font fetched at build time).
- `pnpm test` (first run) → 334/341, 7 failures from four causes: the focus ring was 2 px (restored to 3 px); collapsed nav spacing was uneven, 33/34 px (code fixed to 2 px gaps); assertions pinned design values D78 replaces (updated above); one settings loading-state timeout that did not reproduce (`loading-states-browser` passed 11/11 twice in isolation and in the second full run).
- `pnpm test` (second run, after `pnpm build`) → exit 0; database 4/4; API, web and workspace 343/343, 0 fail (570 s).
Browser verification (Playwright, production build, local sample workspace "Lantern Bay Supply" seeded in the dev database): every route through M06 at 1440 and 390 px (sign-in, registration, workspace choice, home, the four lists and detail pages, board, all settings tabs), the New contact dialog with validation errors at both widths, row menus. No page errors; no horizontal overflow at either width.
Performance and memory (production build, Chromium, forced GC between samples):
- 48 client navigations across six sections: DOM nodes 271 → 271, listeners 376 → 376, heap 8.6 → 10.4 MB (query cache of visited pages; gcTime-bounded). About 250 ms per navigation including data.
- 30 open/close cycles each of a row menu, the edit dialog and the reassign dialog: nodes and listeners constant after the first open; heap drift about 0.2 MB per 10 cycles (no retained DOM).
- Typing 50 characters in the quick-log subject: no long tasks. Board load: one 93 ms task, cumulative layout shift 0.
- Design choices for performance: no backdrop blur on the sticky header (repaints on scroll), compositor-only shimmer off under reduced motion, font self-hosted with a size-adjusted fallback, the sign-in showcase lazy through `next/image` and never fetched below 1024 px.
Deviations from the mockups (by design): the account menu stays in the header (D73), not the sidebar footer; global search, Dashboard, My tasks, Reports, Audit log, Erase workspace and the home metrics are not shown because they are not built; the sign-in trust line is left out; the logo is the existing Folio mark, not the mockups' "F" tile; the focus ring is 3 px, not 2 px.
Manual test steps: run the app; at 1440 px open Contacts (white table header, names as ink links, owners with initials), a contact (facts rail left of the timeline), Deals → Board (ledger headers with meters), Settings (one heading, tabs under it), and sign out to see the sign-in panel on the right with the unchanged logo. At 390 px: lists stack, controls are 44 px, dialogs go full screen with the actions pinned at the bottom.
Security and performance notes: no security-relevant change; `next build` now needs network access to Google Fonts once per build (D78 item 3; `next/font/local` is the fallback).
Open items and blockers: D78 awaiting the owner. Not done: members table avatars and the mockups' panel-internal table footer (pager inside the table panel); the workspace chooser's loading rows are not inside an `aria-busy` region (existing). The 320 px check was covered by the existing browser tests, not by new screenshots.
Uncommitted: yes, all of the above, plus the owner's `shell-browser.test.mjs` and `workspace-switcher.tsx` edits and the untracked `design/` folder.
Next proposed step: owner review of D78; then M06-C03 (tasks), whose My Tasks page has a mockup ready in `design/mockups/tasks.html`.

### 2026-12-11 · D79 sign-in opens a workspace; QA and slow-network fixes · REVIEW

Summary: At the owner's request, signing in now goes straight into a workspace (the last one opened in this browser; onboarding only with none), 13 of 14 defects from a manual QA pass are fixed, and 5 of 6 avoidable waits found on Slow 4G are removed. After a follow-up report, a finished getting-started checklist no longer shows on Home. No API, contract, schema, permission or business rule changed.
Files changed:
- Created (`apps/web`): `lib/{url,record-id,title}.ts`, `features/tenancy/entry.ts`, `app/not-found.tsx`, `app/{login,register,forgot-password,reset-password,verify}/layout.tsx` (tab titles).
- Updated, sign-in: `app/login/page.tsx`, `features/tenancy/{app-shell.tsx,queries.ts}`.
- Updated, speed: `next.config.ts` (`staleTimes.dynamic` 30), the eight list and detail `page.tsx` files (Suspense fallback), the four lists and the deals board (filters, pages and view switch through the History API), the four detail views (queries in parallel), `features/engagement/public.ts`.
- Updated, defects: `components/ui/dialog.tsx` (discard confirmation) and the contact, lead, company and deal forms; record not found for malformed IDs; record names in tab titles; `features/sales/labels.ts` (no "Won · Won"); `features/leads/convert-dialog.tsx` (similar companies, empty amount message); `components/shared/select-field.tsx` and the lead and deal filters; members table and contact cards on phones; invitation dates.
- Updated, tests: `tenancy-browser` (the assertion that /login shows the choice among several workspaces is replaced, as the owner changed that rule; adds last-used, stale and empty preference, malformed workspace ID); `deal-moves-browser` ("Lost · Lost" is now "Lost"); `deals-browser` (an empty amount now says "Enter an amount."); `companies-browser` (discard confirmation, malformed record ID, unknown address); `lead-conversion-browser` (similar company warning).
- Updated, home (owner follow-up): `features/home/workspace-home.tsx` (finished checklist replaced by shortcuts, no flash while loading); `home-browser` test (the assertions for "Your workspace is set up" and "Checking your workspace…" are replaced, as the owner changed that behaviour; adds the no-flash case).
- Updated, docs: `apps/web/DESIGN.md`, `docs/decisions.md` (D79), `docs/ui-ux.md` §4 and §10, `docs/progress.md`, `docs/README.md`, this log.
Migrations: none.
Checks:
- Baseline before the change: `pnpm test` → API, web and workspace 343/343.
- `pnpm lint` → exit 0 (439 files). `pnpm typecheck` → exit 0. `pnpm architecture:check` → exit 0. `pnpm docs:check` → "No problems". `pnpm build` → exit 0.
- First run with the change: 327/336, 9 failures: five loading-state tests (prefetching rows only on hover delayed the route skeleton; that change was reverted), one deals test asserting the old empty-amount message (updated), and two suites whose test containers never became healthy (passed on rerun).
- Final run, after `pnpm build`: `pnpm test` → exit 0; database 4/4; API, web and workspace 344/344, 0 fail (590 s). `pnpm lint`, `pnpm typecheck`, `pnpm architecture:check` and `pnpm docs:check` → exit 0.
Browser verification (Playwright, production build, the owner's local workspace, nothing saved): sign-in lands in the workspace and again in the last-used one; unknown address and malformed record and workspace IDs; record tab titles on four record types; discard confirmation (focus on "Keep editing", input kept, focus returned); email-or-phone reported on the first submit; empty amount message; list/board switch stays in place; closed stage labels; no horizontal overflow at 390 px on members, contacts, leads, deals, board and pipelines. The similar-company warning has no convertible lead locally and is covered by the new test. Home for a set-up workspace shows the shortcuts at 1480 and 390 px, and the checklist text never appears during the load.
Slow 4G (before → after, time until the page is complete): sign in 6.6 s → 5.4 s; revisit within 30 s about 0.7 s with a skeleton → about 0.1 s without; company detail 2.0 s → 1.3 s; list to board 2.1 s → 1.3 s (first response 760 ms → 55 ms); next list page 1.4 s → 0.7 s (first response 790 ms → 80 ms). The blank gap on the first visit to Leads and Deals is gone. Cold load is unchanged (about 5 s, 441 KB of static files).
Manual test steps: sign in with a user who has several workspaces → the last used one opens; register a new user → onboarding. Type in "New contact" and press Escape → "Discard your changes?". Open `/anything` → "Page not found". Open Home in a set-up workspace → shortcuts, no checklist; in a new workspace → "Get started with Folio".
Security and performance notes: the last-used workspace ID is kept in local storage per user and is used only if the server lists it for that user; workspace pages authorize as before.
Open items and blockers: [OPEN] earliest allowed date for an activity's time and a deal's expected close date (year 1000 and year 1 are accepted today; owner decision). Not fixed on purpose: list rows are still prefetched. A server-side default workspace across devices would need a schema change. Not tested by hand: drag and drop, Manager and Rep roles, email links.
Uncommitted: no; committed on `dev` at the owner's request with the D78 work and `design/mockups`. Not pushed.
Next proposed step: owner review of D79 and the date decision.

### 2026-12-11 · D80 earliest date for activities and expected close dates · REVIEW

Summary: At the owner's decision, an activity's time and a deal's expected close date must be 1 January 2000 or later. This closes the open item of the D79 entry.
Files changed:
- Updated: `packages/contracts/src/{customers,engagement,sales}.ts`; `apps/web/features/engagement/activity-timeline.tsx`; `apps/web/features/sales/deal-form.tsx`; `docs/openapi/modules/{engagement/paths,engagement/schemas,sales/schemas}.yaml` and the generated bundle and client types; the Engagement and Sales specifications and acceptance criteria; `docs/{decisions,progress,README}.md`, this log.
- Updated, tests (cases added, none changed): `activities`, `deals`, `activities-browser`, `deals-browser`.
Migrations: none.
Checks:
- `pnpm api:lint`, `api:bundle`, `api:generate`, `api:check` → exit 0. `pnpm api:diff HEAD` → no breaking schema changes (the stricter dates are a behaviour change that the diff does not see).
- `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check` → exit 0.
- The four affected test files → 36/36.
- `pnpm test` after `pnpm build` → exit 0; database 4/4; API, web and workspace 344/344, 0 fail (618 s).
Manual test steps: New deal with expected close date 31 December 1999 → "Choose 1 January 2000 or later."; 1 January 2000 → saved. Log an activity dated 1999 → the same message.
Security and performance notes: none.
Open items and blockers: any earlier dates already stored stay as they are.
Uncommitted: yes, all of the above.
Next proposed step: owner review.

### 2026-12-11 · D81 shadcn controls, board dragging and loading skeletons · REVIEW

Summary: At the owner's request, every form control is a shadcn component, the deals board drags with `@dnd-kit/core` and scrolls itself, and every screen has a loading placeholder with its own layout. Also fixes a D79 omission: on Leads and Contacts, search and filter changes still waited for the server before the address changed.
Files changed:
- New: `apps/web/components/ui/{input,textarea,select,checkbox,radio-group,popover,calendar}.tsx`; `components/shared/{date-field,search-input,page-size-select,skeletons}.tsx`; the list shapes in `features/{customers,leads,sales}`; `features/sales/board-skeleton.tsx`; `app/w/route-skeleton.tsx`; `loading.tsx` for the record pages and the Members, Teams and Pipelines settings; `apps/api/tests/controls.mjs`.
- Updated: the web features and shared form components that used native controls or generic placeholders; the four list routes moved into `(list)` route groups; `apps/web/package.json`, `pnpm-lock.yaml`; `apps/web/DESIGN.md`, `docs/{ui-ux,decisions,progress,README}.md`, this log.
- Updated, tests: `activities-browser`, `board-browser`, `companies-browser`, `deals-browser`, `leads-browser`, `pipelines-browser`, `tenancy-members-browser`. Steps that drove native selects, drag events and radio labels now drive the new controls and expect the same outcomes; a check that read a native select's value now reads the text it shows. Also, the arrow key on the activity type tabs is now held for 80 ms, because the Radix radio group chooses a tab only while the key is down.
- Added, tests: board auto-scroll to both edges, a drop on a column header, Escape, a release beside the board, and a second move while the first is saving.
Dependencies: `@dnd-kit/core` 6.3.1, `react-day-picker` 9.14.0.
Migrations: none. API contract: unchanged.
Checks:
- `pnpm lint`, `pnpm typecheck`, `pnpm architecture:check`, `pnpm api:check`, `pnpm docs:check`, `pnpm build` → exit 0.
- `pnpm audit --audit-level high` → 6 moderate, 0 high.
- `pnpm test` → database 4/4; API, web and workspace 343/344 (578 s). The one failure was `deals-browser`: connection refused to the test's own web server. Run alone, it passed 1/1. An earlier run failed the same way in `loading-states-browser`, which also passed alone; the cause is not identified.
- Screenshots in Chromium of each placeholder beside its loaded screen: 16 screens at 1440 px, 4 at 390 px; no page errors, no sideways overflow.
Manual test steps: with the network throttled, open each section and a record → the headings, column names and field labels stay while the data shimmers. Open a deal board in a narrow window and hold a card at the right edge → the board scrolls; press Escape → the card does not move.
Not verified: touch dragging on a real device; screen readers; browsers other than Chromium; the new select and calendar popups were not inspected by eye.
Security and performance notes: none.
Open items and blockers: the intermittent test web server failure above.
Next proposed step: owner review.

### 2026-12-11 · M05-C05, M06-C01, M06-C02 · APPROVED

The owner approved the previous chores on 2026-12-11 ("mark previous done"): M05-C05, M06-C01 with D75, and M06-C02 with D76. Progress, README and the decision register are updated.

### 2026-12-11 · M06-C03 Tasks, assignee policy, My Tasks (with D82, D83) · REVIEW

Summary: Members create tasks on any lead, contact, company or deal they can see. Each task has a title, an optional description, a due time, a priority (Normal by default) and an assignee allowed by BR-ENG-013. Whoever can see a task may edit, reassign, complete, cancel and reopen it (BR-ENG-014), and every change is audited. Each record page has a Tasks panel. My Tasks (`/w/{id}/tasks`) groups the member's open tasks into Overdue, Today and Upcoming on the workspace time zone's calendar. The UI follows `design/mockups/tasks.html` and the record-rail Tasks panel of the record mockups. Two owner requests during the session:
- The task details panel was brought closer to the prototype.
- Every time in the app is now shown on the 12-hour clock, as in the prototype (D83).

Files changed:
- New, API: `apps/api/src/engagement/{tasks,targets}.ts`. `targets.ts` holds the target helpers that activities and tasks now share.
- New, database: `packages/database/migrations/0023_tasks.sql` (generated) and `0024_tasks_rls.sql` (RLS, no DELETE or TRUNCATE for the app role), with their snapshots.
- New, web: `apps/web/features/engagement/{my-tasks,tasks-panel,task-dialog,task-parts,record-picker,assignees}.tsx|ts` and `apps/web/app/w/[workspaceId]/tasks/{page,loading}.tsx`.
- New, tests: `apps/api/tests/{tasks,tasks-browser}.test.mjs`.
- Updated, API: Engagement `controller.ts`, `module.ts`, `types.ts` and `activities.ts` (uses the shared targets). Tenancy `permissions.ts` (`tasks.read`, `tasks.create`, `tasks.update` for all roles), `directory.ts` and `public.ts` (`memberActor`). Leads and Sales `references.ts` and `public.ts` (`summaries`). `app.ts` (strict task inputs in the legacy document).
- Updated, database: `packages/database/src/schema/engagement.ts` and `tests/foundation.test.mjs` (25 migrations, `tasks` table).
- Updated, contract: `packages/contracts/src/engagement.ts`; `docs/openapi/modules/engagement/{paths,schemas}.yaml`, `openapi.yaml`, `shared/{parameters,responses}.yaml`. Regenerated by command: `docs/openapi/generated/openapi.json`, `packages/api-client/src/generated/schema.ts`, `docs/openapi.json`, `packages/contracts/openapi.d.ts`.
- Updated, web: the four record detail pages (Tasks panel in the rail and in their skeletons); `app-shell.tsx` (a "My tasks" link under Workspace); `engagement/{api,queries,time,public}.ts` and `activity-timeline.tsx` (exports `DescriptionField`); `components/shared/date-field.tsx` and the deal history times (D83); `apps/web/DESIGN.md`.
- Updated, tests: `tenancy-permissions` (the three new permissions and seven routes); `shell-browser` (the nav now lists "My tasks"); `activities-browser` (expected times on the 12-hour clock, D83).
- Updated, docs: `decisions.md` (D82, D83; D75 and D76 accepted in the register), `progress.md`, `README.md`, this log.

Migrations: `0023_tasks` creates `tasks`, with:
- composite foreign keys to the four targets and to the assignee and creator memberships;
- checks for exactly one target, the priority and status values, each finishing time set exactly with its status, and the title and description bounds;
- the My Tasks index and one index per target.

`0024_tasks_rls` adds the fail-closed tenant policy and revokes DELETE and TRUNCATE from the app role. Forward-only, with no data change to existing tables.

API contract (base revision `5a6ac03`): `listTasks`, `createTask`, `getTask`, `updateTask`, `completeTask`, `cancelTask`, `reopenTask`. The `ASSIGNEE_NOT_ALLOWED` code is added to the 400 description. `pnpm api:diff HEAD` → no breaking changes.

Checks:
- `pnpm api:lint`, `api:bundle`, `api:generate`, `api:check` → exit 0; the bundle is reproduced and matches the migration baseline.
- `pnpm build`, `pnpm typecheck` (9/9), `pnpm lint`, `pnpm architecture:check` (2/2), `pnpm docs:check` → exit 0. `architecture:check` first caught a web feature cycle (engagement → customers → engagement). It was fixed by giving Engagement its own assignee-options hook.
- `pnpm audit --audit-level high` → 6 moderate, 0 high (unchanged).
- `node --test apps/api/tests/tasks.test.mjs` → 18/18 (one parent, 17 subtests), every response validated against the bundled contract. The 401-character `targetName` case was added afterwards and passes in the targeted rerun below.
- `node --test apps/api/tests/tasks-browser.test.mjs` → 1/1.
- `pnpm test` (full suite, first run) → 356/363. Database tests passed.
  - Two are app-shell nav assertions that listed the navigation before "My tasks"; the expected lists now include it.
  - One is the Swagger parity test, stale because I changed `targetName`'s maxLength to 401 during the run and regenerated afterwards.
  - The rest are connection-refused errors from the test web server (the shell breadcrumb subtest, `timeline-browser`, the workspace home-page fetch), the intermittent problem recorded under D81. They occurred while I ran `next typegen` during the suite.
- Targeted rerun after regenerating and rebuilding: `tasks`, `tasks-browser`, `activities-browser`, `timeline-browser`, `shell-browser`, `deal-moves-browser`, `deals-browser`, `tenancy-permissions`, `tests/workspace.test.mjs` → 55 tests. 53 passed. The 2 that failed were the new 12-hour expectations: one assertion assumed a plain space before AM/PM (ICU uses a narrow no-break space), and the full date had a comma after the weekday. After both fixes, `tasks-browser` and `activities-browser` → 2/2.
- A full `pnpm test` was not rerun after the last fixes, for time. The files the late changes touch were rerun as listed.

What the browser test proves (Chromium, TC-ENG-008, task part):
- The Tasks panel on all four record pages, with its empty state.
- Required markers on Title, Due and Assignee. An empty title and an empty due time are refused in place, and nothing is sent.
- The server's `ASSIGNEE_NOT_ALLOWED` shows on the Assignee field, and the input is kept.
- A Rep's assignee choice is fixed to themselves.
- A typed wall time is stored in the workspace zone. A 12-hour entry ("11:50 PM") is stored as the right instant.
- The checkbox completes and reopens, and logs no activity.
- `<img onerror>` in a title is shown as text (AC-ENG-036).
- My Tasks at a fixed clock of 23:45 New York time on the night before the March 2027 daylight-saving change:
  - 23:30 and the day before are Overdue; 23:55 is Today; 00:15 tomorrow and 03:30 EDT are Upcoming (AC-ENG-022);
  - the header reads "5 open tasks assigned to you. Times in EST.".
- The High filter, inline cancel, inline complete, "Show completed", the details panel beside the list (first task by default), and edit from the panel.
- A new task on a record chosen in the dialog, assigned by the Owner to a Rep.
- AC-ENG-018: after the lead moves away, the Rep still sees the task, with "A record you can't open" and no link or name.
- On narrow screens the details open over the list only when a task is tapped, never on a resize (a bug found in screenshots and fixed).
- The empty state "Nothing due. Nice.".
- No sideways scroll from 320 to 1440 px, no page errors and no browser dialogs.

Visual check by eye against `tasks.html` and the deal mockup's rail, using screenshots at 1440 and 375 px of My Tasks, the details over the list on a phone, the deal page's Tasks panel, and the empty states. The layout, groups, row anatomy, badges, chips and details panel follow the mockup.

Deviations (D82):
- No Mine/Unassigned tabs: unassigned tasks only exist from M07-C04.
- No reminders section: M06-C04.
- No nav count and no "Undo" in toasts.
- The assignee hint is worded differently.
- "On" shows the record and its kind, not the lead's company.

Manual test steps:
1. As a Rep, open a deal you own and choose "Add task". Title, Due and Assignee carry red asterisks, and Assignee is fixed to you. Add a High task due tomorrow at 4:00 PM. It appears in the panel with "High" and the time in the workspace zone.
2. Tick its checkbox → "Task completed.", struck through, "Completed {date}". Untick → reopened.
3. Open My Tasks from the sidebar. The task is under Today or Upcoming, with the details panel on the right. "Cancel task" removes it from the list; "Show completed" lists completed tasks.
4. As an Owner, create a task on a Rep's lead and choose another Rep who cannot see it as assignee → "This member can't see this record. Choose someone who can." on the Assignee field.
5. Swagger: open `http://127.0.0.1:3001/api/docs` and find the seven task operations under engagement. As in M06-C01, mutations from Swagger's own origin are refused with 403 (Origin check).

Security notes (self-review):
- Tenant isolation: every query filters by `workspace_id` inside the workspace unit of work, with RLS on `tasks` that fails closed. A test shows that without the setting, or with another workspace's setting, no task rows are visible. The composite foreign keys keep targets and members in the same workspace.
- Authorization:
  - The pipeline checks the permission, and the service re-reads the caller's role under its own transaction (a demoted Manager is refused at once, tested).
  - Hidden tasks and targets are 404 everywhere, never 403.
  - Reps and Managers cannot list tasks beyond their own or one visible record.
  - The assignee's membership is share-locked while it is checked, so a concurrent deactivation cannot slip in.
  - The refusal wording reveals nothing about other workspaces.
- CSRF and Origin are enforced on all five mutations; 401 without a session (AC-ENG-038, tested).
- Input: strict Zod schemas at the boundary (unknown fields → 400), with database checks behind them.
- The audit records descriptions as changed without their text. A failed audit write rolls the change back (tested).
- Output: React renders every value as text; no `dangerouslySetInnerHTML`.
- Not examined: rate limiting on task routes. There is no per-user API limit yet (SEC-05, M09).

Performance notes:
- My Tasks and the record panels read through their own indexes.
- An Owner or Admin listing every task with no assignee or record filter sorts by due time without a matching index. No screen does this.
- Pages hold at most 100 tasks; target names cost one query per owner per page.
- Not measured (M09).

Code-review follow-ups fixed in this session:
- `targetName` maxLength 400 → 401 (two 200-character names and a space), with a regression test.
- The narrow-screen dialog opening on a resize.
- The web feature cycle.
- The 12-hour formatting details.

Open items and blockers:
- D82 and D83 await the owner.
- Proposed amendment to the traceability matrix: add TC-ENG-008 to REQ-ENG-006 (D82 item 10).
- The intermittent test web server failure (from D81) is still unexplained.

Not verified:
- Screen readers.
- Browsers other than Chromium.
- Touch on a real device.
- The Swagger UI, which was not opened by hand this session.

Uncommitted: yes, all of the above.

Next proposed step: owner review of M06-C03 with D82 and D83; then M06-C04 (reminders).

### 2026-12-12 · M06-C03 · DONE

Approved in advance by the owner (D84), with D82 and D83. Evidence is in the entry above.

### 2026-12-12 · M06-C04 Reminders, generations, limits (with D85) · DONE, approved in advance by the owner (D84)

Summary: An open task carries up to 5 scheduled reminders. Members add them with a new task or later, move them and remove them. Completing, cancelling or reassigning a task cancels its scheduled reminders with a reason. Each reschedule raises the reminder's generation, which delivery (M07-C02) will check. Nothing sends reminders yet.

Files changed:
- New: `apps/api/src/engagement/reminders.ts`; `packages/database/migrations/{0025_reminders,0026_reminders_rls}.sql`; `apps/api/tests/{reminders,reminders-browser}.test.mjs`.
- Updated, API and data: Engagement `tasks.ts`, `controller.ts`, `types.ts`; `app.ts`; `packages/database/src/schema/engagement.ts`; `packages/contracts/src/engagement.ts`.
- Updated, contract: `addReminder`, `rescheduleReminder`, `cancelReminder`; `reminders` on `Task` and `CreateTaskInput`; `TASK_NOT_PENDING`. Regenerated files by command.
- Updated, web: task dialog, My Tasks details, `date-field.tsx` (`hideLabel`), `lib/cn.ts`.
- Updated, docs: D85, WF-08 step 3, Engagement §F and §N, AC-ENG-022's test (TC-ENG-008, D82 item 10), traceability matrix.

Migrations: `0025_reminders` creates the table with a composite key to its task and checks for status, reason, sent time and generation. `0026_reminders_rls` adds the fail-closed tenant policy and removes DELETE and TRUNCATE from the app role. Forward-only; existing tables are untouched.

Checklists:
- Implementation: contract first; task row locked before reminders; task version raised by each change; limits checked by the server clock; one audit entry per reminder change; reminders saved with the task in one transaction.
- Security: tenant filter plus RLS; another workspace's task cannot carry a reminder; hidden tasks are 404; 401 without a session; CSRF and Origin on the three commands; strict input; no text in audit entries.
- QA: both time limits and just inside them; the sixth reminder; concurrent additions; stale version; sent, cancelled, foreign and unknown reminders; wrong callers; malformed input; failed audit writes; the 20-item bound; dialog errors with nothing sent; a partly saved edit; 320 to 1440 px.

Checks:
- `pnpm api:lint`, `api:bundle`, `api:generate`, `api:check` → exit 0. `pnpm api:diff HEAD` (base `8c217bc`) → no breaking changes.
- `pnpm typecheck` (9/9), `pnpm lint`, `pnpm architecture:check` (2/2), `pnpm docs:check`, `pnpm build` → exit 0.
- `node --test apps/api/tests/reminders.test.mjs apps/api/tests/tasks.test.mjs` → 33/33.
- `node --test` on `reminders-browser`, `tasks-browser`, `tenancy-permissions` → 11/11. `pnpm --filter @folio/database test` → 4/4.

Found and fixed: the small primary button ("Complete" on My Tasks) showed dark text on blue since M06-C03. The class helper `cn` took the `text-meta` size for a colour and dropped the white label. Fixed in `lib/cn.ts`, with a browser assertion.

Security and performance notes: reading a page of tasks costs one more query for its reminders. Rate limits on workspace routes are still missing (SEC-05, M09).
Not verified: screen readers; browsers other than Chromium; the Swagger UI by hand.
Uncommitted: no.
Next step: M06 milestone check (full suite and browser walk-through), then M07-C01.


### 2026-12-12 · Root web development script · REVIEW

Added the root `pnpm dev` shortcut in `package.json`. Run it from the checkout root and edit a web component to see Fast Refresh. The API runs separately.

Verified `pnpm.cmd dev --port 3197` reached Next.js Ready and stopped the test server manually. Browser refresh was not exercised. No dependencies, migrations or application logic changed. The script and this entry are ready for review.

### 2026-12-12 · M06 full test suite

`pnpm test` on the M06 build: database 4/4; API, browser and workspace 378/379. The failure was `reminders-browser`: after a page load, "Sent" never appeared in the task details within 30 seconds. It passed in 9 repeats (4 alone, 4 at once, 1 with `next typegen` running beside it). The cause is unknown; other work was running on the machine at the time, but that is not shown to be the reason. The test now prints what the page shows when it fails. Watch for it in the M07 suite.

### 2026-12-12 · M07-C01 Relay, consumers, failure records, reconciliation (with D86) · DONE, approved in advance by the owner (D84)

Summary: Events saved with a change now reach their handlers. The worker is a running service: it relays the outbox every second, runs handlers with retries, records the ones that give up, and repairs lost jobs every 5 minutes. No product feature uses it yet; reminders (M07-C02) are the first.

Files changed:
- New: `apps/api/src/platform/{events,consumer,relay,queues,jobs,log,runtime}.ts`, `apps/api/src/worker.ts`, `apps/api/src/operations/replay.ts`, migrations `0027_event_processing` and `0028_event_processing_rls`, `infrastructure/postgres/relay-role.sql`, `apps/api/tests/events.test.mjs`.
- Updated: Platform `database`, `errors`, `mail`, `module`, `outbox`, `public`, `request-context`; `packages/config/src/env.ts`; `packages/database/src/{pool,schema/platform}.ts`; `apps/worker`; Compose files, staging scripts and example settings; the architecture, workspace and foundation tests; documents listed in D86.

Migrations: 0027 creates `processed_events` and `event_handler_failures`. 0028 adds tenant policies, the global-event policies and the relay's narrow rights; it stops with instructions when the role is missing. Both are additive.

Checklists:
- Implementation: lease and `SKIP LOCKED`; marker inserted before the effect in one transaction; email sent outside any transaction; stable job IDs; bounded waits on Redis; clean shutdown.
- Security: tenant context plus RLS on every read; a job naming another workspace finds nothing; the relay role is refused on every business table and on payloads; codes only in logs, failures and Redis; the health port is loopback by default and unpublished in staging.
- QA: crash between queue and mark; three deliveries at once; a handler failing halfway; malformed and forged jobs; five attempts with growing delays; two replays at once; replay and relay while Redis is away, from a cold start; lost Redis data; shutdown during a job; missing credentials.

Checks:
- `node --test apps/api/tests/events.test.mjs` → exit 0: all 17 scenarios, covering AC-PLT-016 to 023.
- `pnpm --filter @folio/database test` → 4/4. `tests/workspace.test.mjs` → 5/5. `health` and `platform` tests → pass. `reminders-browser` → pass.
- `pnpm typecheck` (10/10), `pnpm lint`, `pnpm architecture:check` (2/2), `pnpm docs:check`, `pnpm api:check` → exit 0. The API contract is unchanged.
- `pnpm audit --audit-level high` → no high or critical advisory (6 moderate, all in test and build tools that were already there).
- `bash infrastructure/staging/rehearse-local.sh` → REHEARSAL PASSED, worker healthy at 57 MiB of 192.

Found and fixed: the first version of the queue client sent a command before its connection was open and then never recovered, so nothing would have been published. The connection is now awaited for at most 2.5 seconds, and a queue whose setup failed is replaced.

Changed tests: the workspace test that expected the worker to exit now expects it to stay running and answer its health check, because that is the new behaviour.

Manual test: run `pnpm --filter @folio/worker start`, open `http://127.0.0.1:3002/health/ready` (200), stop Redis and open it again (503 within seconds), start Redis (200). Win a deal and look at `outbox_events`: the row turns `PUBLISHED`.

Not verified: the full suite after this chore (it runs once, at the end of M07); a real server; graceful stop by signal on Linux (the in-process stop is tested); shutdown while Redis is away.
Local changes: the development database has the new role and migrations 0025 to 0028, and `.env` has `RELAY_DB_PASSWORD`.
Next step: M07-C02.

### 2026-12-12 · M07-C02 Reminder delivery (with D87) · DONE, approved in advance by the owner (D84)

Summary: A due reminder is emailed to the task's assignee. Just before sending, the worker checks again that the reminder is current, the task is open, and the assignee is active and can still see the record. Otherwise it cancels the reminder with a reason. A failing provider is retried five times, then the reminder shows as Failed. Reminders lost from the queue are found again within minutes.

Files changed:
- New: `apps/api/src/engagement/{reminder-delivery,when}.ts`, `apps/api/src/tenancy/delivery.ts`, migration `0029_reminder_delivery_rls`, `apps/api/tests/reminder-delivery.test.mjs`.
- Updated: Engagement `tasks`, `reminders`, `module`; Tenancy `directory`, `module`, `public`; Identity `directory`; Platform `database`, `consumer`, `jobs`, `runtime`; `worker.ts`; staging Compose file; architecture and foundation tests.

Migration: 0029 adds one read-only policy on `reminders`. Additive.

Checklists:
- Implementation: task locked before reminder, as in every reminder command; nothing held open during the send; stable job ID for each generation; attempts stored.
- Security: tenant context in every delivery; the cross-workspace setting shows due reminders only and cannot write; member addresses are reachable from the delivery code alone, which an architecture test enforces; the email carries the title, due time and link only.
- QA: rescheduled twice; old generations; finished and reopened task; inactive assignee; lost sight of the record; provider down for good and for a while; a change during the send; early, forged and malformed jobs; ten minutes without a worker; all Redis data lost; a workspace waiting for erasure; daylight-saving times.

Checks:
- `node --test` on `reminder-delivery`, `reminders`, `tasks`, `events`, `reminders-browser` → 70 passed, 0 failed. This covers AC-ENG-024 to 031 and the email part of AC-ENG-036. One reminder ran on the real clock.
- `pnpm --filter @folio/database test` → 4/4. `tests/workspace.test.mjs` → 5/5. `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check` (3/3), `pnpm docs:check` → exit 0.
- `bash infrastructure/staging/rehearse-local.sh` → REHEARSAL PASSED.

Found and fixed: a job that ran early reported "service unavailable" instead of its own reason.

Manual test: start Mailpit (`--profile mail`), the API, the web app and the worker. Add a task with a reminder two minutes ahead, then open `http://127.0.0.1:58025`: the email arrives at that time, and the task details show "Sent".

Not verified: delivery through a real provider (M07-C03 and D11). In production mode the local mail adapter refuses to send, so on staging every reminder would end as Failed until a provider is set up.
Next step: M07-C03.

### 2026-12-12 · M07-C03 Email adapter and event-based mail (with D88) · DONE, approved in advance by the owner (D84)

Summary: Every email now leaves through the worker: sign-up, password reset, invitation and reminder. A short mail outage no longer fails a sign-up or loses an invitation. The adapter works with any SMTP provider; choosing one (D11) is the owner's decision and only fills in settings.

Files changed:
- New: `apps/api/src/platform/mail-content.ts`, `apps/api/src/tenancy/invitation-mail.ts`, migration `0030_identity_events_rls`, `apps/api/tests/{mail.test,certificate}.mjs`, `infrastructure/staging/rehearsal.compose.yaml`.
- Renamed: `apps/api/src/auth/local-mail.ts` to `identity-mail.ts`.
- Updated: Platform `mail`, `outbox`; Identity `registration`, `directory`, `module`; Tenancy `invitations`, `module`; Engagement `reminder-delivery`; `packages/config`; contract texts of `register` and `forgotPassword`; staging files; documents listed in D88.

Migration: 0030 lets the application add Identity events without a workspace. Additive.

Checklists:
- Implementation: event saved with the change; secret made when sending; nothing held open during a send; 10-second limit.
- Security: no link in events, jobs, audit, logs or readable storage, each searched by a test; encrypted connection with a trusted certificate; login required in production; the API has no mail login; addresses never appear in errors; markup and header tricks stay text; password recovery still answers the same for every address.
- QA: mail away during sign-up and invitation; a newer link ending the older; wrong password; no encryption offered; untrusted certificate; no server; bad settings; accepted, revoked or expired invitation.

Checks:
- `node --test apps/api/tests/mail.test.mjs` → 5/5 (AC-PLT-024, 025).
- `node --test` on `teams-invitations`, `registration`, `reminder-delivery`, `events`, `deal-moves`, `tenancy-members-browser`, `auth-ui-browser`, `proxy-operator` → 85 passed, 0 failed.
- `pnpm --filter @folio/database test` → 4/4. `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check`, `pnpm docs:check`, `pnpm api:lint`, `pnpm api:check` → exit 0. `pnpm api:diff HEAD` → no breaking changes.
- `pnpm audit --audit-level high` → no high or critical advisory.
- `bash infrastructure/staging/rehearse-local.sh` → REHEARSAL PASSED, including a sign-up over HTTPS whose email arrived over an encrypted, authenticated SMTP connection.

Changed tests, because the behaviour changed on purpose (D88): registration with mail away answers 201 and the email arrives later (was 503); a failed invitation email is retried by itself (was: only a resend helped); the reminder email has an HTML part, whose title must be escaped (was: no HTML part). The search for leaked links now covers events and queues.

Manual test: start Mailpit, the API, the web app and the worker. Register, then open `http://127.0.0.1:58025`. Stop Mailpit, register another address (it succeeds), start Mailpit: the email arrives within about a minute.

Not verified: a real provider, its spam handling and its limits (needs D11); the email's look in real mail programs.
Still open before production, for the owner: D11, I-1 (registration reveals that an address has an account) and I-2 (check against leaked passwords).
Next step: M07-C04.

### 2026-12-12 · M07-C04 Onboarding task and failed-event replay (with D89) · DONE, approved in advance by the owner (D84)

Summary: When a deal is first won, its owner gets one task, "Onboard: {deal title}", due seven days later. If the deal has no active owner, the task waits in a new Unassigned tab of My Tasks, where an Owner or Admin assigns it. An operator can list events whose handling failed and run one again.

Files changed:
- New: `apps/api/src/engagement/onboarding.ts`, `apps/api/src/operations/events-command.ts`, `apps/web/components/shared/tabs.tsx`, `apps/web/features/engagement/{unassigned-tasks,my-tasks-skeleton}.tsx`, migration `0031_onboarding_tasks`, `apps/api/tests/{onboarding,unassigned-tasks-browser}.test.mjs`.
- Updated: Engagement `tasks`, `types`, `controller`, `module`, `reminder-delivery`; Sales `references`, `public`; My Tasks, the task dialog, the record's Tasks panel, the deal page (shared tabs); the engagement contract and generated files.

Migration: 0031 adds `source` and `source_deal_id` to `tasks` and lets `assignee_membership_id` be empty for onboarding tasks only. Nothing is dropped or rewritten.

Checklists:
- Implementation: contract first; the unique source deal makes the handler safe to repeat; the owner's membership is locked while the task is created; audited as the system with the closing request's ID.
- Security: unassigned tasks are 404 for Manager and Rep, and missing from their record lists; the `unassigned` filter is refused for them; an event can only reach a close in its own workspace; the command prints IDs and codes only.
- QA: repeated event, win-reopen-win, two events at once, no owner, deactivated owner, worker stopped, titles at 200 characters and emoji, broken payloads, wrong command usage, assigning to a wrong member, edit conflict, failed load, empty list, keyboard, 320 and 1440 px.

Checks:
- `node --test apps/api/tests/onboarding.test.mjs apps/api/tests/unassigned-tasks-browser.test.mjs` → 10/10 (AC-ENG-032 to 035, TC-ENG-006).
- `node --test` on the task, reminder, deal, timeline, event, mail, health, database and workspace tests → 149 passed, 0 failed.
- `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check`, `pnpm api:check`, `pnpm docs:check` → exit 0.
- `pnpm api:diff HEAD` → reports one intended breaking change: a task's `assigneeMembershipId` and `assigneeName` may now be empty. BR-ENG-021 requires it. The web app is the only client and is updated in the same change. The contract step in CI will fail on the first push that contains this commit.
- `bash infrastructure/staging/rehearse-local.sh` → REHEARSAL PASSED, now including the `list` command inside the worker container.

Found and fixed while testing: the tab's count had no space before it, so screen readers announced "Unassigned2".

Manual test: with the worker running, win a deal as Owner. Within seconds its owner sees "Onboard: …" in My Tasks. For the unassigned case, deactivate a deal's owner, win the deal, then open My Tasks as Owner and choose Unassigned, Assign.

Not verified: screen readers; browsers other than Chromium.
Next step: M07-C05.

### 2026-12-12 · M07-C05 Daily purges (with D90) · DONE, approved in advance by the owner (D84)

Summary: Every day at 03:00 UTC the worker removes technical rows that are no longer needed: sign-in sessions and emailed secrets 30 days after they stopped working, request keys after 24 hours, finished events and their markers after 30 days. Business records and audit entries are never touched.

Files changed:
- New: `apps/api/src/platform/purges.ts`, `apps/api/src/auth/purge.ts`, migration `0032_purge_rls`, `apps/api/tests/purge.test.mjs`.
- Updated: Platform `queues`, `database`, `relay`, `module`, `public`; Identity `module`; `events.test.mjs`; Platform and Identity specifications.

Migration: 0032 adds rights only. No table changes.

Checklists:
- Implementation: one transaction for each batch of 1,000; one owner's failure does not stop the others; stops between batches on shutdown; safe to repeat.
- Security: the database itself refuses to remove a young request key, event or marker, whatever the job asks; the application still cannot delete events; logs carry names and counts only.
- QA: 29, 30 and 31 days; expired against revoked; chains of replaced sessions, also with odd clocks; 2,300 rows; two purges at once; failed, half-finished, unpublished and unheard events; a failing purge; a worker that was away at 03:00.

Checks:
- `node --test apps/api/tests/purge.test.mjs` → all passed (AC-PLT-026, TC-PLT-010), together with `events`, `reminder-delivery` and `foundation`.
- One batch against 1,000,000 sessions on a disposable PostgreSQL 16 → 0.3 to 0.7 seconds, so no index was added.
- `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check`, `pnpm docs:check` → exit 0. No API contract change.

Found and fixed while testing:
- A worker that was away at 03:00 skipped that day's purge, because registering the schedule again replaced the overdue run. It is now kept and runs on return.
- Removing a marker while its event still waits for an operator would have made reconciliation run a finished handler a second time. A marker now stays as long as its event.

Changed test: the relay role may now delete from two tables (AC-PLT-023). The test checks that it removes no young row there, and is still refused everywhere else.

Manual test: nothing to see in the product. The worker's log shows "Expired rows removed." with counts.

Next step: M07 milestone check (full suite and browser walk-through, with M06's), then M08.

### 2026-12-12 · M06 and M07 milestone check · DONE, approved in advance by the owner (D84)

Full suite: `pnpm test` → database 4/4; API, browser and workspace 441/441. `reminders-browser`, which failed once in the M06 suite, passed. Its cause is still unknown.

Browser walk-through on a disposable stack (API, web app and worker): in Chrome at 1280 px, and in Playwright's Chromium at 390 px.
- Checked: sign-up and its email, verification, sign-in, creating a workspace, logging a call with and without a subject, adding a task, the reminder editor and its unsaved-changes guard, a reminder email (sent in the second it was due), closing a deal as won, its onboarding task, the Unassigned tab and the Assign dialog. At 390 px: My Tasks, task details, the new-task form and the deal page. None scrolls sideways.
- Submitting the Assign dialog was confirmed by the browser test, not by hand.

Found and fixed:
- The owner's picture on a record showed "OY" for "Olga Owner (you)". It now shows "OO".
- The deal page did not show the new onboarding task after a win until it was reloaded. The Tasks panel now reads its list once more after 2.5 seconds. If the worker is slower than that, a reload is still needed.

Checks after the fixes: `unassigned-tasks-browser` with cases for both → passed; `tasks`, `reminders`, `deal-moves`, `deals` and `timeline` browser tests → passed; `pnpm typecheck` for the web app and `pnpm lint` → exit 0. The full suite ran before these two fixes and was not repeated.

Not checked: screen readers; browsers other than Chromium; real phones; the emails in real mail programs. They are plain text with a link, without Folio's branding.
Next step: M08-C01.

### 2026-12-12 · M08-C01 Filters (with D91) · DONE, approved in advance by the owner (D84)

Summary: Leads, Contacts, Companies and the Deals list have an "Add filter" button. It opens a builder with conditions and nested AND/OR groups. The filter is part of the address, so a link can be shared; each member sees only their own records through it.

Files changed:
- New: `packages/contracts/src/analytics.ts`; `apps/api/src/platform/query.ts`; `fields.ts` and `queries.ts` in Leads, Customers and Sales; `apps/api/src/analytics/`; `docs/openapi/modules/analytics/`; `apps/web/features/analytics/`; `apps/web/features/customers/company-choice.tsx`; `apps/api/tests/{query,filter-browser}.test.mjs`.
- Updated: the four lists with their `api` and `filters` files; the shared list placeholder; generated contract files.

Migration: none. No dependency added.

Checklists:
- Implementation: contract first; one compiler in Platform, which knows no business rule; each context keeps its fields and runs its own query; Analytics reads no table; the web app and the API check a filter with the same code.
- Security: fields and operators come from a fixed list; every value is a parameter; workspace, visibility and the archived rule stand outside the member's conditions; a cursor is tied to workspace, filter and sort; queries need the Origin and CSRF proof; text from a link is shown as text.
- QA: every limit and one past it; wrong types; hostile field names and text; equal and empty sort values; changed cursors; Rep and Manager scope; hidden companies; broken links; loading and failed fields; 20 conditions; three levels; a link that is too long; keyboard; 320 to 1440 px.

Checks:
- `node --test apps/api/tests/query.test.mjs` → 15/15 (TC-ANL-001, 002, 003, 007 and TC-PLT-011).
- `node --test` on `filter-browser` (TC-ANL-008) and the `leads`, `contacts`, `companies`, `deals` and `loading-states` browser tests → 24/24.
- `node --test` on the `leads`, `contacts`, `companies`, `deals`, `platform` and `workspace` tests → 80/80.
- `pnpm lint`, `pnpm typecheck`, `pnpm architecture:check`, `pnpm api:lint`, `pnpm api:check`, `pnpm docs:check` → exit 0. `pnpm api:diff d666de6` → no breaking change.
- Screenshots at 320 and 1440 px were looked at by hand.

Found and fixed while testing: the loading placeholder of a list was wider than the screen at 768 px, so the page could scroll sideways until the records arrived.

Manual test: open Leads as Owner, choose Add filter, set Status "is any of" New and Contacted, add a group with Source is Website or Owner is unassigned, then Apply. Copy the address into a Rep's browser: the same filter shows only that Rep's leads.

Not verified: speed with 100,000 records (M08-C04 and M09-C04); screen readers; browsers other than Chromium.
Next step: M08-C02.

### 2026-12-12 · M08-C02 Global search (with D92) · DONE, approved in advance by the owner (D84)

Summary: The header has a search over leads, contacts, companies and deals. It opens with a click or Ctrl+K, shows at most 10 of each kind, and can be used with the keyboard alone. Each member finds only records they can see.

Files changed:
- New: `apps/web/features/analytics/global-search.tsx`, `apps/api/tests/{search,search-browser}.test.mjs`.
- Updated: `search()` and the shared text match in Leads, Contacts, Companies and Deals; Platform `query`; Analytics `controller` and `types`; the analytics contract and generated files; the app header and its loading placeholder.

Migration: none. No dependency added.

Checklists:
- Implementation: contract first; each context searches its own records; lists and global search use the same fields and the same matching.
- Security: workspace and visibility come first; archived records are left out; no total and no sign of more; the text is sent in the body, so it does not reach addresses or access logs; `%`, `_` and `\` are literal; Origin and CSRF proof required.
- QA: 1, 2, 100 and 101 characters; emoji; broken text; wrong types and extra fields; 15 matches of which 4 are visible; another workspace; archived records; loading, failure and retry; an older answer arriving after a newer one; markup; a form already open; 320 to 1440 px.

Checks:
- `node --test apps/api/tests/search.test.mjs` (TC-ANL-004, AC-ANL-014 to 017 and 035) with `query`, `leads`, `contacts`, `companies` and `deals` → 91/91.
- `node --test` on `search-browser` (TC-ANL-008, AC-ANL-034), `shell`, `session-loading`, `loading-states`, `tenancy` and `home` browser tests → 57/57. After a last width change in the header, `search-browser` and `shell` passed again.
- `pnpm lint`, `pnpm typecheck`, `pnpm architecture:check`, `pnpm api:lint`, `pnpm api:check`, `pnpm docs:check` → exit 0. `pnpm api:diff HEAD` → no breaking change.
- Screenshots at 320, 768 and 1440 px were looked at by hand.

Manual test: press Ctrl+K, type two letters of a name, move with the arrow keys and press Enter.

Not verified: speed with 100,000 records (M08-C04); screen readers; ⌘K on a Mac.
Next step: M08-C03.

### 2026-12-12 · M08-C03 Dashboard (with D93) · DONE, approved in advance by the owner (D84)

Summary: A Dashboard page shows the seven defined figures for a period, a pipeline and an owner, each with its meaning. Below them are the open pipeline by stage, as a chart or a table, and the latest closed deals. Each member sees figures over their own records only.

Files changed:
- New: `packages/contracts/src/reports.ts`; `reports.ts` in Sales and Leads; `apps/api/src/analytics/{reports-controller,report-types}.ts`; `apps/web/features/reports/`; the `dashboard` route; `apps/api/tests/{reports,dashboard-browser}.test.mjs`.
- Updated: Tenancy `scope`; Platform `query`; the Sales, Leads and Analytics modules; the navigation; the Deals page, which opens its form for "Create a deal"; the analytics contract and generated files.

Migration: none. No dependency added.

Checklists:
- Implementation: contract first; each context adds up its own records; PostgreSQL adds money as decimals; days follow the workspace's clock, including clock changes.
- Security: the visibility scope is part of every sum; a member outside it is 403; another workspace's pipeline is 404; 30 reports a minute for each member.
- QA: every expected figure worked out by hand beside the fixture; the first and last moment of March; a clock change inside the period; reopened, archived and unassigned deals; no closed deals; sums past a JavaScript number; 366 and 367 days; a member who left; a restored deal in an archived stage; wrong addresses; loading, failure, too many requests; keyboard; the largest amounts from 320 to 1440 px.

Checks:
- `node --test apps/api/tests/reports.test.mjs` → all passed (TC-ANL-005 and 007; AC-ANL-018 to 026 and 029 to 031).
- `node --test` on `dashboard-browser` (TC-ANL-008; AC-ANL-032, 033), `shell`, `board`, `deals`, `home` and `session-loading` browser tests → all passed, after the change below.
- `pnpm lint`, `pnpm typecheck`, `pnpm architecture:check`, `pnpm api:lint`, `pnpm api:check`, `pnpm docs:check` → exit 0. `pnpm api:diff` → no breaking change.
- Screenshots at 320, 1024 and 1440 px were looked at by hand.

Changed test: `shell-browser` lists the navigation exactly, so it now expects "Dashboard".

Manual test: open Dashboard, choose Last month, then a member. Switch the chart to Table. Press the mark beside a figure to read what it means.

Not verified: speed with 100,000 records (M08-C04); screen readers; browsers other than Chromium.
Next step: M08-C04.

### 2026-12-12 · M08-C04 Reports, stage duration and benchmarks (with D94) · DONE, approved in advance by the owner (D84)

Summary: A Reports page shows, for one pipeline, the open deals by stage (Funnel) and how long deals stay in each stage (Stage duration), each as a chart or a table. A benchmark fills a workspace to the target size and measures lists, filters, search and reports.

Files changed:
- New: `apps/web/features/reports/{reports,funnel,report-error}.tsx`; the `reports` route; `apps/api/tests/reports-browser.test.mjs`; `apps/api/benchmarks/analytics.mjs`.
- Updated: Sales `reports.ts`; the Analytics reports controller and types; `packages/contracts/src/reports.ts`; the analytics contract and generated files; the dashboard, which now shares the funnel and the error message; the navigation.

Migration: none. No index and no dependency added.

Checklists:
- Implementation: contract first; one query in the context that owns deals; visits come from the deal history.
- Security: the visibility scope is inside the query; a member outside it is 403; another workspace's pipeline is 404; the shared report limit applies.
- QA: hand-computed averages and medians; two visits to one stage; a changed amount; lost and reopened; the first and last moment of March in New York; an unfinished visit; entries out of order; archived deals and stages; each role; wrong addresses; no deals; no pipeline; loading and failure; keyboard; 320 to 1440 px with a long stage name.

Checks:
- `node --test apps/api/tests/reports.test.mjs` → 14 of 14 (AC-ANL-026 to 031), run again after the query was made faster.
- `node --test` on `reports-browser` and `dashboard-browser` → 19 of 19; `shell-browser` passed in the run before the last style change.
- `pnpm lint`, `pnpm typecheck`, `pnpm architecture:check`, `pnpm api:lint`, `pnpm api:check` → exit 0. `pnpm api:diff` → no breaking change.
- Screenshots at 320, 768 and 1440 px were looked at by hand. Fixed: stage names squeezed to a few letters in tables on a phone.

Benchmark (TC-ANL-006), `node apps/api/benchmarks/analytics.mjs`, on the development laptop (4 cores, PostgreSQL in Docker), one request at a time, as an Owner, who sees the most. 30 rounds at the target of 100,000 records and 20 at three times that:

| Question | p50 | p95 | p95 at three times the size |
|---|---|---|---|
| List leads, newest first | 72 ms | 78 ms | 139 ms |
| List contacts by text | 141 ms | 162 ms | 340 ms |
| Filter contacts, or, by name | 82 ms | 95 ms | 238 ms |
| Filter deals, open, by amount | 69 ms | 74 ms | 176 ms |
| Search, common text | 206 ms | 246 ms | 681 ms |
| Search, one name | 221 ms | 268 ms | 521 ms |
| Search, no match | 188 ms | 221 ms | 943 ms |
| Dashboard, one year | 56 ms | 67 ms | 121 ms |
| Funnel | 27 ms | 32 ms | 109 ms |
| Stage duration, 31 days | 67 ms | 77 ms | 327 ms |
| Stage duration, one year | 231 ms | 286 ms | 736 ms |

Evidence for "no index": with trigram indexes on every searched column at three times the size, the plans held no scan of them and the times did not change beyond noise.
Changed after measuring: stage duration no longer sorts entries from before the period. A first version took 1.1 to 1.3 s at the 95th percentile on a slightly larger workspace.

Changed tests: `shell-browser` now expects "Reports". `dashboard-browser` counted a Rep's closed deals before the list had loaded; it now waits for the list and checks the same number.

Manual test: open Reports, then Stage duration, choose Last month, and switch to Table.

Not verified: many users at once (M09-C04); screen readers; browsers other than Chromium.
Next step: the M08 milestone check.

### 2026-12-12 · M08 milestone check · DONE, approved in advance by the owner (D84)

Full suite: `pnpm build`, then `pnpm test` → database 4/4; API, browser and workspace 512/512.

Browser walk-through on a disposable stack: in Chrome at 1280 px as an Owner, and in Playwright's Chromium at 390 px as a Rep.
- Checked: sign-in, the dashboard, both reports, search with Ctrl+K, and a status filter on Leads that is kept in the address. At 390 px: dashboard, both reports, leads, the filter builder and search; none of the pages scrolls sideways. The Rep saw only their own records and figures.
- The stage values on the dashboard add up to the open pipeline value, and the weighted forecast matches the sum worked out by hand.
- Nothing to fix was found.

Not checked: screen readers; browsers other than Chromium; real phones; many users at once (M09-C04).
Next step: M09-C01.

### 2026-12-12 · M09-C01 Audit log and security review (with D95) · DONE, approved in advance by the owner (D84)

Summary: Owners and Admins can read who changed what, under Settings → Audit log, with filters by kind of record, member and dates. A security review of the whole product found two missing controls and one incomplete one; all three are fixed.

Files changed:
- Audit log: Audit `list.ts`; Tenancy `audit-log.ts` and `audit-controller.ts`; `docs/openapi/modules/audit`; `apps/web/features/audit` and its route; the settings navigation; `audit.test.mjs` and `audit-browser.test.mjs`.
- Security: Identity `access.ts`; Platform `rate-limit.ts`; `apps/web/proxy.ts`, `next.config.ts`, the root layout; the staging Caddyfile; 429 in the contract of every workspace operation; `security.test.mjs` and `security-browser.test.mjs`.

Migration: none. No dependency added.

Checklists:
- Implementation: contract first; the list is one tenant-scoped query with a cursor; the general limit sits where a session is recognized; every page is rendered per request, so it can carry its nonce.
- Security: see the review below.
- QA: paging with 120 entries; a local day across the change to summer time; each role; filters that match nothing; every audited action has a readable sentence; long values; loading and failure; 320 to 1440 px. Limit: the 300th and 301st request, two users, two workspaces, Redis away.

Security review. Scope: all 85 or so workspace operations, sign-in, background work, the web app and the staging proxy, read against `docs/security.md` and threats TM-01 to TM-64.

| Finding | Where | Severity | What could happen | Result |
|---|---|---|---|---|
| No general request limit | Workspace routes; only `/auth/me` had one | Medium | One account floods the API for everybody | Fixed, tested at the boundary |
| Limits without `failClosed` were off while Redis was away | `rate-limit.ts` | Low | Reports could be asked for without limit during an outage | Fixed: counted in the process |
| No script policy; other headers only in the staging proxy | Web app | Medium | A future mistake that lets script into a page would have no second barrier | Fixed, tested in Chromium |
| The proxy's access log kept whole addresses | Staging Caddyfile | Medium | Search words, which can be names or emails, in logs | Fixed, checked against a real Caddy |

Checked by test over every workspace operation in the contract: no session, an unknown session, another workspace's Owner, a deactivated Admin, a malformed workspace ID, a missing or wrong CSRF token, a foreign origin, a body over 256 KiB, broken JSON, another content type, and fields only the server may set. Every table with a workspace enforces row security and shows the app role nothing without a workspace.
Checked by reading: no raw HTML rendering or `eval`; every raw SQL fragment is a fixed text; secrets are stored as hashes; links accept only http and https. `pnpm audit`: 6 moderate findings, all in the test-only `testcontainers`; none high or critical.
Already known and waiting for the owner: sign-up reveals whether an account exists (I-1); no check against leaked passwords (I-2).

Checks:
- All browser suites plus `platform`, `health`, `registration`, `reports`, `duplicate-hints`, `tenancy`, `tenancy-permissions` and `security` → 210 of 210.
- `audit.test.mjs` → passed (AC-AUD-009 to 012).
- `pnpm lint`, `pnpm typecheck`, `pnpm architecture:check`, `pnpm api:lint`, `pnpm api:check`, `pnpm docs:check` → exit 0. `pnpm api:diff` → no breaking change.
- The Caddyfile in a real Caddy with stand-in services: each header arrives once, and a search word, a cookie and a referring address are not in its log.

Changed tests: `tenancy-permissions` counts 16 Tenancy routes instead of 15. The shared test stack raises the general limit; `security.test.mjs` tests the real value.

Watch: `loading-states-browser` failed once in a busy run because a lead was not on the list within 30 seconds. It passed in three repeats and in the run above. The cause is unknown.

Manual test: as an Owner open Settings → Audit log, filter by a member and open an entry. As a Manager the tab is not there, and its address shows no entries.

Not checked: the criteria of the other threats, which run with the full suite at the end of M09; a penetration test by someone else; the server, its secrets and backups (M10); HSTS (M10); browsers other than Chromium.
Next step: M09-C02.

### 2026-12-12 · M09-C02 Logs, metrics, traces and alert rules (with D96) · DONE, approved in advance by the owner (D84)

Summary: The API and the worker write one JSON line per request, event and job, count and time what matters, and can send traces. Alert rules are ready to load once hosting is chosen. None of it holds customer data.

Files changed:
- New in Platform: `failure.ts`, `gauges.ts`, `metrics.ts`, `observe.ts`, `queries.ts`, `trace-export.ts`, `tracing.ts`; `infrastructure/monitoring`; `apps/api/tests/observability.test.mjs`.
- Updated: Platform `log`, `request-context`, `database`, `relay`, `queues`, `runtime`, `mail`, `rate-limit`; `packages/database/src/pool.ts`; `main.ts`, `worker.ts`, `app.ts`; the tenancy pipeline; the staging compose file.

Migration: none. Dependencies added: pino 10.4.0, @prometheus-io/client 0.16.1, @opentelemetry/api 1.10.0, sdk-trace and resources and context-async-hooks 3.1.2, exporter-trace-otlp-http 0.302.0. `pnpm audit --audit-level high`: no high or critical finding.

Checklists:
- Implementation: one place each for lines, numbers and spans; tracing is loaded only when a collector is set; gauges are taken out before the connections they read are closed.
- Security: fields and values are filtered by the logger itself; errors by code only; metric labels are fixed words; the metrics port is not published.
- QA: see below, including a failing source, a taken port, an absent collector and the real process.

Checks:
- `observability.test.mjs` → 13 of 13. A password, a token, an email, a name and a note sent through ten requests are in no line, metric or span. The request ID is the same in the browser's answer, the line, the audit entry and the trace (AC-PLT-013).
- `promtool test rules` in Prometheus 3.5.0 → all alert rules fire when they should and stay quiet when they should not.
- `reminder-delivery`, `events`, `purge`, `mail`, `platform`, `health`, `registration`, `onboarding`, `proxy-operator`, `security`, `duplicate-hints`, `reports`, `teams-invitations`, `tenancy`, `password`, `workspace` and architecture tests → pass, after the changes below.
- `pnpm lint`, `pnpm typecheck`, `pnpm api:check`, `pnpm docs:check` → exit 0.

Found while testing and fixed: the metrics' own readiness check was counted as a request waiting for a connection, which would have raised "Pool starvation" for ever; and a scrape after shutdown opened new Redis connections.

Changed tests: `purge` reads the log through its new destination and still expects exactly one error line. `events` expects the new `purpose` on an email. `workspace` expects an unknown address to answer in the standard form.

Manual test: start the API, open http://127.0.0.1:9464/metrics, sign in with a wrong password and reload: `folio_auth_failures_total` went up.

Not verified: a real Prometheus and alert channel (D08); the alert rules for disk, certificate and backup against a real host (M10); logs of the Next.js process, which holds no customer data and keeps its own format.
Next step: M09-C03.

### 2026-12-12 · M09-C03 Concurrency, failure recovery, end to end and memory (with D97) · DONE, approved in advance by the owner (D84)

Built: `resilience.test.mjs` (12 clients at random work while Redis and PostgreSQL drop out; a longer outage; a killed worker; closing and stopping during an outage), `journey-browser.test.mjs` (one customer journey), `memory-browser.test.mjs` (memory and page speed), `pool.test.mjs` (a server that hangs up at `BEGIN`). Every criterion of categories C and R has a test, except AC-PLT-028 to 031 (erasure, M11).

Faults found and fixed:
- **A PostgreSQL connection lost at `BEGIN` never returned to the pool.** The pool of 5 could run empty until a restart, and shutdown waited for ever. Shown by a test with a pool of 2: the third request waited 5 s.
- A connection lost inside a transaction ended the whole API or worker process.
- A worker told to stop while Redis did not answer never ended (8 of 8 tries). Now at most about 22 s.
- A queue connection that failed to close stayed open, at shutdown and while running.
- Two user lookups answered 500 instead of 503 during an outage. 503s had no cause in the logs. Worker log lines named the API as their service.
- One metrics scrape could report no waiting events and an old one.
- Leads and Contacts moved while loading (layout shift 0.371 and 0.345; the limit is 0.1). Now 0.

Checklists:
- Implementation: each fix is in the one place that owns the resource; waits at shutdown are bounded; no dependency added.
- Security: a lost connection is logged without data; transactions still set tenant context in the same place; no permission or contract change.
- QA: seeded conversions and reopenings, so the checks do not depend on chance; after the disturbance every accepted record, history, audit entry and automatic task is checked; a cleanup step that never ends now fails by name.

| Check | Result |
|---|---|
| `resilience.test.mjs` | 4 of 4 runs pass after the last fix, and each process ends by itself. The last run before it failed: `app.close()` never ended |
| `pool.test.mjs` | 2 of 2; the `BEGIN` case failed before the fix |
| Full suite, 100 files and groups | 574 of 578. The 4 lines are 2 checks with their parents: the metrics fault above (fixed; `observability` then 4 of 4 runs) and the phone skeleton in `loading-states-browser`, not shown within 1 s |
| `loading-states-browser` alone | 5 of 5 complete runs. One more was invalid: the computer slept in the middle of it |
| Page speed | Largest paint 0.5 to 1.4 s, interaction 32 to 48 ms, layout shift 0 on 7 pages at 1280 px |
| Memory after 20 workspace switches | Elements and listeners flat, heap +0.6 to 0.8 MB |
| `pnpm lint`, `typecheck`, `architecture:check`, `api:check`, `docs:check` | Pass |

Not verified: the full suite after the metrics fix (it runs at the M09 milestone check); a stop by signal on Linux; layout shift for a Rep and on phones; browsers other than Chromium. The 1-second limit of the phone skeleton was missed once with three files running at the same time. That the load caused it is likely, not shown.

Manual check: start the services, stop Redis with `docker compose stop redis`, press Ctrl+C in the worker. It ends within about 25 seconds. Start Redis again; the API recovers by itself.

Next step: M09-C04.

### 2026-12-12 · Sign in and registration to the owner's reference design (D98) · REVIEW

`/login` and `/register` use the new `AuthCard`; other screens before a workspace are unchanged. Registration no longer has "Confirm password", so the tests of that field were removed or rewritten for the one password field; the auth tests also follow the new labels, headings, control sizes and the 900 px breakpoint, and gained a check that the submit button is on screen at 1280 × 720.

`pnpm test`: database 6/6; API, browser and workspace 578/580. The 2 lines are one check with its parent, "an event nobody relays makes the backlog grow old" in `observability.test.mjs` (`folio_ready{service="worker"} 1` not found). It fails the same way on its own; it does not use the web app, and this change touches no API or worker code. Not investigated further. `pnpm lint`, `typecheck`, `docs:check`, `architecture:check`: pass. Screenshots from Playwright Chromium were inspected at 375, 1280 × 720 and 1440 × 900.

Not verified: browsers other than Chromium; a real phone; screen readers. Open: the illustrations are crops of the supplied picture (right to use them and original artwork unconfirmed); no terms or privacy documents exist.

Manual check: open `/register` and `/login` at full width and narrower than 900 px; create an account and sign in.

### 2026-12-12 · Other screens before a workspace, and setup steps (D99) · REVIEW

`AuthLayout` is now the logo above one card in the sign-in style. A first workspace is followed by optional steps (stages, invitations, one lead) and a summary, using the existing create operations. New `setup-browser.test.mjs`; `tenancy-browser` and `journey-browser` skip through the steps; the auth layout checks no longer expect the brand panel.

`pnpm test`: database 6/6; API, browser and workspace 583/583. After it, one layout fix (invitation rows stack on phones): build, lint and `setup-browser` run again, pass. `typecheck`, `architecture:check`, `docs:check`: pass. Playwright screenshots inspected at 320 and 1440.

Not verified: browsers other than Chromium; a real phone; screen readers.

Manual check: register a new account, create a workspace and walk or skip the four steps; open `/forgot-password` and an invitation link.

### 2026-12-12 · M09-C04 Load test and tuning, and the M09 milestone check (with D100) · DONE, approved in advance by the owner (D84)

Built: `apps/api/benchmarks/load.mjs`, `platform.mjs` and the shared `dataset.mjs`. The TC-ANL-006 benchmark was run again.

Measured on a laptop (Intel i5-8265U, 8 threads, 16 GB, Windows, PostgreSQL in Docker) that also ran the services, the load and other programs. One workspace held 100,000 records, 20,000 activities on one company, 5,000 open deals on one board and 1 million audit entries; 20 small workspaces stood beside it. Milliseconds.

One person at a time, 30 rounds:

| Question | p50 | p95 | p99 | Target (p95) |
|---|---|---|---|---|
| First page of leads, contacts, companies | 88, 96, 48 | 105, 123, 55 | 112, 243, 61 | 300 |
| One lead, contact, company | 31, 37, 27 | 43, 56, 32 | 45, 68, 33 | 300 |
| Contact duplicate hints | 27 | 33 | 35 | 150 |
| Timeline of the busy company | 70 | 85 | 88 | 300 |
| Board with 5,000 open deals | 78 | 107 | 108 | 500 |
| Move a deal | 67 | 85 | 90 | 300 |
| Convert a lead with a company and a deal | 68 | 79 | 79 | 500 |
| Audit log, first page | 29 | 37 | 51 | 300 (was 1,702) |
| Audit log, a member without entries | 99 | 124 | 129 | 300 |
| Sign in | 118 | 157 | 167 | 1,000 |
| Search as an Owner, three kinds of text | 223 to 258 | **299 to 306** | not recorded | 300 |
| Dashboard, one year | 74 | 107 | not recorded | 800 |

Many at once, 40 s each, alternating pool sizes on the same data, two rounds each:

| Load | Requests a second | p95 with 5 connections | p95 with 10 |
|---|---|---|---|
| 100 people, an action every 5 s | 25 | 74, 70 | 83, 108 |
| 100 people, an action every 2 s | 60 | 102, 89 | 323, 83 |
| 200 people, an action every 2 s | 88 to 106 | 2,040, 1,173 | 771, 922 |

No request failed in any of these runs. Twenty people moving deals on one board, one a second each: 355 moves and 4 version conflicts, p95 177 ms, no deadlock.

Changed after measuring: the audit list uses its index; the transaction context takes one trip (empty unit of work p95 7.4 to 5.3 ms). The pool was left at 5.
Missed: search for an Owner at the full size is at the limit (221 to 268 ms on a quieter machine in M08-C04). The 2 ms targets for the unit of work (5.3 ms) and the audit entry (3.0 ms) cannot be judged here, as one trip to PostgreSQL takes 1.7 ms.

A first comparison of the pool sizes was thrown away: another session's tests ran at the same time and the machine became three times slower.

**M09 milestone check**, at `076864d` in a clone of its own, because another session was changing files in this checkout:

| Check | Result |
|---|---|
| Full suite, two files at a time | 589 of 589 (6 database, 583 others) |
| `pnpm build`, `typecheck`, `lint`, `architecture:check`, `api:check`, `docs:check` | Pass |
| `pnpm audit --audit-level high` | 6 moderate, none high or critical |
| Browser walk-through: 13 pages as Owner and Rep at 1440 and 375 px, a lead and a deal, sign in | No errors, no sideways scroll; a Rep sees own records only |

Earlier runs of the suite failed and are explained: the other session replaced the web build during one; a clean-up tool deleted every empty file in the Windows Temp folder, where the clone then was, so the web app did not build in the next. Two failures were not environment only: the metrics test read readiness before the worker's first round had ended (test fixed), and the stop of a worker while Redis was frozen took longer than 12 s once. It then ended in 9.6 s in 10 of 10 tries; closing a queue now has a limit of its own. The 1-second phone skeleton passed in this run.

After the suite, two visual fixes were made: list tables kept no border at their top corners, and a search hint was cut off in the middle of a letter. They were built and the corners were checked in the browser; the suite was not run again for them.

Checklists:
- Implementation: no dependency, migration or contract change. Each change has a measurement before and after.
- Security: tenant context is still local to the transaction and set before any other statement (tenancy and platform suites pass). TM-35 and TM-57 are updated.
- QA: a test reads the plan of the audit query and fails with the old order.

Not verified: any number on a real server; a screen reader; browsers other than Chromium; a real mix of use, as the one tested is an assumption.

Next step: M10-C01.

### 2026-12-14 · Joining from the invitation link (D101) · REVIEW

The preview answers the link holder without a session; a new `joinInvitation` creates a verified account and the membership in one transaction; the invitation page shows the workspace, inviter and role at once. The web proxy forwards the new route (the browser test found it missing). BR-TEN-016, REQ-TEN-007, the operations table and WF-02 updated.

Contract: `api:lint`, `api:bundle`, `api:generate`, `openapi`, `api:check` pass; `api:diff HEAD` reports no breaking change. `typecheck`, `lint`, `architecture:check`, `docs:check`: pass. `pnpm test`: database 6/6; API, browser and workspace 577/584. The 7 lines were the journey test (old sign-up-first path) and the list of routes outside a workspace (lacked `join`); both updated and then passed alone. The full suite was not run again after that. In Chrome: sent an invitation, opened the emailed link, set a name and password, landed in the workspace as Rep.

Security notes: a forwarded link shows the invited address and, for an address with no account, lets its holder create it. Without a session the limits are per link and per client address; the address is shared behind the proxy unless trusted proxies are set.

Not verified: Swagger UI by hand; browsers other than Chromium and Chrome; no numbered acceptance criterion was added for the join path.

### 2026-12-18 · Self-hosted Docker release stack (M10-C01, M10-C02, D102) · M10-C01 DONE, M10-C02 REVIEW

The owner will deploy the release on a host of their choice and asked for a release that runs locally in Docker. New `infrastructure/release/`: `compose.yaml` (builds the existing images, migration job before the apps, Caddy the only published service), `compose.local.yaml` (Mailpit with STARTTLS and a login, plus a certificate job), `Caddyfile` (as staging plus a configurable HSTS header), `init-env.mjs`, `local-mail-cert.mjs`, `backup.sh`, `restore.sh`, `README.md`. Also `.gitignore`, `.dockerignore`, README and D102.

Verified on Windows 11, Docker 29.10.1, Compose v5.8.1:
- `node init-env.mjs`: writes `.env`; a second run exits 1 without overwriting it.
- `docker compose up -d --build --wait`: exit 0 in 4 min 28 s from no images. `migrate` and `mail-cert` exited 0; postgres, redis, api, worker, web and mailpit healthy. Published ports: Caddy 80 and 443 only, plus Mailpit's web page on 127.0.0.1:8025 (local file only).
- `docker compose run --rm operator create-smoke-account`, then `node infrastructure/staging/smoke.mjs https://localhost` with Caddy's root CA: all 22 checks passed, again after the restore.
- Sign-up through https://localhost answered 201. The verification email ("Verify your Folio CRM email") reached Mailpit over STARTTLS with a login. `http://localhost/` answered 308 to HTTPS. HSTS is sent as `max-age=0`.
- Restore drill: `bash backup.sh` (140 KB dump, checked with `pg_restore --list`); registered a user after the backup; `CONFIRM=restore bash restore.sh <dump>` finished in 36 s with every service healthy. The user registered after the backup is gone, and the safety backup taken by the restore contains it.
- Server mode (`--domain crm.example.com` in a scratch copy): `COMPOSE_FILE=compose.yaml`, `CADDY_TLS` empty, and `docker compose config` refuses to start with "required variable SMTP_USER is missing a value".

Not verified: a real domain with automatic certificates (needs DNS and an open port 80/443); a real email provider; age encryption of backups (age is not installed here); an image vulnerability scan of these builds; Linux and macOS hosts; a browser walk-through of the release build (the HTTP flows were checked by the smoke tests and the sign-up script).

Security notes: same images, hardening (read-only root, no capabilities, no-new-privileges, non-root apps) and Caddyfile rules as staging. The API trusts X-Forwarded-For only from Caddy's fixed address 172.29.10.10. `.env` is written with mode 600 and ignored by git. The local Mailpit key stays on a private volume.

Open for the owner: the email provider (D11); where backups are copied off the server; the alert channel. M10-C03 (demo data) is not started.

### 2026-12-18 · Fictional demo data (M10-C03, D103) · DONE

`docker compose run --rm demo` creates the verified demo Owner with the new operator command `create-demo-account`, then `infrastructure/release/demo-data.mjs` loads "Fernhill & Wren" through the API. On the local stack three teammates join through their invitation emails in Mailpit. Changed: `apps/api/src/auth/operator-command.ts`, `apps/api/tests/proxy-operator.test.mjs`, `infrastructure/release/{demo-data.mjs,compose.yaml,compose.local.yaml,init-env.mjs,README.md}`, README, D103. No migration, no contract change (the loader uses existing operations only).

Verified:
- Fresh volumes, `docker compose up -d --wait`, then `docker compose run --rm demo`: exit 0 in 30 s. The Owner was created; 3 teammates joined through invitation links; 2 teams; pipeline "New business"; 12 companies; 22 contacts; 15 deals (4 won, 2 lost) plus 2 from conversions; 12 leads (2 converted, 2 disqualified); 75 activities; 19 tasks. A second run printed "already exists ... Nothing was changed" and exited 0.
- Without MAILPIT_URL (owner only, run from the host against https://localhost): the same counts, no invitations. Missing API_URL: exit 2 with "Set API_URL."
- A first run found a real rule: only a member with the Manager role may manage a team (400 `NOT_MANAGER_ROLE`). The loader now makes the Manager manage both teams.
- Browser (Playwright, Chromium, release build at https://localhost): as the Owner, desktop 1440×900: home, dashboard, deals, leads, contacts, companies, My tasks, reports, members, teams, audit log and a deal page; mobile 390×844: dashboard, deals, My tasks. As Tomás Reyes (Rep): the same pages; his My tasks shows 4 overdue and 4 upcoming, and the audit log page says only owners and admins can see it. The only failed requests on either run were the expected 401s from the session check on the login page before signing in. Screenshots checked by eye: dashboard figures (open pipeline £95,150, win rate 66.7%), deal timeline with past-dated activities by the deal owner, overdue task badges, and the worker-created onboarding tasks for won deals.
- `node --test apps/api/tests/proxy-operator.test.mjs`: 5 passed, including the new test (DEMO_ values only, empty name falls back, existing account unchanged, no password in output). `pnpm typecheck`: 10 of 10. `pnpm lint`: clean. `pnpm architecture:check`: 3 passed. `pnpm docs:check`: no problems.

Not verified: the loader against a server with a real email provider (owner-only mode was run locally); screen readers; browsers other than Chromium; the full `pnpm test` suite was not rerun (only the operator test file changed in application code).

Known limits: created and closed dates are the load time, so the sales cycle and stage durations show 0 days. A run that fails part-way leaves a partial workspace; start over with fresh volumes.

### 2026-12-20 · Design Phase 9, session S0: Post-MVP program architecture (D104–D112) · REVIEW

Summary: The owner asked for W1 to W4 before the real-customer release, with a clean, scalable design using proper patterns and principles. This session wrote the program-level architecture only (no module specification, no code, no migration): principles with enforcement, a pattern map, eight shared platform blocks, the module layering, a design for each wave, cross-cutting rules, the specification program S1 to S11 with spikes, proposed changes to approved documents (not applied) and twelve owner questions.
Files changed: created `docs/architecture/post-mvp-architecture.md`. Updated `docs/decisions.md` (appended D104 to D112, all Proposed or In review), `docs/planning/design-program.md` (Phase 9 row and status line), `docs/README.md`. No approved document was edited.
Migrations: none.
Checks: `pnpm docs:check` → exit 0, "Checked 65 documents, 93 requirements, 304 criteria, 77 test cases. No problems." (links, anchors and traceability, including the new document). Not run: the application tests, because no code changed.
Basis: read the design program, change management, session handoff, scope, post-MVP charters, module registry, domain model section 10, event catalog, metadata design, communication lifecycle, WF-04, the Platform specification (outbox, jobs, erasure, query compiler) and the audit actor type in code (`apps/api/src/audit/append.ts`) and the platform public interface.
Not verified: no provider (Gmail, Outlook, Meta, Google, TikTok, WhatsApp, Messenger, payment or captcha) was checked against official documentation; the document asserts no provider behaviour and schedules verification in S7 and S8. Performance statements are targets or spikes, not measurements. The custom-value storage choice (D107) and scanner and PDF memory use are unmeasured (spikes S-A, S-B, S-E). The memory use of a malware scanner on the small host is an expectation to be measured.
Security and performance notes: six new public trust boundaries are named (form, webhook, ingestion endpoint, API key, share link, file download) with a threat-model section required for each before its specification is accepted. D105 changes the actor and audit model and D110 adds credential storage, so both need the owner's approval before S1 is accepted.
Open items and blockers: owner decisions D104 (confirm the real-customer scope and its consequences) and D105; the twelve questions in section 13 of the architecture document, each naming the session it blocks. Unchanged and still open: hosting (D08), email provider (D11), jurisdiction and retention (W10), segments (D20).
Uncommitted: yes. New document, decisions, tracker, review log and README edits. The working tree also holds earlier uncommitted changes to `apps/api/src/platform/queues.ts`, `runtime.ts`, five test files and two untracked test files, which this session did not touch.
Next proposed step: S1 (platform extensions B1 to B8), waiting on the owner's approval of D104 and D105 and an answer to question 4 (key management).

### 2026-12-20 · Design Phase 9, S0a: lead-capture review and implementation plan · REVIEW

Summary: The owner shared a lead-capture design (one registered app per provider, independent workspace credentials, gateway → inbox → queue → adapters → normalization → leads, an Integrations page with a 7-step Meta wizard, seven tables, an eight-step roadmap). This session reviewed the post-MVP architecture against it and wrote a merged plan. No code, no migration, no edits to approved or proposed documents.
Files changed: created `docs/planning/lead-capture-implementation-plan.md`.
Findings: 12, ranked. Highest: webhook fan-in for per-app provider callbacks is not designed (F1); two workspaces claiming the same external account (F2); no default owner for integration-created leads under BR-LEA-016 (F3). Conflicts with the owner's design: build order (lead capture in W3 vs first), `modules/` folder tree vs `apps/api/src/<context>/`, and "set pipeline and stage" on leads, which have no pipeline.
Not verified: no provider behaviour (Google, Meta, TikTok) was checked against official documentation; the plan schedules this as gates V-1 to V-3. No decision was appended; five proposed decisions are listed in §8 of the plan, to append when the owner accepts it.
Open items: ten owner questions in §9 of the plan, of which 1 to 4 block phase 1 or 2.
Next proposed step: owner answers questions 1 to 4, then S1 (B1, B4 to B7) and S5.

### 2026-12-20 · Design Phase 9, S0b: communication channel design review · REVIEW

Summary: The owner shared a communication design (channel adapters, communication core, channel accounts separate from inboxes, 15 tables, a `Message` and `MessageContent` model, a capability matrix, an inbound pipeline, unified identities, events, channel → provider → account, a module tree). It was reviewed against architecture §7.4 and D112 and reconciled into one model for S7. No code, no migration, no edits to approved or proposed documents.
Files changed: created `docs/planning/communication-design-review.md`.
Findings: 17, ranked. High: personal mail stored by "find or create" (C1, D112); Leads consuming a Conversations event reverses the dependency direction (C2); conversation visibility undefined (C3); IMAP/SMTP with customer-supplied hosts is an SSRF path (C4); live chat is a new public boundary (C5). Medium includes SSE as a new network boundary needing a decision (C6) and `metadata: Record<string, unknown>` bypassing the anti-corruption layer (C7).
Not verified: the capability matrix values (WhatsApp, Messenger, email, live chat) were not checked against provider documentation; they are deferred to S7 verification notes.
Open items: eight owner questions in §6 of the review.
Owner answers (same day): matched-only mailboxes, both visibility rules, SSE, email first. Recorded as D113 (Accepted); architecture §7.3, §7.4 and §13 questions 2–3 and the review's §6 marked answered. Still open: private-inbox exception, unknown sender → lead, IMAP/SMTP, internal notes, size limits.
Owner answers (second): no private inboxes; leads from unknown senders by member action only. Recorded as D114 (Accepted); architecture §7.4 and review §3, §6 updated. Charter change (communication lifecycle "Matching") proposed, not applied. Still open: IMAP/SMTP, internal notes, size limits.
Owner (third): D104 and D105 accepted; key-encryption key from the environment (D115). Created `docs/planning/post-mvp-plan.md` as the single tracker; linked from docs/README.md. Next: S1.

### 2026-12-20 · Design Phase 9, session S1: platform extensions B1–B8 (D116) · REVIEW

Summary: Specified the eight shared blocks as a proposal document, because they change approved documents (Platform, Tenancy, Audit, threat model). Principal kinds with delegable ceilings, participant registry, blob store, safe HTTP client, secret vault (environment key, D115), public endpoint guard, inbound ledger, condition engine. 8 requirements, 10 rules, 8 test cases, 17 acceptance criteria, 15 threats (TM-65 to TM-79), 7 proposed chores (M12), and the list of changes to apply on acceptance.
Files changed: created `docs/modules/platform/extensions-specification.md`; appended D116 to `docs/decisions.md`; updated `docs/planning/post-mvp-plan.md` and the Phase 9 row of `docs/planning/design-program.md`.
Skills applied: engineering-standards, database-engineering (expand-only migrations, lock notes, constraints, RLS, indexes), api-design (no new operations; error codes; breaking-change assessment: none), security-assessment in threat-model mode. Not applicable: frontend-engineering and mockups (no UI in S1), code review (no code).
Basis: read Platform §1–§11, `apps/api/src/audit/append.ts`, `packages/database/src/schema/audit.ts`, `apps/api/src/tenancy/pipeline.ts` (member-only `ActorContext`), `apps/api/src/platform/purges.ts`, the threat model's format, and `scripts/check-docs.mjs` (criteria in this file are not yet parsed; they move into the checked files on acceptance).
Checks: `pnpm docs:check` → "Checked 69 documents, 93 requirements, 304 criteria, 77 test cases. No problems."
Self-review fixes: vault associated data (rotation must not need the plaintext); how the receive transaction gets its tenant context; null-workspace outbox events for unresolved deliveries listed as a Platform §7 change.
Not verified: performance targets in section K are proposals, not measurements. SSRF rules, crypto and RLS policies are designs, not tested code.
Open items: the delegable permission list; proposed numbers (timeouts, caps, breaker, limits, ledger row retention); inbound payload retention (W10). Waiting on hosting (D08): S3 adapter, egress proxy, blob encryption, key service.
Next proposed step: owner review of S1. Then S5 (integrations) if lead capture goes first (Q1), otherwise S2.
Owner (same day): delegable list and numbers approved, lead capture first. Recorded as D117 (Accepted); D106, D108, D109, D110 and D116 accepted. S1 applied through change management to: Platform specification (§12–§19, REQ-PLT-020–027, rules, contracts, tests TC-PLT-013–020, readiness), Platform criteria AC-PLT-035–051, Tenancy (§H principal contracts, §I delegable permissions), Audit (actor kinds, `actor_id`, `actor_label`), event catalog envelope, threat model (TB-P, TB-O, §3f TM-65–79), module registry §6, database design, deployment (secret keys, blob directory, backup scope), readiness checklist row 18 (payload retention, W10), roadmap milestone M12 (C01–C07) and traceability rows. The extensions file is now a historical record. Order changed to S1 → S5 → S8a → S2 … (architecture §11, post-MVP plan, lead-capture plan).
Checks: `pnpm docs:check` → "Checked 69 documents, 101 requirements, 321 criteria, 85 test cases. No problems." (was 93, 304, 77: the 8 requirements, 17 criteria and 8 tests are now traced).
Next proposed step: session S5 (MOD-INT integrations).

### 2026-12-20 · Design Phase 9, session S5: MOD-INT integrations (D118) · REVIEW

Summary: New module specification for integrations: provider registry and verification-note format, connections and states, sealed credentials and refresh, OAuth flow, custom webhooks, per-connection and per-provider intake with account routes, delivery hand-off to consumers, health, deliveries and replay, sync-run records, disconnect and erasure, API keys (designed, built with S8b). 11 requirements, 12 rules, 21 acceptance criteria, 9 test cases, 12 threats (TM-80–91), 12 operations plus 3 public routes, 6 tables, 4 proposed chores (M13).
Files changed: created `docs/modules/integrations/specification.md`; mockups `design/mockups/src/pages-integrations.mjs` and the built `settings-integrations.html` and `settings-integration-detail.html` (registered in `build.mjs` and the index); appended D118; updated the post-MVP plan and design program.
Skills applied: engineering-standards, api-design (existing conventions, operation IDs, envelope, errors, pagination, no breaking change), database-engineering (constraints, partial unique indexes, context-keyed policies, expand-only), security-assessment (threats TM-80–91), frontend-engineering (views, states, dialogs, accessibility), the approved mockup design system. Not applicable: code review (no code).
Mockup verification: built with `node build.mjs` (31 pages); screenshots with Playwright (Chromium) at 1440 and 390 px of both pages and the new-webhook dialog. Fixed after review: health figures wrapped 3 + 1 in the narrow column (now full width); provider descriptions cut off at 390 px (shortened); mixed button styles in the provider rows (now one style).
Self-review fix: the disconnect flow said credentials were deleted but also kept for revocation; now tokens are kept only for the revocation job and deleted after it.
Checks: `pnpm docs:check` → "Checked 70 documents, 101 requirements, 321 criteria, 85 test cases. No problems." The new module's criteria are not yet in the documentation check (its code map lists MVP modules); they are added on acceptance with the M13 chores.
Not verified: no provider was checked against its documentation (verification notes come with each adapter in S8a); performance targets are proposals; the mockups were not checked with a screen reader.
Open for the owner: BR-INT-002 (Owner and Admin only), BR-INT-005 (one route per external account), BR-INT-007 (connections survive their creator), BR-INT-009 (5-minute window, 24-hour overlap), BR-INT-010 (Admins replay failed deliveries); numbers: OAuth start limit, `ERROR` after 5 failures, queue concurrency. `[OPEN]`: API key lifetime and limits (S8b), provider brand marks.
Next proposed step: owner review of S5, then S8a (acquisition core and the first provider verification notes).
Owner (same day): all six S5 items approved. Recorded as D119; S5 applied (criteria file, documentation check module `INT`, roadmap M13-C01–C04, matrix, module registry, Tenancy permissions, database design, threat model §3g, deployment). `pnpm docs:check` → 112 requirements, 342 criteria, 94 test cases, no problems.

### 2026-12-20 · Design Phase 9, session S8a-1: MOD-ACQ acquisition core (D120) · REVIEW

Summary: Specification for capture sources, versioned mappings with a closed grammar, a mapping test that stores nothing, delivery processing into leads through Leads, submissions with attribution and duplicate matches (no submitted values kept), default owner per source, a lead's capture history, and erasure. 9 requirements, 12 rules, 15 criteria, 7 test cases, 8 threats (TM-92–99), 11 operations, 3 tables, 3 proposed chores (M13-C05–C07). Provider adapters were split into S8a-2 because each needs a verification note from official documentation first.
Files changed: created `docs/modules/acquisition/specification.md`; mockups: Lead capture section, mapping and test dialogs, and the lead created or rejection reason in the deliveries table (`design/mockups/src/pages-integrations.mjs`, rebuilt); appended D120; updated the post-MVP plan and design program.
Skills applied: engineering-standards, api-design, database-engineering, security-assessment, frontend-engineering, the approved mockup design system. Not applicable: code review (no code).
Mockup verification: rebuilt (31 pages); Playwright screenshots of the connection page at 1440 and 390 px and of the mapping and test dialogs, opened by clicking. Fixed after review: "possible duplicate" was inside the lead link; the mapping table squeezed at 390 px (now stacks); the mapping dialog lacked the email-or-phone group marker (D62).
Checks: `pnpm docs:check` (result below in the session report). The new module's criteria join the documentation check on acceptance.
Not verified: no provider documentation was read (S8a-2); performance targets are proposals; no screen-reader check of the mockups.
Open for the owner: BR-ACQ-006 (default owner, inactive → unassigned), BR-ACQ-007 (repeats create a new lead), BR-ACQ-008 (captured leads start as New, no deal), BR-ACQ-011 (tests store nothing), numbers (50 rules, 20 tests per minute, 64 KiB sample), and the proposed Leads and Customers changes.
Next proposed step: owner review of S8a-1; S8a-2 starts with the Google verification note.
Owner (same day): all six S8a-1 items approved. Recorded as D121; S8a-1 applied (criteria file, documentation check module `ACQ`, roadmap M13-C05–C07, matrix, module registry, event catalog `EVT-integrations.delivery-received.v1`, threat model §3h, database design, Leads REQ-LEA-011 and BR-LEA-016 addition and contracts, Customers contract). `pnpm docs:check` → 122 requirements, 357 criteria, 101 test cases, no problems.

### 2026-12-20 · Design Phase 9, session S8a-2 (Google): verification note and adapter (D122) · REVIEW

Summary: Read Google's official webhook pages (developers.google.com webhook overview, implementation and support; two Google Ads Help articles) on 2026-12-20 and wrote the provider note with every claim tied to a source, plus the adapter design: shared key per connection, no OAuth, `200 {}` only after commit, `503` on storage failure, no other `4XX` for valid keys, `lead_id` deduplication, draft sources on first sight of a form, suggested mapping from standard column IDs, attribution from campaign, ad group, creative and click IDs.
Files changed: created `docs/integrations/providers/google-ads-lead-forms.md`; mockups: the Google connect dialog, a "new form found" notice, and the reauthorization example moved to Meta (OAuth) because Google needs no sign-in (`design/mockups/src/pages-integrations.mjs`, rebuilt); appended D122; updated the post-MVP plan.
Verification: the research was done by a web-fetch subagent reading only official Google pages; two linked Help articles (lead download, Ads API) were not read. No page shows a last-updated date. Mockups rebuilt (31 pages) and screenshotted at 1440 and 390 px.
Not verified: HTTPS requirement, content type, timeout and retry count for `5XX`, whether "Send test data" sets `is_test`, the format of custom questions, key format limits. These need a recorded test with a real Google Ads account during the adapter chore.
Open for the owner: replay of deliveries rejected for a missing or inactive source (BR-INT-010 addition); the "Test lead from Google" label.
Next proposed step: owner review; then Meta Lead Ads (verification note first).

### 2026-12-20 · Design Phase 9, session S8a-2 (Meta): verification note and adapter (D124) · REVIEW

Summary: Applied the owner's Google decisions (D123: replay after activation, test-lead label). Read Meta's official developer pages (lead ads guides, webhooks, Page subscribed_apps and leadgen_forms references, access tokens and errors, Facebook Login for Business, access levels, leads_retrieval, data deletion) on 2026-12-20 for Graph API v27.0 and wrote the provider note and adapter design: Facebook Login for Business, one connection per Page with only Page tokens stored, per-app intake with the handshake and `X-Hub-Signature-256`, a batch split into one ledger row per notice, fetch by `leadgen_id`, code 190 → `NEEDS_REAUTH`, reconciliation and backfill, disconnect via `DELETE /{page-id}/subscribed_apps`.
Files changed: created `docs/integrations/providers/meta-lead-ads.md`; D123 applied to the Integrations and Acquisition specifications and the Google note (Approved); appended D123, D124; mockups: a "Choose Facebook Pages" picker opened from the Meta row (`design/mockups/src/pages-integrations.mjs`, rebuilt); updated the post-MVP plan.
Verification: research by a web-fetch subagent reading only developers.facebook.com. Mockups rebuilt (31 pages); picker screenshotted at 1440 and 390 px (badge text shortened and the signed-in name corrected after the first shots). `pnpm docs:check` → 75 documents, 122 requirements, 357 criteria, 101 test cases, no problems.
Not verified: the Lead object reference (404), the `pages_*` permission rows, Platform Terms, callback timeout, `time_created` filtering on the form edge, `leadgen_id` uniqueness, lead retention window, test leads. Listed as open issues 1–8 in the note; they need a recorded run with a Live-mode app and a test Page.
Open for the owner: one connection per Page; reconciliation every 6 hours over 48 hours and a 30-day activation backfill; storing checked consent keys only; a deletion instructions URL rather than a callback. Owner tasks: Meta business app, App Review, Business Verification.
Next proposed step: owner review; then TikTok (verification note first).

### 2026-12-20 · Design Phase 9, session S8a-2 (TikTok): verification note and adapter (D126) · REVIEW

Summary: Applied the owner's Meta decisions (D125: connection per Page, reconciliation every 6 hours over 48 hours and a 30-day backfill, consent box keys only, deletion instructions URL) to Integrations (optional PKCE, `pending_grant`, the account picker, `SUBSCRIBE_FAILED`, per-app batch split) and Acquisition; Meta note Approved; owner task P1 made concrete. Read TikTok's official developer portal in a browser (a plain fetch returns an empty page) and wrote the TikTok note and adapter design: per-connection callback URLs through the Subscription API, form discovery, every lead fetched through `/lead/get/` because lead webhooks have no documented signature, connections sharing one grant, revoke on the last disconnect, lead tasks in three data regions, a Send test lead action.
Files changed: created `docs/integrations/providers/tiktok-lead-generation.md`; edited the Integrations and Acquisition specifications, the Meta note, `docs/decisions.md` (D124 accepted, D125, D126), the post-MVP plan; mockups: "Choose TikTok ad accounts" picker from the TikTok row (`design/mockups/src/pages-integrations.mjs`, rebuilt).
Verification: portal pages read in Chrome on 2026-12-20 (Export leads, Subscription guide and reference, lead/get, Leads group, authorization overview, Marketing API authorization, token obtain and revoke, Accounts API webhook verification); two Help Center pages by web fetch. Mockups rebuilt (31 pages); the picker screenshotted at 1440 and 390 px. `pnpm docs:check` → 76 documents, 122 requirements, 357 criteria, 101 test cases, no problems.
Not verified: lead webhook signature, `state` echo (the browser tool hid the example URL), callback response and retries, token error codes, rate limits, region header on `/lead/get/`, time filter on lead tasks, test lead marking, exact scopes. Listed as open issues 1–8 in the note.
Open for the owner: the grant-sharing rule, fetching every lead, Send test lead, Instant Form leads only.
Next proposed step: owner review; then S2 (D117 order).


### 2026-12-21 · Correction: post-MVP documents agree with accepted decisions · REVIEW

Summary: A completeness check of the post-MVP design found five places that disagreed with accepted decisions. The owner asked for them to be fixed. Correction only (change management §3): no behaviour, rule or scope decision is new, so no decision is recorded.
Files changed: updated `docs/product/scope.md` (Post-MVP roadmap applies D104 and D117), `docs/integrations/providers/google-ads-lead-forms.md` (status line), `docs/planning/design-program.md` (Phase 9 status), `docs/README.md` ("Where we are"), `docs/governance/readiness-checklist.md` (Integrations, Acquisition, M12, M13), this log.
Migrations: none.
Checks: `node scripts/check-docs.mjs` → 76 documents, 122 requirements, 357 criteria, 101 test cases, no problems. Not run: application tests, lint and typecheck (documents only).
Manual test steps: read the Post-MVP roadmap in scope.md and compare it with D104 and D117.
Security and performance notes: none.
Open items and blockers: M12-C01 lists "M11 done" as a prerequisite, and M11 waits on W10 and the backup location (D08). Release per wave or after W4 stays open (D104 item 4). S2, S3, S4, S6, S7, S8b, S9, S10 and S11 are not specified.
Uncommitted: yes, these edits and the earlier post-MVP design work.
Next proposed step: owner review.

### 2026-12-21 · Design Phase 9, sessions S2 to S11 in one batch (D128 to D137) · REVIEW

Summary: The owner asked for the full product design, end to end, as specifications and mockups written in one batch and reviewed once, applying the documented recommendations (D128). Sessions S2, S3, S4, S6, S7, S8b, S9, S10 and S11 are written in the D117 order and recorded as Proposed (D129 to D137). The S11 consistency review found and fixed four inconsistencies in the new sessions: two B2 kinds defined by higher modules, Tenancy depending on its callers through a B2 kind, an Automation event consumed by a lower module, and an Automation action that delegated assignment of contacts, companies and deals (D117). No application code, migrations or infrastructure.
Files changed: new `docs/modules/{customization,data-transfer,files,notifications,conversations,automation,sales-operations}/` (specification and acceptance criteria); Proposed sections appended to Tenancy, Customers, Platform (§20 signal stream), Acquisition, Integrations and Leads; new `docs/planning/post-mvp-consistency-review.md`; updated `docs/decisions.md` (D128 to D137), `docs/prompt.md` (M14 to M22), `docs/planning/traceability-matrix.md`, `docs/architecture/threat-model.md` (3i to 3p, TM-100 to TM-159), `docs/architecture/module-registry.md`, `docs/architecture/event-catalog.md` (§2b), `docs/planning/post-mvp-plan.md`, `docs/planning/design-program.md`, `docs/governance/readiness-checklist.md`, `docs/README.md`, `scripts/check-docs.mjs` (module codes); mockups `design/mockups/src/post-kit.mjs`, `pages-w1.mjs` to `pages-w4.mjs`, `kit.mjs` (optional nav), `pages-index.mjs`, `build.mjs`, and 20 generated pages.
Migrations: none.
Checks: `node scripts/check-docs.mjs` → 91 documents, 212 requirements, 514 criteria, 165 test cases, no problems. `node design/mockups/build.mjs` → 51 pages built. Playwright screenshots of the 20 new pages at 1440 and 390 px: no page errors, no horizontal overflow; inbox, quote, import, automation, forms, views and customization inspected visually. Not run: application tests, lint and typecheck (documents only).
Manual test steps: open `design/mockups/index.html`, the four Post-MVP groups; read the consistency review §4 and §5.
Security and performance notes: threat rows TM-100 to TM-159 each cite a criterion. Spikes S-A, S-B and S-E and the independent CAP-042 review are still to run.
Open items and blockers: consistency review §5. The Gmail and Microsoft verification notes are not written (block M18-C04, C05). W10, D08 and D11 still block real customers.
Uncommitted: yes.
Next proposed step: owner review of D129 to D137 as one batch.

### 2026-12-21 · Expansion batch: every missing feature designed (D138 to D148) · REVIEW

Summary: The owner compared Folio with a 23-module feature list and asked for every missing feature designed end to end, in short and clear documents. Designed as Proposed: MFA, billing, WhatsApp and templates, calendar and booking, marketing, support tickets, invoices and payments, team report, outbound webhooks, AI assistant, website builder. No application code, migrations or infrastructure.
Files changed: new `docs/modules/{billing,calendar,marketing,support,assistant,sites}/` (specification and criteria), new `docs/modules/identity/acceptance-criteria.md`; expansion sections in Identity, Conversations, Sales operations, Analytics, Integrations and Platform (§21); `docs/decisions.md` (D138 to D148), `docs/prompt.md` (M23 to M33), traceability matrix, threat model §3q to §3x (TM-160 to TM-197), module registry, event catalog §2c, scope (CAP-044, 055, 056, 066, 095, 128; waves E1 to E3), consistency review §7, readiness checklist, design program, post-MVP plan, README, `scripts/check-docs.mjs` (six module codes); mockups `design/mockups/src/e-kit.mjs`, `pages-e1.mjs` to `pages-e3.mjs`, `post-kit.mjs` (navigation and settings tabs), `pages-index.mjs`, `build.mjs`, and 15 generated pages.
Migrations: none.
Checks: `node scripts/check-docs.mjs`: 104 documents, 276 requirements, 628 criteria, 207 test cases, no problems. `node design/mockups/build.mjs`: 66 pages. Playwright screenshots of the 15 new pages at 1440 and 390 px: no page errors and no horizontal overflow. I looked at the calendar, security, tickets, WhatsApp, billing, assistant, site editor, campaign editor, invoice, sites, team report and booking pages and fixed what I found. Not run: application tests, lint and typecheck (documents only).
Manual test steps: open `design/mockups/index.html` and go through the three "Expansion" groups, switching states with the bar at the bottom. Read consistency review §7.
Security and performance notes: new public surfaces (booking pages, sites, click and unsubscribe links, provider webhooks) and AI prompt injection are covered by TM-160 to TM-197; the independent review is M33-C01.
Open items and blockers: consistency review §7 "Still open". Pricing and payment provider, WhatsApp and calendar verification notes, consent law, the jurisdiction for invoices, AI provider terms, and the pages domain (D08).
Uncommitted: yes.
Next proposed step: the owner reviews D138 to D148 together with D129 to D137.

### 2026-12-21 · Billing right after M12; one implementation plan; docs simplified (D149) · REVIEW

Summary: The owner asked to move billing right after M12, to keep one unified implementation plan in `docs/`, and to simplify the docs. Billing (M24) now runs right after M12 and before lead capture. It needs only the MVP and M12, and its banners no longer depend on Notifications. Milestone IDs are unchanged; the plan's build-order table sets the order. `MVP-IMPLEMENTATION-PLAN.md`, `prompt.md` and `planning/post-mvp-plan.md` are merged into `docs/implementation-plan.md`. Finished design records move to `docs/archive/`. `docs/README.md` is rewritten (it was stale).
Files changed: new `docs/implementation-plan.md`, `docs/archive/README.md`. Moved to `docs/archive/`: `current-state.md`, `design-validation-report.md`, `communication-design-review.md`, `lead-capture-design-review.md` (renamed from `lead-capture-implementation-plan.md`), `post-mvp-plan.md` and `platform-extensions-specification.md`. Deleted after merging: `docs/MVP-IMPLEMENTATION-PLAN.md` and `docs/prompt.md` (both remain in git history). Updated: links in 36 documents, `CLAUDE.md`, `AGENTS.md`, `scripts/check-docs.mjs` (reads chores from the plan), the billing specification and criteria, the module registry, scope, the readiness checklist, the consistency review, the design program and `decisions.md` (D149).
Migrations: none.
Checks: `node scripts/check-docs.mjs`: 104 documents, 276 requirements, 628 criteria, 207 test cases, no problems. All links and anchors resolve, and every criterion has exactly one chore in the new plan.
Manual test steps: open `docs/implementation-plan.md` and read the build order (M24 is step 13, right after M12). Follow any old link from `progress.md` or a specification and confirm it lands on the plan.
Open items and blockers: pricing and the payment provider block M24.
Uncommitted: yes.
Next proposed step: the owner reviews D129 to D149.

### 2026-12-21 · M11-C01 Erasure request and cancel; completion email · DONE (D84, D150)

Summary: An Owner requests erasure from Settings → Erase workspace by re-entering their password and typing the workspace name. The workspace becomes Erasure requested with a due time `ERASURE_WAITING_DAYS` days ahead (30 by default, `[OPEN]` W10), every member loses access, and the Owner is emailed the due time and a cancel link. Owners reach the cancel page from the switcher or the workspace list; cancelling before the run returns the workspace to Active. Tenancy's completion callback asks Identity for the "workspace erased" email (Identity owns workspace-less events, so no RLS change).
Files changed: `docs/openapi/modules/tenancy/{paths,schemas}.yaml`, `docs/openapi/openapi.yaml`, `docs/openapi/shared/responses.yaml` (codes), generated bundle and types; `packages/config/src/env.ts`, `packages/contracts/src/tenancy.ts`; `apps/api/src/tenancy/{erasure,erasure-mail,controller,types,module,public}.ts`, `apps/api/src/auth/{directory,identity-mail,public}.ts`, `apps/api/src/app.ts`; `apps/web/features/tenancy/{erase-workspace,erasure-pending,api,queries,app-shell,workspace-switcher,workspace-entry}.tsx`, `apps/web/features/audit/labels.ts`, two new routes; tests `erasure.test.mjs`, `erasure-browser.test.mjs`, updated `tenancy-permissions.test.mjs` (cancel resolves its own caller), `tenancy-browser.test.mjs` (pending workspace now opens the cancel page, AC-TEN-056), `tests/architecture.test.mjs` (erasure-mail is worker delivery code); `docs/architecture/deployment.md`.
Migrations: none (columns, constraint and composite FK exist since M03).
Checks: `pnpm api:lint`, `pnpm api:check` pass; `pnpm api:diff HEAD`: no breaking changes. `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check` (3 of 3) pass. `node --test` erasure 11/11, erasure-browser 7/7, tenancy 8/8, tenancy-permissions 9/9, teams-invitations 11/11, tenancy-browser 1/1, audit-browser 11/11, mail 5/5. `node scripts/check-docs.mjs`: no problems. Screenshots of the erase form (1440, 320) and the cancel page (1440, 320) inspected: no overflow, no page errors.
Tests cover: wrong password, wrong case or punctuation in the name, missing and oversized fields, unknown fields, query string, Origin/CSRF, 401, Admin/Manager/Rep 403 on both routes, stranger 404, hidden data 404 for every member, repeat request 404, cancel 409 NOT_REQUESTED and ERASURE_STARTED, a cancelled request sends no email, rate limit 429 after 5 per hour.
Manual test steps: as an Owner open Settings → Erase workspace; the button stays off until the name matches; a wrong password shows a field error; a correct one opens "Erasure requested" with the start time and Mailpit holds the email. Other members get "not found" for the workspace. Choose the workspace in the switcher → cancel page → Cancel erasure → back in the workspace.
Security and performance notes: the password hash runs outside the transaction; the row is locked and the role re-read under the lock; the cancel route checks Origin/CSRF and authenticates before reading; no address lookups outside worker delivery code. The confirmation email shows the time in UTC.
Open items: W10 waiting period (config default 30 days). The runner that sets `erasure_started_at` and calls the completion callback is M11-C02.

### 2026-12-21 · M12-C01 Principal kinds · DONE (D84, D150, D151)

Summary: Integrations and automation rules can now act as principals. Tenancy has `Principal` (members stay `ActorContext`), the 19 delegable permissions (D117), `principalCan`, `assertGrantableCeiling` (subset of the creator's permissions; workspace-wide visibility only from Owner or Admin), `principalScope`, and a `PrincipalResolvers` registry whose `reconfirm` re-reads the stored principal inside the unit of work and refuses one from another workspace. Audit accepts `INTEGRATION` and `AUTOMATION` with `actor_id` and `actor_label`; the outbox envelope carries `actor_kind`, `actor_id`, `causation_depth` and `origin_run_id`. The audit log shows the integration or rule name.
Files changed: `packages/database/src/schema/{audit,platform}.ts`, migration `0033_principal_kinds.sql` (expand only: nullable add, batched backfill, `NOT VALID` checks validated before the old ones are dropped); `apps/api/src/tenancy/{principal,module,public,audit-controller,audit-log}.ts`, `apps/api/src/audit/{append,list}.ts`, `apps/api/src/platform/{outbox,events,consumer,public}.ts`; `apps/web/features/audit/entry-table.tsx`; `docs/openapi/modules/audit/schemas.yaml` and generated files; tests `principal.test.mjs` (new), `stack.mjs` (`migrate: false` option), raw outbox fixtures in `deal-moves`, `events`, `purge` gain `actor_kind`, `foundation.test.mjs` counts 34 migrations.
Checks: `pnpm api:check` pass. `pnpm api:diff HEAD`: 2 findings, `INTEGRATION` and `AUTOMATION` added to the audit actor `type` enum in a response. Accepted: the spec requires them (D117), the endpoint is internal, and its only client (the web app, generated types) is updated in the same commit. `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check` (3/3) pass. `node --test`: principal 11/11, audit 8/8, events 20/20, purge 10/10, deal-moves 20/20, audit-browser 11/11, foundation 4/4.
Tests cover: non-delegable and unheld ceilings, Rep/Manager asking for workspace visibility, a revoked key refused with nothing written, a claimed ceiling ignored in favour of the stored one, another workspace's principal refused, an unregistered resolver refused, no route accepts a principal from headers, database checks on actor identity and label, and the backfill of pre-migration events as `MEMBER` and `SYSTEM`.
Manual test steps: none in the UI until the first integration exists (M13); the audit log renders an integration or rule actor by name with its kind below.
Open items: per-key rate limits arrive with API keys (M19-C01).

### 2026-12-22 · M12-C02 Participant registry · DONE (D84, D150, D151)

Summary: Platform's `Participants` registry: a lower module defines a kind (`defineKind`), higher modules register at start-up, `after` orders them topologically, `expect` names the participants start-up must find, and application bootstrap validates and freezes it (BR-PLT-007). `Purges` now registers on the `purge` kind (outbox before processed events by `after`), and Tenancy's `PrincipalResolvers` on `principal-resolver`. Erasure purgers join the `purge` mechanism with M11-C02 (deferred, D151).
Files changed: `apps/api/src/platform/{participants,purges,module,public}.ts`, `apps/api/src/tenancy/{principal,public}.ts`; tests `participants.test.mjs` (new), `principal.test.mjs` (registers before start-up), `purge.test.mjs` (reads the registry; the failing-purge case now revokes the relay's DELETE briefly instead of inserting into a private list, and late registration expects the start-up refusal).
Migrations: none.
Checks: `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check` (3/3) pass. `node --test`: participants 6/6, principal 11/11, purge 10/10, events 20/20, mail 5/5.
Tests cover: ordering, same name in two kinds, duplicate, three-node cycle, self-cycle, unknown `after`, missing expected participant, reads before start-up, registration and expectations after start-up, and the real app's purge order.
Manual test steps: none (no UI).

### 2026-12-22 · M12-C03 Public endpoint guard and inbound ledger · DONE (D84, D150, D151)

Summary: `@PublicEndpoint` runs the B6 pipeline: per-address limit before any body byte (fail closed), allowed content type (415), body read with a hard cap (413 and `Connection: close`), target found by the SHA-256 of its 128-bit public ID in a transaction whose only context is `app.public_target_hash`, per-target limit, then the owner's verifier. Unknown, inactive, malformed and badly signed targets get the same 404 body; the routes read and set no cookies. `InboundLedger` commits each delivery and its `platform.inbound-received` event before the acknowledgement (503 when the database is down), stores a repeated delivery once (`ON CONFLICT DO NOTHING`), processes it as an outbox consumer in a savepoint (REJECTED undoes the processor's work; FAILED when retries run out, through a new `onGiveUp` hook), resolves per-app deliveries once, and purges payloads (source retention) and rows (30 days). Owners plug in through two participant kinds, `public-target` and `inbound-source`.
Deviation, recorded in Platform §18: resolution runs through the `SECURITY DEFINER` function `platform_resolve_inbound_delivery`, because PostgreSQL checks an updated row against SELECT policies, so a policy could not both allow the change and hide the resolved row. The purge runs as the app role under `purge-expired` with period-bound policies, not as the relay role, so the relay never reads payloads (AC-PLT-023 still holds).
Files changed: `packages/database/src/schema/platform.ts`, migration `0034_inbound_ledger.sql`; `apps/api/src/platform/{inbound,public-endpoint,database,events,consumer,module,public}.ts`, `apps/api/src/app.ts` (exports `ApiModule`, `createApp(root)`, global body parser off: every route prefix already has its own JSON parser); `infrastructure/{release,staging}/Caddyfile` (route `/hooks/*` and `/public/*` with a 1 MB ceiling); `docs/modules/platform/specification.md`; tests `inbound.test.mjs` (new), `foundation.test.mjs` (35 migrations, new table).
Checks: `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check` (3/3), docs check pass. `node --test`: inbound 9/9, events 20/20, purge 10/10, registration 4/4, security 12/12, platform 6/6, companies 15/15, leads 18/18, deals 20/20, tenancy 8/8, observability 13/13, health 1/1, foundation 4/4.
Tests cover: four kinds of hidden target with identical bodies, a session cookie ignored, declared and chunked bodies past the cap, wrong content type, three concurrent copies of one delivery, body-hash identity, processing once on a repeated job, the database refusing the insert (503, nothing acknowledged), rejection and give-up, the unresolved row visible only to its own ID then only to its workspace, no delete from a workspace, payload and row expiry, and the address limit answering before a too-large body.
Manual test steps: none until the first owner (custom webhook, M13-C02).
Open items: payload retention per source `[OPEN]` W10 (sources pass it; recommendation 7 days). Unresolved deliveries are processed once their source calls `resolve` (per-app intake, M13-C03). Metrics on the ledger are not added yet.

### 2026-12-22 · M12-C04 Secret vault and rotation job · DONE (D84, D150, D151)

Summary: `SecretVault` seals with AES-256-GCM: a fresh 32-byte data key and 12-byte nonce per secret, the data key wrapped by the key-encryption key, and `workspaceId | purpose | recordId` (plus the key version for the wrapped key) as authenticated data. `open` and `rewrap` refuse another binding, version or tampered part with a `VaultError` that carries no secret. Keys come from `SECRET_KEYS` (`version:base64`, 32 bytes) and `SECRET_KEY_CURRENT`, validated by `packages/config`; production refuses to start without them (the API checks at start-up, the worker through `readWorkerEnv`). The daily job `platform.secrets-rewrap` asks every `sealed-secret-holder` participant to re-wrap old rows in batches of 500 and logs the counts per version.
Files changed: `packages/config/src/env.ts`; `apps/api/src/platform/{vault,module,public}.ts`, `apps/api/src/main.ts`; `.env.example` (development-only key), `infrastructure/release/{init-env.mjs,compose.yaml}` (a key generated per install, passed to the API and worker); test `vault.test.mjs` (new).
Owner action: an existing release `.env` made before this chore has no `SECRET_KEYS`; `docker compose up` now stops with a message. Run `node init-env.mjs` again for a new install, or add `SECRET_KEYS=1:<32 random bytes, base64>` and `SECRET_KEY_CURRENT=1`. Keep a copy of the key apart from the database backups (D115).
Checks: `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check` (3/3) pass. `node --test`: vault 5/5, purge 10/10, events 20/20, observability 13/13, platform 6/6. Not run: `docker compose config` on the release stack (needs its `.env`).
Tests cover: wrong workspace, purpose, record and version; a flipped bit in each part; another key; an invalid purpose; no keys configured; seven bad configurations, none echoing a key; the production API process exiting without keys; rotation interrupted after two batches and resumed, with unchanged ciphertexts and the old key removable afterwards.
Manual test steps: none (no UI).

### 2026-12-22 · M12-C05 Safe HTTP client and the architecture rule · DONE (D84, D150, D151)

Summary: `SafeHttp.request(endpoint, request)` is the only outbound HTTP path (BR-PLT-009). It allows `https:` on port 443 to hosts declared in code (`*.` covers one level), resolves every address and refuses the call if any is in a denied range (IPv4, IPv6, IPv4-mapped and NAT64 forms), connects only to the checked address through a pinned `lookup` with SNI and `Host` set to the name, follows no redirect unless the endpoint allows same-host ones (at most 3, each re-checked), ignores proxy variables, strips hop-by-hop headers and sends `User-Agent: Folio`, caps time (5 s connect, 15 s default, 30 s maximum) and size (1 MiB default, 25 MiB maximum), pauses a connection on `Retry-After` (capped at 1 hour), applies an optional per-connection token bucket, and breaks a provider's circuit after 10 failures in 60 s for 30 s with one trial call after. State is in Redis. Errors are typed; logs carry provider, method, host, status, duration and a path with IDs replaced, never queries, bodies or authorization.
Architecture rule: `pnpm architecture:check` now fails on `fetch`, `node:http(s)`, `node:net`, `node:tls`, `http2` and HTTP client packages in the API and worker, except `safe-http.ts`, the email adapter (`mail.ts`, specified exception), and the two listening servers (`metrics.ts`, `runtime.ts`). A fixture test proves the rule catches each form.
Addition to the spec: `ratePerMinute` on the endpoint descriptor sets the token bucket, since §15 names the bucket but no rate; without it only Retry-After pauses.
Files changed: `apps/api/src/platform/{safe-http,module,public}.ts`; `tests/architecture.test.mjs`; test `safe-http.test.mjs` (new).
Checks: `pnpm typecheck`, `pnpm lint` pass; `pnpm architecture:check` 5/5; `node --test apps/api/tests/safe-http.test.mjs` 10/10.
Tests cover: 25 denied and 7 allowed addresses; exact and one-level wildcard hosts; http, other host, literal IP, credentials in the URL, a bad URL, a look-alike host and a non-443 port; one denied address among several; nothing reaching the server when refused; one DNS check per request with the connection on the checked address; cross-host redirects never followed; size cap; Retry-After pause per connection; the token bucket; a stalled provider opening the circuit and later calls failing in under 50 ms; another provider unaffected; the half-open trial closing or reopening the circuit; 5xx counting as failures.
Not verified: AC-PLT-043's link to the M08 reminder and sign-in latency budgets is shown indirectly (open circuit fails fast; no provider call exists yet on those paths). Measure again when the first adapter lands (M13-C03).
Manual test steps: none (no UI).

### 2026-12-22 · M12-C06 Blob store and local-disk adapter · DONE (D84, D150, D151)

Summary: `BlobStore` (abstract port, injected) with `LocalBlobStore`. Keys come only from `blobKey(workspaceId, kind, id)` as `workspaces/<uuid>/<export|attachment|document>/<uuid>`; every operation re-validates the key and resolves the path under the root (BR-PLT-008). Writes stream into a temporary file beside the target with mode 0600, count and hash while streaming, fsync, then rename; past `maxBytes` or on a source error the temporary file is removed. Reads refuse linked folders and open without following links where the platform allows. `deletePrefix` and `countPrefix` serve erasure and its verification. `BLOB_DIR` is required in production (absolute path; at start-up it must exist, be writable and lie outside the repository); without it elsewhere, calls fail.
Release stack: the server image creates `/data/blobs` owned by the runtime user; a `blobs` volume is mounted on the API and worker with `BLOB_DIR=/data/blobs`; `backup.sh` writes `folio-<time>-blobs.tar.gz` next to each dump (encrypted with age when configured, same retention); `restore.sh` restores that archive when present.
Deferred: registering the erasure purge participant that calls `deletePrefix` after the database purgers belongs to the erasure runner, M11-C02 (D151). The S3-compatible adapter waits on hosting (D08).
Files changed: `packages/config/src/env.ts` (`readBlobDir`); `apps/api/src/platform/{blobs,module,public}.ts`; `infrastructure/docker/Dockerfile`, `infrastructure/release/{compose.yaml,backup.sh,restore.sh}`; test `blobs.test.mjs` (new).
Checks: `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check` (5/5) pass; `bash -n` on both scripts; `node --test apps/api/tests/blobs.test.mjs` 7 pass, 1 skipped.
Tests cover: put and read back with size and SHA-256, no temporary file left, 0600 mode (not on Windows), idempotent delete, a write past its cap and a failing source both leaving no file, six bad key parts and three forged keys refused by every operation, erasure of one workspace's prefix verified by count with another workspace's file intact, and start-up checks (missing directory, the repository and a folder inside it, a relative path, production without `BLOB_DIR`, no store configured).
Not verified: the linked-folder case is skipped on Windows (creating links needs privileges); it runs on Linux. The release image, volume, backup and restore changes were not built or run here (no restore drill this chore); run `docker compose up -d --build --wait` and a backup and restore before the next deployment.
Manual test steps: none (no UI).

### 2026-12-22 · M12-C07 Condition engine · DONE (D84, D150, D151)

Summary: `conditionMatches(tx, target, recordId, filter)` and `conditionSelect(tx, target, filter, cursor, limit ≤ 500)` wrap the query compiler: `(filter) AND mandatory AND id = $1 LIMIT 1`, and ID-ordered batches with a cursor bound to the workspace and condition. No operator of its own (BR-PLT-013). Every call revalidates the stored tree against the owner's current fields; a failure raises `ConditionInvalid` (`CONDITION_INVALID`, failing path), which passes through the unit of work for the caller to handle. Platform cannot read Tenancy, so the owning context builds a `ConditionTarget` whose `mandatory` holds the workspace, `principalScope(principal)` and the archived rule. Leads publishes `leadConditionTarget(tx, principal)`; other record kinds add theirs when a consumer needs them.
Files changed: `apps/api/src/platform/{conditions,public}.ts`; `apps/api/src/leads/{conditions,public}.ts`; test `conditions.test.mjs` (new).
Checks: `pnpm typecheck`, `pnpm lint` pass; `pnpm architecture:check` 5/5; `node --test`: conditions 5/5, query, leads and principal 44/44.
Tests cover (TC-PLT-020, AC-PLT-051): four trees (in, or with contains, isNull, nested and/or with a date) for Owner, Manager and Rep, where `select` (in batches of 2) equals the list's answer and `matches` agrees for every lead, archived and other-workspace records included; NONE delegated visibility sees nothing, WORKSPACE sees every active lead of its own workspace only; six invalid trees (removed field, removed option, operator not allowed, bad group op, empty group, not a tree) refused by both calls with the path; batch limits 0, 501 and 1.5 refused; a cursor reused with another condition refused with `INVALID_CURSOR`; the last batch has no `next`; an unknown ID does not match.
Not verified: the per-evaluation cost (one indexed query) is measured with Automation (M18).
Manual test steps: none (no UI).

### 2026-12-22 · M13-C01 Integrations schema, registry, read operations and pages · DONE (D84, D150, D151)

Summary: Migration `0035_integrations.sql` adds `integration_connections`, `integration_credentials`, `integration_account_routes`, `integration_oauth_states` and `integration_sync_runs` with composite tenant keys, checks for every closed list and pairing rule (status and `revoked_at`, intake ID and hash, sealed columns all or none), the one-active-route index (BR-INT-005) and tenant RLS; the app role cannot delete connections, routes or runs. The context-keyed lookups (intake, route, OAuth state) arrive with the operations that use them. `api_keys` waits for M19 and `PERSONAL` scope for M18. Permissions `integrations.read` and `integrations.manage` for Owner and Admin, not delegable. The provider registry is a B2 participant kind; a descriptor with a bad code or no verification note stops start-up; providers are offered only when every `appConfig` variable is set (BR-INT-001). The custom-webhook descriptor is registered. Operations `listIntegrationProviders`, `listIntegrationConnections` (filters, cursor) and `getIntegrationConnection` never read the credentials table. Web: Settings → Integrations tab (Owner and Admin only), providers and connections tables, attention banners, empty, loading and failure states, and the connection page (health, intake address with copy and request format, details); the breadcrumb names the connection under Integrations.
Contract decisions: the detail returns `intakePath` (`/hooks/c/{publicId}`) rather than a full URL, since the API has no public origin setting; the page joins it to its own origin, which Caddy serves. List items carry `createdBy` for the mockup's "Connected by" column. Health counts by delivery status and the deliveries table come with M13-C04.
Files changed: `packages/database/src/schema/integrations.ts`, `packages/database/{package.json,migrations/0035_integrations.sql,migrations/meta/*}`, `packages/database/tests/foundation.test.mjs`; `packages/contracts/{package.json,src/integrations.ts}`; `docs/openapi/{openapi.yaml,shared/parameters.yaml,modules/integrations/*}` and the generated files; `apps/api/src/integrations/*` (new), `apps/api/src/app.ts`, `apps/api/src/tenancy/permissions.ts`; `apps/web/features/integrations/*` (new), `apps/web/app/w/[workspaceId]/settings/integrations/**` (new), `apps/web/features/tenancy/{app-shell,settings-nav}.tsx`; tests `integrations.test.mjs`, `integrations-browser.test.mjs` (new), `tenancy-permissions.test.mjs`.
Checks: `pnpm api:lint`, `pnpm api:check` (bundle reproduced), `pnpm api:diff HEAD` (no breaking changes), `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check` 5/5 pass. `node --test`: integrations 9/9, integrations-browser 7/7, tenancy-permissions, principal, inbound 38/38 together, foundation 4/4, audit-browser and tenancy-browser with the new tab 19/19 together.
Tests cover: Managers and Reps 403 on all three operations, no tab and the not-found page at both addresses; integration and automation principals never hold `integrations.*`; providers listed only with all credentials set (one missing, one blank); counts and attention counts; newest-first list, paging by one, filters, a cursor reused with other filters, eight bad queries; no credential or intake ID in the list; detail with intake path, creator (a deactivated creator still named), scopes, no address once revoked; another workspace's, unknown and malformed IDs; registry refusals; database checks and the one-route rule. Browser: empty, filled, attention banner, keyboard navigation to a connection, copy of the address, failing connection page, unknown and malformed IDs, loading skeleton, load failure with retry, 390 px without sideways scrolling, no page errors.
Manual test steps: sign in as an Owner, open Settings → Integrations: Custom webhook shows "Not connected" and "No connections yet". Sign in as a Rep: no Integrations tab; `/w/<id>/settings/integrations` shows "Page not found".

### 2026-12-22 · M13-C02 Custom webhook: create, secret, rotation, intake and hand-off · DONE (D84, D150, D151)

Summary: Owners and Admins create a custom webhook (`createWebhookConnection`, Idempotency-Key required): the connection, a 128-bit public intake ID (stored with its SHA-256) and a 256-bit signing secret (`whsec_…`, sealed by the vault). The secret is in the creation response only; a repeat with the same key returns the connection with `signingSecret` null, because the idempotency record must not hold a readable secret (BR-INT-008). `rotateWebhookSecret` moves the current secret to `webhook.signing-secret.previous` for 24 hours and issues a new one; a second rotation drops the oldest at once. `updateIntegrationConnection` renames any connection that is not disconnected. All three re-read the caller's role in the transaction and write one audit entry (`integration.connected`, `.secret-rotated`, `.renamed`) with no secret. Intake `POST /hooks/c/{publicId}` runs through the public guard: the connection is found through the view `integration_intake_targets` (one row for the hashed ID, four columns, security barrier), then `Folio-Timestamp` within 300 s, `Folio-Signature: v1=<hex HMAC-SHA256>` over `<timestamp>.<raw body>` against the current and unexpired previous secrets (each compared in constant time), an optional `Folio-Delivery-Id` (1–200 printable characters, else the body's SHA-256) and a JSON object body; any failure is the uniform 404. The ledger stores it once and acknowledges `{received: true}`. Its processor checks the connection still receives (BR-INT-004, else `REJECTED` `CONNECTION_INACTIVE`) and that a consumer is registered for the capability (else `NO_CONSUMER`), emits `integrations.delivery-received` v1 and hands off; the consumer reads provider-neutral notices and records its outcome. Credentials join key rotation as a sealed-secret holder under a new `secrets-rewrap` job setting.
Platform change: the inbound ledger gains `HANDED_OFF`, `read` and `complete` (Platform §18 updated): the row stays `RECEIVED` until the consumer records `PROCESSED`, `REJECTED` or `FAILED` in its own unit of work.
Configuration: `INBOUND_PAYLOAD_DAYS` (1–30, 7 by default, `[OPEN]` W10) sets how long raw bodies are kept.
Contract notes: the public intake route is outside the `/api/v1` bundle (excluded from the Nest document); its contract is Integrations §G and the connection page. `signingSecret` is nullable for the repeat case. The vault binding of a previous secret keeps the current one's purpose, so rotation never re-seals.
Files changed: `packages/database/migrations/0036_integrations_intake.sql` (+ journal, snapshot), `packages/database/tests/foundation.test.mjs`; `packages/config/src/env.ts`; `packages/contracts/src/integrations.ts`; `docs/openapi/{openapi.yaml,shared/responses.yaml,modules/integrations/*}` and the generated files; `apps/api/src/platform/{inbound,database,public}.ts`; `apps/api/src/integrations/{credentials,deliveries,webhooks,controller,types,module,public}.ts`; `apps/api/src/app.ts`; `apps/web/features/integrations/{api,queries,copy-field,webhook-dialogs,integrations-settings,connection-detail}.tsx|ts`, `apps/web/features/audit/labels.ts`; tests `integrations-webhook.test.mjs` (new), `integrations-browser.test.mjs`; docs: Platform §18, deployment (`INBOUND_PAYLOAD_DAYS`).
Checks: `pnpm api:lint`, `pnpm api:check` (bundle reproduced), `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check` 5/5 pass. `node --test`: integrations-webhook 9/9; inbound, vault, integrations, events, purge, tenancy-permissions 71/71 together; audit-browser and foundation 15/15; integrations-browser 9/9.
Tests cover: secret shown once, the same key without it, another body 409, no readable copy in credentials, idempotency records, audit or outbox, the sealed value opening to the secret; Rep 403, missing key, seven bad names, 100 characters allowed; a signed delivery stored once for a repeated delivery ID, handed to the consumer with its notice and recorded PROCESSED, repeat processing changing nothing, a body-hash ID and a consumer's REJECTED code; twelve forged, stale (301 s), future, unsigned, tampered, malformed, non-object, oversized-ID, unknown and malformed-address deliveries all the identical 404 with nothing stored, 295 s accepted, another workspace's secret refused; rotation 403, 409, 24-hour window, both secrets during the overlap, the previous refused after it, a second rotation; rename 403, 409, 404; ERROR still receives, SUSPENDED and REVOKED get 404, a delivery accepted before suspension rejected at hand-off, renaming or rotating a revoked connection 409 `CONNECTION_REVOKED`; audit entries and actor; the credentials in key rotation. Browser: create dialog with required name, the address and secret, copy, Escape and Done blocked until "I have stored the secret" is ticked, the secret absent afterwards; rename and rotate dialogs with the 24-hour consequence and the audit entries.
Not verified: the intake acknowledgement p95 (§K) on the target host; measured when the release stack runs.
Manual test steps: as an Owner, Settings → Integrations → New webhook, name it, copy the address and secret, tick the box, Done. Sign a request (`printf '%s.%s' "$ts" "$body" | openssl dgst -sha256 -hmac "$secret"`) and POST it with `Folio-Timestamp` and `Folio-Signature: v1=<hex>`: 200 `{"received":true}`; change one byte: 404.

### 2026-12-22 · M13-C03 OAuth framework, refresh, reauthorize, disconnect, per-provider intake · DONE (D84, D150, D151)

Summary: Providers register a descriptor with an adapter (authorizer, webhook verifier, parser, subscriptions; ports in `integrations/ports.ts`); an OAuth provider without its authorizer, or a per-provider intake without verifier, parser or secret variable, stops start-up. `startOAuthConnection` and `reauthorizeConnection` create a single-use state (only its SHA-256 stored) bound to workspace, member and sign-in session (hash of the session family), valid 10 minutes, with PKCE (verifier sealed by the vault); 10 starts per member per 10 minutes, fail-closed. `completeOAuthConnection` spends the state through a function, exchanges the code outside any transaction, re-reads the member's role, and writes connection, sealed tokens, account route and audit entry together; it always answers 303 to a path built from stored IDs (TM-81). `AccessTokens.access` refreshes a token within 5 minutes of expiry once per connection (Redis lock) and writes only if nobody wrote since it read (compare-and-set); a refused refresh moves every connection of the grant to `NEEDS_REAUTH` with a system audit entry. `disconnectConnection` revokes, releases routes and deletes webhook secrets in one transaction; job `integrations.revoke` unsubscribes, revokes the grant unless shared, and deletes the tokens after success or 5 tries. `POST /hooks/p/{provider}` splits a verified batch into one ledger row per notice, routed by account (D152). `ConnectionPrincipals.principalFor` gives the INTEGRATION principal: frozen ceiling within the delegable list, no visibility. Expired states are purged a day after expiry. Web: Connect per OAuth provider, the return's error banner, Reauthorize and a Disconnect confirmation on the connection page.
Migration: `0037_integrations_oauth.sql`: `integrations_consume_oauth_state`, `integrations_route_for`, `platform_reject_inbound_delivery` (security definer, one row each), purge policies for OAuth states. Additive.
Decisions: D152 (`ACCOUNT_MISMATCH`, routing at intake, one commit per notice). `startOAuthConnection` for a provider that is not enabled is 400 `PROVIDER_NOT_AVAILABLE` (as §G). The OAuth return is a redirect only; its lint exception is in `docs/openapi/.redocly.lint-ignore.yaml`. The local web proxy forwards `/api/v1/oauth/*` (Caddy already forwards `/api/*`).
Files changed: `packages/database/migrations/0037_*` (+ journal, snapshot), `packages/database/tests/foundation.test.mjs`; `packages/contracts/src/integrations.ts`; `docs/openapi/{openapi.yaml,.redocly.lint-ignore.yaml,modules/integrations/*}` and the generated files; `apps/api/src/auth/{sessions,access}.ts`; `apps/api/src/platform/{inbound,public-endpoint}.ts`; `apps/api/src/integrations/{ports,notices,handoff,oauth,tokens,disconnect,principals,registry,deliveries,credentials,controller,types,module,public}.ts`; `apps/api/src/app.ts`; `apps/web/proxy.ts`; `apps/web/features/integrations/{api,oauth-actions,integrations-settings,connection-detail}.ts|tsx`, `apps/web/features/audit/labels.ts`; tests `integrations-oauth.test.mjs`, `integrations-oauth-browser.test.mjs` (new), `integrations.test.mjs`; docs: Integrations §G and §12, D152.
Checks: `pnpm api:lint`, `pnpm api:check` (bundle reproduced), `pnpm api:diff HEAD` (no breaking changes), `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check` 5/5, docs check pass. `node --test`: integrations-oauth 15/15; integrations-oauth-browser 7/7; integrations, integrations-webhook, inbound, vault, purge, events, foundation 58/58 (after the registry fix below); integrations-oauth, integrations-webhook, tenancy, tenancy-permissions, health, integrations-browser, integrations-oauth-browser 58/58; audit and auth 30/30.
Test change: `integrations.test.mjs` registered an OAuth descriptor with no adapter, which the registry now refuses; it now passes a refusing adapter, and a new step checks the three start-up refusals. No assertion was removed.
Tests cover: fixed redirect URI and Location whatever the query; PKCE verifier matches the challenge; tokens sealed, never in responses or audit; a state spent by another member, reused, used in another sign-in, expired, used for another provider, overlong or unknown; no session (401); a member demoted between start and return; denied consent, missing code, provider down; Rep 403, unknown and not-enabled providers, five bad bodies, the 11th start 429; the same account from another workspace (`EXTERNAL_ACCOUNT_IN_USE`, nothing half made); routed and unrouted notices, bad signature, unknown provider, handshake right and wrong; five concurrent calls refresh once; a lost compare-and-set keeps the other writer's tokens; refused refresh and `NEEDS_REAUTH`; reauthorize with stale version, wrong role, empty body, another account (`ACCOUNT_MISMATCH`) and the right one; the principal's ceiling, visibility and another workspace; disconnect by Rep, stale, unknown, twice; intake stopping at once; revocation calls and token deletion; five failed revocations. Browser: Connect to the new connection page, denied and in-use banners and dismissal, an unknown code shows nothing, Rep, reauthorize at 390 px without sideways scrolling, the disconnect dialog (Cancel focused, Escape) and the audit label, no page errors.
Seen in screenshots: connection page with Reauthorize and Disconnect (1440 px), the denied banner, the needs-reauthorization page at 390 px.
Not verified: no real provider (fakes only, D150); the revoke job runs through BullMQ only in the worker (the test calls it directly); the `/workspaces?error=` landing for an unknown state shows no message yet.
Manual test steps: none until a provider adapter exists (M13-C04 onwards use the custom webhook; Meta and others need the owner's app registrations).

### 2026-12-22 · M13-C04 Health, deliveries, replay, sync runs, erasure · DONE (D84, D150, D151)

Summary: `ConnectionHealth` counts failures in a row on the connection (`consecutive_failures`, row locked): the fifth moves `ACTIVE` to `ERROR` with the reason, the next success moves it back; both are audited as the system's. Consumers' outcomes feed it through `completeDelivery` (processed = success, failed = `PROCESSING_FAILED`, rejected = neither); provider calls use `recordSuccess` and `recordFailure`. `getIntegrationConnection` adds `last24Hours` (received, processed, rejected, failed) from the ledger. `listConnectionDeliveries` pages the ledger newest first with a status filter and a cursor bound to workspace, connection and filter, never returning a payload. `replayDelivery` (`integrations.manage`, 202) returns a `FAILED` delivery with its payload still kept to `RECEIVED` under a new event and audits `integration.delivery-replayed`; anything else is 409 `DELIVERY_NOT_REPLAYABLE`. `SyncRuns` start (one running per connection and kind, 409 `SYNC_RUN_ACTIVE`; only for a receiving connection), progress (counts and a resume point up to 4 KiB) and finish once. `IntegrationsErasure` registers as an `erasure-purger` (new Platform kind, D153): `prepare` unsubscribes and revokes each connection holding tokens, logging failures; `purge` deletes sync runs, OAuth states, credentials, routes and connections in batches. Web: the connection page's Deliveries section (status filter, table, Retry on failed rows, Show more, loading, empty and failure states) and the 24-hour line in Health.
Platform change: the ledger gains `list`, `summary` and `replay`; `read` returns status and attempts.
Migration: `0038_integrations_health.sql` adds `consecutive_failures` (default 0, check ≥ 0). Additive.
Files changed: `packages/database/{src/schema/integrations.ts,migrations/0038_*,migrations/meta/*,tests/foundation.test.mjs}`; `packages/contracts/src/integrations.ts`; `docs/openapi/{openapi.yaml,shared/parameters.yaml,shared/responses.yaml,modules/integrations/*}` and the generated files; `apps/api/src/platform/{inbound,purges,public}.ts`; `apps/api/src/integrations/{health,history,sync-runs,erasure,connections,deliveries,controller,types,module,public}.ts`; `apps/web/features/integrations/{api,queries,labels,deliveries,connection-detail}.ts|tsx`, `apps/web/features/audit/labels.ts`; tests `integrations-health.test.mjs`, `adapter-contract.mjs` (new), `integrations-browser.test.mjs`; docs: D153, Platform §10, Integrations §12.
Checks: `pnpm api:check` (bundle reproduced), `pnpm api:diff HEAD` (no breaking changes), `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check` 5/5, docs check pass. `node --test`: integrations-health 14/14; integrations, integrations-webhook, integrations-oauth, integrations-health, inbound, events, purge, vault, foundation, integrations-browser, integrations-oauth-browser, audit-browser 124/124 together.
Tests cover: 4 failures stay `ACTIVE`, the 5th moves to `ERROR`, more change nothing, a success returns to `ACTIVE` (two system audit entries); 4, success, 4 stays `ACTIVE`; a rejection does not count; 5 failures recorded at once move it once; `NEEDS_REAUTH` does not move; the 24-hour counts; newest-first order, no payload, the exact item fields, status filter, pages of 2 adding up, a cursor reused with another filter or connection, seven bad queries, Rep 403, unknown connection 404; replay processed once more by the consumer with attempts + 1 and one audit entry, a second replay 409, an expired payload 409, Rep 403, another connection's delivery 404, unknown 404, a query string and a malformed ID 400 with nothing changed; sync-run exclusivity, kinds, counts and resume point, bad counts and an oversized resume point, ending once, a restart after the end, revoked and other-workspace connections; the port contract suite (descriptor, authorizer, verifier, parser) on the fake adapter, and `public.ts` naming no provider; erasure with two OAuth connections (one revocation refused), a webhook, a run and a state: revocation attempted for each, every row gone in batches of 3, another workspace untouched. Browser: the deliveries table with plain reasons and no content, the 24-hour line, Retry only on the failed row, the status filter, retry with toast, the empty filtered state, the row now Waiting.
Seen in screenshots: the connection page with Deliveries at 1440 px and 390 px.
Not verified: the erasure purge runs here as the migration role; the runner, its `folio_erasure` grants and the ledger come with M11-C02. Health from provider calls is wired for adapters (M13-C06 on); no real provider exists yet.
Manual test steps: create a custom webhook, send a signed request (format on the connection page): the Deliveries section lists it and Health shows "1 received". Leads processing arrives with M13-C07; until then deliveries end `REJECTED` `NO_CONSUMER`.

### 2026-12-22 · M13-C05 Leads `createFromIntegration`, `duplicateLeadIds`; Customers `duplicateContactIds` · DONE (D84, D150, D151)

Summary: `createFromIntegration(tx, principal, input, owner)` creates a lead in the caller's unit of work for an `INTEGRATION` principal: `leads.create` required, and `leads.assign` when an owner is named (BR-LEA-016, never delegable permissions refused through `principalCan`); the `createLead` schema validates (last name, email or phone, lengths, source list; blank mapped values count as absent); a local phone uses the workspace's default region; the owner must be an active member of the workspace; the integration never owns the lead and the self-claim rule does not apply. It audits `lead.created` with the integration as actor and its label. Refusals are `LeadInputInvalid` (with the form's field name) and `LeadPermissionMissing`, both `WorkRefused`, so the consumer records the outcome in the same unit of work. `duplicateLeadIds` and `duplicateContactIds` return up to 5 IDs of active records of the workspace with an equal normalized email (any case) or E.164 phone, newest change first, regardless of visibility (BR-ACQ-007).
Other change: Tenancy's `isActiveMember` accepts any object with the workspace ID (type only).
Files changed: `apps/api/src/leads/{integration,public}.ts`, `apps/api/src/customers/{integration,public}.ts`, `apps/api/src/tenancy/directory.ts`; test `leads-integration.test.mjs` (new). No contract change (in-process calls only).
Checks: `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check` 5/5 pass. `node --test`: leads-integration 8/8; companies, contacts, leads, principal, tenancy 68/68.
Tests cover: a created lead's status, owner, normalized phone, source, audit actor and label, and its owner seeing it; no owner with only `leads.create`; refusals without `leads.create`, an owner without `leads.assign`, a non-delegable permission in the ceiling; eight invalid inputs each naming its field and creating nothing; a deactivated owner and another workspace's member; duplicate lookups by email in any case, by phone, both, none, archived and other-workspace records excluded, records the integration cannot see included, the cap of 5 and a smaller limit, for leads and contacts.
Not verified: AC-ACQ-006 and AC-ACQ-010 end to end; they complete with M13-C07.
Manual test steps: none (no UI).


### 2026-12-22 · M13-C06 Capture sources, mappings, grammar, test operation, Lead capture UI · DONE (D84, D150, D151)

Summary: New Acquisition context.
- **Sources.** `CaptureSources` lists, gets, creates and updates sources, saves mappings, tests them, and activates, pauses and archives them. Owners and Admins manage them (`integrations.manage`); reading needs `integrations.read`.
- **Creating a source.** Creation is idempotent. An unknown or another workspace's connection is 404, a revoked one 409 `CONNECTION_REVOKED`, a provider without its own intake per connection 400 `SOURCE_NOT_SUPPORTED`, an inactive owner 400 `OWNER_INACTIVE`, and a second live source on the connection 409 `SOURCE_EXISTS`.
- **Changing a source.** A new owner clears `ASSIGNEE_INACTIVE`. Each saved mapping is a new immutable version: the app role cannot update or delete one. An invalid rule is 400 `MAPPING_INVALID`, naming `rules.N.field`.
- **Activation.** It needs a complete mapping (`MAPPING_INCOMPLETE`) and a receiving connection (`CONNECTION_NOT_ACTIVE`). Archiving is final.
- **Mapping grammar.** The grammar (`@folio/contracts/acquisition`, `applyMapping`) reads paths and fixed transforms only; nothing is evaluated.
- **Test operation.** It applies the same code to a sample of up to 64 KiB, with the workspace's phone region. It stores and logs nothing, and is limited to 20 per member per minute, fail-closed.
- **Audit.** Actions `capture-source.created`, `.updated`, `.mapping-saved`, `.activated`, `.paused` and `.archived`. The audit entry holds the mapping version, not the rules.
- **Web.** A Lead capture section on a webhook connection's page:
  - Not set up: the set-up dialog with required name and lead source, and an optional default owner.
  - Set up: status with Activate (disabled, with the reason, until the mapping is complete and the connection receives), Pause or Resume, and Archive with confirmation; the mapping as a table in words; Edit mapping, Test mapping and Settings.
  - Mapping dialog: one field or separate names; a required `*` on the name and on the "Email or phone" group (D62); the phone country; campaign tracking fields; "Test first" with the entries kept.
  - Test result: the would-be lead field by field, with the reasons and warnings in words.

Migration: `0039_acquisition.sql`: `capture_sources` and `capture_field_mappings`, with composite foreign keys, checks, one live source per connection and per form, RLS, and REVOKE of DELETE and TRUNCATE on sources and of UPDATE, DELETE and TRUNCATE on mappings. Additive.

Decisions: D154 (member-created sources only for per-connection intake; attribution cut with a warning; closed list of warning codes; mapping editor scope).

Design deviation (D154 item 4): value tables, defaults and length limits can be set through the API only. The dialog keeps them on saved rules and shows them in words. The mockup's "saved by" name is not shown, because the mapping record holds no author (the audit log does).

Files changed:
- Database: `packages/database/{src/schema/acquisition.ts,package.json,migrations/0039_*,migrations/meta/*,tests/foundation.test.mjs}`.
- Contracts: `packages/contracts/{src/acquisition.ts,package.json}`.
- API contract: `docs/openapi/{openapi.yaml,shared/parameters.yaml,shared/responses.yaml,modules/acquisition/*}` and the generated files.
- API: `apps/api/src/acquisition/{cursor,types,sources,controller,module}.ts`, `apps/api/src/app.ts`, `apps/api/src/integrations/{connections,public}.ts`.
- Web: `apps/web/features/acquisition/*` (new), `apps/web/features/integrations/connection-detail.tsx`, `apps/web/features/leads/public.ts`, `apps/web/features/audit/labels.ts`.
- Tests (new): `acquisition-mapping.test.mjs`, `acquisition-sources.test.mjs`, `acquisition-browser.test.mjs`.

Checks:
- Contract: `pnpm api:check` reproduced the bundle.
- Static: `pnpm typecheck` and `pnpm lint` pass; `pnpm architecture:check` 5/5.
- `node --test`:

| Suite | Result |
|---|---|
| acquisition-mapping | 6/6 |
| acquisition-sources | 11/11 |
| acquisition-browser | 11/11 |
| foundation | 4/4 |
| audit-browser | 11/11 |
| integrations-browser | 10/10 |
| integrations-oauth-browser | 7/7 |
| leads-browser | 1/1 |

Tests cover:
- Permissions: Manager and Rep get 403 on every operation; a source is not visible from another workspace; another workspace's connection and unknown IDs give 404.
- Creation rules: idempotent create; `SOURCE_EXISTS`, `SOURCE_NOT_SUPPORTED`, `CONNECTION_REVOKED`, `OWNER_INACTIVE`, a missing key, and five bad bodies.
- Updates: a stale version, an empty change, and attention cleared by a new owner.
- Invalid mappings: six refused, each naming its rule.
- Versions: 1 and 2 kept as saved, and the app role refused UPDATE and DELETE.
- Activation and the state machine: activation refused before the mapping is complete and on a connection that is not receiving; an active source refused an incomplete mapping; every invalid transition; archiving frees the connection; the audit sequence.
- Test operation: results with nothing stored and the sample absent from the logs; errors for a non-scalar value, a missing name and a bad email; an array sample and a sample over 64 KiB refused; 429 on the 21st test, while another member keeps their own window.
- Listing: filters, pages, a cursor reused with another filter, and four bad queries.
- Grammar unit tests: every transform, name splitting, limits, and no evaluation or prototype access.
- Browser (AC-ACQ-015):
  - Section states: empty; set-up with required markers and errors; draft with the disabled Activate and its reason.
  - Mapping and test: mapping errors per row and per group; a grammar error on its row; testing an empty, a non-object, a valid and a failing sample with nothing stored; save as version 1 and the table in words.
  - Actions: activate, pause and resume; the test dialog from the section; a failed command's message; the owner changed through Settings; archive with confirmation; a connection in ERROR offers no set-up.
  - Keyboard: Tab to Edit mapping, Enter, Escape, focus returned.
  - Loading and failure: a skeleton with `aria-busy` while the rest of the page shows; a failure with Try again.
  - 390 px: page and dialog without sideways scrolling; no page errors.

Seen in screenshots: the active section at 1440 px; the mapping dialog at 1440 px and 390 px, after which the repeated placeholder and campaign hints were removed; the test result, after which it was ordered as in the dialog and given two columns.

Not verified: test operation p95 (§K) on the target host. Processing deliveries into leads comes with M13-C07; until then active sources receive deliveries that end `REJECTED` `NO_CONSUMER`.

Manual test steps: as an Owner, open a custom webhook's connection page, then:
1. Lead capture → Set up lead capture: name it, choose a lead source, Set up.
2. Edit mapping: enter `name` and `email`, then Test first with `{"name":"Jo Price","email":"jo@example.com"}`. Expected: "A lead would be created".
3. Back, then Save mapping. Expected: a "version 1" toast and the table.
4. Activate. Expected: the Active badge.

### 2026-12-22 · M13-C07 Delivery processing, submissions, owner and duplicates, capture history, erasure · DONE (D84, D150, D151)

Summary: Acquisition registers as Integrations' `lead-source` consumer and handles `integrations.delivery-received` v1 (`acquisition.lead-capture`). In the event's unit of work, each notice of a delivery goes through these steps:
1. **Find the source.** The connection's live source is used, or the form's. With none, or none active, the outcome is recorded on the delivery only (D155).
2. **Skip a repeat.** A submission already recorded for the source and external ID ends processing (BR-ACQ-005). Concurrent runs meet the unique key, and the retry finds the row.
3. **Map.** The current mapping version runs with the workspace's phone region. A grammar error is a `REJECTED` submission holding only its code and field.
4. **Owner and duplicates.** The default owner applies if still active. Otherwise the lead is unassigned, the submission says `UNASSIGNED_INACTIVE_OWNER`, and the source gets `ASSIGNEE_INACTIVE`. Duplicates by email or E.164 phone (up to 5 leads and 5 contacts) are looked up before the lead exists.
5. **Create the lead.** `createFromIntegration` creates it as the connection's principal, and a `CREATED` submission is written with the version, attribution and sent time. A Leads refusal maps to the closed list of codes.
6. **Record the outcome.** The delivery ends `PROCESSED`, or `REJECTED` with the first code when every notice was rejected.

Further behaviour:
- **Reject attention.** `MAPPING_REJECTS` follows the last 20 submissions.
- **Reads.** `listSourceSubmissions` (`integrations.read`) pages newest first with an outcome filter, names only leads the caller can see, and counts only visible duplicates. `listLeadSubmissions` (`leads.read`) returns 404 unless the lead is visible. It returns the source, provider, times, attribution and visible duplicate leads and contacts.
- **Erasure.** The `acquisition.workspace` purger deletes submissions, then mappings, then sources. Integrations' purger now runs after it.
- **Web.**
  - The Lead capture section adds Recent submissions: a linked lead, "possible duplicate", or the rejection in words, plus Show more.
  - The lead page shows "How this lead arrived": source, provider, received and sent times, campaign details, a test badge, and possible duplicates with links. The route page passes it in, because Leads cannot depend on Acquisition.
  - The Deliveries list gives lead capture's codes in words.

Migration: `0040_lead_submissions.sql`: `lead_submissions` with composite foreign keys to sources and leads, unique `(workspace, source, external submission)`, checks on outcome fields, codes, duplicates (at most 5) and attribution (at most 4 KiB), indexes, RLS, and REVOKE of UPDATE, DELETE and TRUNCATE for the app role. Additive.

Decisions: D155 (ledger-only outcomes, reject attention, purge order, duplicate lookup timing).

Files changed:
- Database: `packages/database/{src/schema/acquisition.ts,migrations/0040_*,migrations/meta/*,tests/foundation.test.mjs}`.
- Contracts: `packages/contracts/src/acquisition.ts`.
- API contract: `docs/openapi/{openapi.yaml,modules/acquisition/*}` and the generated files.
- API: `apps/api/src/acquisition/{processing,submissions,erasure,controller,module,types}.ts`, `apps/api/src/integrations/erasure.ts`.
- Web: `apps/web/features/acquisition/{api,queries,labels,lead-arrival,submissions,lead-capture,public}.ts|tsx`, `apps/web/features/leads/lead-detail.tsx`, `apps/web/app/w/[workspaceId]/leads/[leadId]/page.tsx`, `apps/web/features/integrations/labels.ts`.
- Tests (new): `acquisition-processing.test.mjs`, `acquisition-capture-browser.test.mjs`.

Checks:
- Contract: `pnpm api:check` reproduced the bundle.
- Static: `pnpm typecheck` and `pnpm lint` pass; `pnpm architecture:check` 5/5.
- `node --test`:

| Suite | Result |
|---|---|
| acquisition-processing | 13/13 |
| acquisition-capture-browser | 8/8 |
| acquisition-browser | 11/11 |
| acquisition-sources | 11/11 |
| foundation | 4/4 |
| integrations-webhook | 9/9 |
| integrations-health | 14/14 |
| integrations | 10/10 |
| inbound | 9/9 |
| events | 20/20 |
| leads-integration | 8/8 |
| integrations-browser | 10/10 |
| leads-browser | 1/1 |
| lead-conversion-browser | 1/1 |
| audit-browser | 11/11 |

Tests cover:
- End to end: a signed webhook delivery becomes a NEW lead with the source's lead source and owner, names split, email lowercased, a local phone in E.164, attribution, sent time, mapping version, a `lead.created` audit entry by INTEGRATION, and the delivery `PROCESSED`.
- Repeats: the same delivery ID is stored once, and the same event run twice at once gives one lead and one submission.
- Rejections:
  - Last name missing: no value stored, the delivery `REJECTED` with the code.
  - Other codes: a bad email, a bad phone, neither email nor phone, and a value that is an object.
- Owner: an inactive default owner leaves the lead unassigned and flags the source.
- Not processed: paused and unconfigured sources (ledger only); a connection without `leads.create` records nothing on the source.
- Duplicates: a matching lead and contact are recorded. The history shows both to the Owner, only the contact to the rep owning the new lead, and 404 to another rep and for an unknown lead. A manual lead has an empty history; a query string gives 400.
- Source list: order, outcome filter, paging, a cursor reused with another filter, bad queries, Rep 403, unknown source 404, and no submitted values.
- Reject attention: set at 11 of 20 and cleared at 10 of 20.
- Write-once rows: the app role is refused UPDATE and DELETE on submissions.
- Erasure: in batches of 2, a workspace's submissions, mapping and source are removed and another workspace's are kept; the purge order is declared.
- Browser:
  - Section and links: recent submissions with a linked lead, the duplicate note, and the rejection in words with no content; following the link to the lead.
  - Lead panel: source, provider and campaign for the owning rep; 404 and no panel for another rep; duplicates filtered per viewer; no panel for a manual lead.
  - States: loading with `aria-busy` while the page shows; failure with Try again.
  - Keyboard and width: Tab and Enter on a duplicate link; 390 px on both pages; no page errors.

Seen in screenshots: the lead page with the panel (1440 px); the connection page at 390 px with Recent submissions, after which the Deliveries list got words for lead capture's codes.

Not verified:
- Delivery-to-lead p95 (§K) on the target host.
- Provider notices with no payload (`fetch`), the first-delivery draft source (D123), backfill and test-lead sending: these need real provider adapters (S8a-2), which need the owner's app registrations.
- The erasure purge runs here as the migration role; the runner arrives with M11-C02.

Manual test steps:
1. As an Owner, set up lead capture on a custom webhook (M13-C06 steps) and activate it.
2. Send a signed request with `{"name":"Jo Price","email":"jo@example.com"}`. Once the worker runs, the Lead capture section lists "Lead created Jo Price"; open it, and the lead page shows "How this lead arrived".
3. Send `{"name":"","email":"x@example.com"}`. Expected: "Rejected. No last name in the enquiry, so no lead was created."

### 2026-12-22 · M14-C01 Option sets, lead source as a pick list, lifecycle stage · DONE (D84, D150, D151)

Summary: Customization gets workspace pick lists (option sets). Lead sources and Lifecycle stages are the two system lists. The migration seeds them for existing workspaces; newer workspaces get them on first use (D156).
- **Options.** Owners and Admins (`customization.manage`) add, rename, reorder, archive and restore options. Keys are fixed once saved; at most 100 options per list, archived ones included; labels unique among active options; a list keeps one active option; an option that a capture source uses as its default cannot be archived (`OPTION_IN_USE_AS_DEFAULT` with the count). Writers to one list are serialised with an advisory lock. Every change is audited as `option.*` on the `option-set` entity, with the list and key.
- **Lead source.** Leads and capture sources take any active Lead source key instead of the fixed enum. Records keep an archived value on edit; new values must be active (400 `INVALID_INPUT`).
- **Lifecycle stage.** New optional field on contacts and companies: create, edit, audit, list filter (a key or `none`) and list fingerprint.
- **Web.**
  - Settings → Customization (Owners and Admins): both lists with move up and down, Rename and Archive in a menu, archived options with Restore, and an add row whose key follows the label until edited.
  - Lead form, list filter, list column and lead page use the Lead sources list. The capture source dialog and Lead capture section use it too.
  - Contact and company forms gain Lifecycle stage. Lists gain a Stage column and a stage filter with "No stage". Record pages show the stage. Archived values read "(archived)".
  - Audit labels for `option.*` and "Pick list".

Migration: `0041_option_sets.sql`: `option_sets` and `option_set_options` with composite keys, checks, unique active label and RLS. Seeds for existing workspaces. `leads.source` and `capture_sources.lead_source` change from the enum check to the key pattern; `lifecycle_stage` on contacts and companies with key checks and indexes. The app role cannot UPDATE, DELETE or TRUNCATE sets, nor DELETE or TRUNCATE options. No data dropped.

Decisions: D156 (seeding, lead-source widening, refusals, restore position and repeats, read permission, filter-builder fields deferred to M14-C04).

Files changed:
- Database: `packages/database/{package.json,src/schema/{customization,leads,acquisition,customers}.ts,migrations/0041_*,migrations/meta/*,tests/foundation.test.mjs}`.
- Contracts: `packages/contracts/{package.json,src/{customization,leads,acquisition,customers}.ts}`.
- API contract: `docs/openapi/{openapi.yaml,shared/parameters.yaml,modules/{customization,leads,acquisition,customers}/*}` and the generated files.
- API: `apps/api/src/customization/*` (new), `apps/api/src/app.ts`, `apps/api/src/tenancy/permissions.ts`, `apps/api/src/leads/{leads,integration,controller,types}.ts`, `apps/api/src/acquisition/{sources,types,module,option-defaults}.ts`, `apps/api/src/customers/{companies,contacts,controller,types}.ts`.
- Web: `apps/web/features/customization/*` (new), `apps/web/app/w/[workspaceId]/settings/customization/*`, `apps/web/features/tenancy/app-shell.tsx`, `apps/web/features/leads/{labels,filters,public,lead-form,leads-list,lead-detail}.ts|tsx`, `apps/web/features/acquisition/{lead-capture,source-dialog}.tsx`, `apps/web/features/customers/{api,filters,lifecycle,company-form,contact-form,companies-list,contacts-list,company-detail,contact-detail,company-columns,contact-columns}.ts|tsx`, `apps/web/features/audit/labels.ts`.
- Docs: `docs/modules/tenancy/specification.md` (permission row).
- Tests: new `customization-options.test.mjs`, `customization-browser.test.mjs`; updated `tenancy-permissions.test.mjs` (new permission) and `leads.test.mjs` (`?source=BILLBOARD` is now a well-formed key matching nothing; malformed keys stay 400).

Checks:
- Contract: `pnpm api:check` reproduced the bundle. `pnpm api:diff HEAD` exits 1 with 20 findings, all the lead-source widening (15 response enums removed, 5 request patterns added), accepted in D156.
- Static: `pnpm typecheck` and `pnpm lint` pass; `pnpm architecture:check` 5/5; `pnpm docs:check` no problems.
- `node --test`:

| Suite | Result |
|---|---|
| customization-options | 12/12 |
| customization-browser | 7/7 |
| foundation | 4/4 |
| leads | 18/18 |
| companies | 15/15 |
| contacts | 16/16 |
| acquisition-sources | 11/11 |
| acquisition-processing | 13/13 |
| tenancy-permissions | 9/9 |
| leads-integration | 8/8 |
| leads-browser, lead-conversion-browser, companies-browser, contacts-browser, pipelines-browser | 1/1 each |
| acquisition-browser | 11/11 |
| acquisition-capture-browser | 8/8 |
| audit-browser | 11/11 |
| filter-browser | 9/9 |

Tests cover:
- Seeding once on first read (also under a second reader), purpose filter, bad queries.
- Add, rename (with a stale version 409), reorder, positions and audit contents.
- Boundary input: lowercase or long keys, blank, long or control-character labels, unknown properties, duplicate or incomplete reorder lists, unknown and malformed keys (404), another workspace's set (404).
- `OPTION_EXISTS` for a used key (archived too) and an active label; restore blocked by a taken label; restore to the end; repeat restore unchanged; `LAST_ACTIVE_OPTION`; `OPTION_LIMIT` at 100 including archived.
- `OPTION_IN_USE_AS_DEFAULT` from a capture source with the count; cleared once the source is archived; a capture source refused an archived source.
- Manager and Rep 403 on every write with nothing changed; Owner allowed.
- Concurrent adds: distinct positions; the same key twice gives one 201 and one 409.
- Lifecycle stage: create, filter by key and `none`, unknown and malformed refused, archived value kept on edit but refused as a new choice, clear to null, audit diff.
- Leads: a custom source at once, unknown and archived refused, filter, archived value kept on edit.
- RLS scoping and app-role DELETE and UPDATE refused.
- Migration: leads holding the ten old sources survive 0041 untouched, both lists seeded, a new well-formed key accepted by the column and a malformed one refused.
- Browser: Settings tab; add with suggested and edited key; duplicate and blank label errors; move up by keyboard; rename with focus return; archive and restore; last active stage refused in the dialog; Rep has no tab and no controls; lead form with a custom source; company form, Stage column, "No stage" filter; archived stage shown as "(archived)" and kept on edit; 390 px; failed load with Try again; no page errors.

Seen in screenshots: Customization at 1440 px and 390 px (the add button was moved to align with the inputs at 390 px after the first look); companies list filtered to "No stage".

Not verified:
- Drag to reorder from the mockup: move up and down buttons are used, as in Pipelines.
- Lead source and lifecycle stage in the filter builder (M14-C04, D156).

Manual test steps:
1. As an Owner, open Settings → Customization. Expected: Lead sources (10) and Lifecycle stages (3).
2. Type "Trade fair" under New source. Expected: Key shows TRADE_FAIR; Add source puts it last with a toast.
3. Create a lead and choose Source "Trade fair". Expected: the lead page shows "Source: Trade fair".
4. Archive "Trade fair". Expected: it leaves the lead form's choices; the lead still shows "Trade fair (archived)".
5. Create a company with Lifecycle stage "Customer"; on Companies, filter "No stage". Expected: the company is not listed.
6. As a Rep, open Settings. Expected: no Customization tab.

### 2026-12-22 · M14-C02 Custom field definitions and Settings → Customization → Fields · DONE (D84, D150, D151)

Summary: Owners and Admins define their own fields on leads, contacts, companies and deals (BR-CFG-003, BR-CFG-004). Values on records come in M14-C03.
- **Definitions.** The eleven types; key `[a-z][a-z0-9_]{0,39}` unique per record type for ever; label unique among active fields and never a built-in field's label; help text up to 200; required flag; decimals 0–6 for numbers; at most 100 fields per record type, archived included. Key, type, decimals and options are fixed: sending them on update is 400 `FIELD_IMMUTABLE`.
- **Pick list fields.** A SELECT or MULTI_SELECT field gets its own option set (kind `FIELD`), managed with the option operations of M14-C01.
- **Operations.** `listCustomFields` (any member), `createCustomField` (idempotent), `updateCustomField`, `reorderCustomFields`, `archiveCustomField` and `restoreCustomField` (`customization.manage`). Writers of one record type are serialised. Audited as `custom-field.created`, `.updated` (old and new values), `.archived` and `.restored`.
- **Erasure.** The customization purger removes fields, then options, then sets.
- **Web.** Customization opens with a Fields panel: record type switch, rows with label, key, type ("Number (2 decimals)", "Pick list (3 options)"), Required or Optional, move up and down, and a menu with Edit, Options (pick list fields) and Archive. Archived fields have their own section with Restore. The New field dialog has label, key following the label, type choices with one-line explanations, decimals or options, help text and Required. The page splits into `settings.tsx`; the pick list panel is reused for a field's options. Audit labels for `custom-field.*`.

Migration: `0042_custom_fields.sql`: `custom_field_definitions` with composite foreign keys to option sets and memberships, unique key per record type, unique option set, unique active label, checks tying decimals to NUMBER and the option set to pick list types, RLS, and REVOKE of DELETE and TRUNCATE for the app role. Additive.

Decisions: D157 (`FIELD_LABEL_EXISTS`, built-in labels in the contract, audit list, field option sets, restore and repeats, move buttons).

Files changed:
- Database: `packages/database/{src/schema/customization.ts,migrations/0042_*,migrations/meta/*,tests/foundation.test.mjs}`.
- Contracts: `packages/contracts/src/customization.ts`.
- API contract: `docs/openapi/{openapi.yaml,shared/parameters.yaml,modules/customization/*}` and the generated files.
- API: `apps/api/src/customization/{custom-fields,fields-controller,types,module,erasure,option-sets}.ts`, `apps/api/src/app.ts`.
- Web: `apps/web/features/customization/{api,queries,labels,fields,pick-lists,settings,public}.ts|tsx`, `apps/web/app/w/[workspaceId]/settings/customization/loading.tsx`, `apps/web/components/shared/radio-group-field.tsx` (optional `listClassName`), `apps/web/features/audit/labels.ts`.
- Tests (new): `customization-fields.test.mjs`, `customization-fields-browser.test.mjs`.

Checks:
- Contract: `pnpm api:check` reproduced the bundle; `pnpm api:diff HEAD` reports no breaking change.
- Static: `pnpm typecheck` and `pnpm lint` pass; `pnpm architecture:check` 5/5; `pnpm docs:check` no problems.
- `node --test`:

| Suite | Result |
|---|---|
| customization-fields | 13/13 |
| customization-fields-browser | 6/6 |
| customization-options | 12/12 |
| customization-browser | 7/7 |
| foundation | 4/4 |
| audit-browser | 11/11 |
| tenancy-permissions | 9/9 |

Tests cover:
- All eleven types created and listed in order with type, decimals, options, help text and required; fields per record type; audit contents.
- Idempotency: the same key returns the same field; other details with it are 409; a missing key is 400.
- Boundary input: key shape and length, blank and long labels, long help text, unknown type or record type, missing required flag, decimals missing, too large or on a non-number, options missing, empty, duplicated or on a non-pick-list, unknown properties, an `optionSetId` from the client, a built-in label (and the same label free on another record type), missing or unknown `entity` on the list.
- AC-CFG-005: `FIELD_IMMUTABLE` for key, type, decimals, record type and options with the property named; `FIELD_KEY_EXISTS` (archived too); `FIELD_LABEL_EXISTS`; `FIELD_LIMIT` at 100 including archived, per record type.
- Update: version conflict, empty change 400, unchanged values write nothing, built-in label 400, unknown field 404, audit old and new values.
- Archive and restore: repeats unchanged, archived listed last and hidden by default, restore blocked by a taken label, restore to the end.
- Reorder: full list, missing, unknown, duplicate and other-record-type lists refused.
- A field's options added through its option set, audited as list `FIELD`; system list unaffected.
- Manager and Rep: read allowed, every write 403, nothing changed.
- AC-CFG-004 isolation: another workspace sees nothing and gets 404; under RLS a field cannot point at another workspace's option set (composite foreign key); app-role DELETE refused.
- Concurrent creates of one key: one 201, one 409.
- Erasure in batches of 7 removes fields, options and sets.
- Browser: empty state; a field created by keyboard only with the key following the label; required, built-in label and duplicate key errors on their inputs; number and pick list fields with option keys suggested and duplicate options refused; edit with focus return; options dialog; reorder by keyboard; archive and restore; record type switch; Rep without controls; 390 px page and dialog; loading with `aria-busy`; failed load with Try again; no page errors.

Seen in screenshots: Fields at 1440 px with three fields above the pick lists; the New field dialog at 390 px, full screen with its actions pinned.

Not verified:
- Drag to reorder (move buttons instead, D157).
- Values on records, forms and record pages: M14-C03.

Manual test steps:
1. As an Owner, open Settings → Customization. Expected: Fields for Leads is empty, with New field.
2. New field: label "Packaging type", type Pick list, options "Box" and "Bag". Expected: key `packaging_type`, option keys BOX and BAG; the row reads "Pick list (2 options)".
3. Edit it and try to send a type change through the API. Expected: 400 `FIELD_IMMUTABLE`.
4. Archive it, open Archived fields and Restore. Expected: it returns as the last field.
5. As a Rep, open the page. Expected: fields listed, no buttons.

### 2026-12-22 · M14-C03 Custom values on leads, contacts, companies and deals · DONE (D84, D150, D151)

Summary: Records carry values for the workspace's own fields (BR-CFG-005 to BR-CFG-007, AC-CFG-006 to AC-CFG-008; the forms and record pages of AC-CFG-019).
- **Values.** `customFields` on the create and update inputs and views of leads, contacts, companies and deals. One shared validator (`@folio/contracts/custom-values`) checks every type in the form and in the API: text up to 255, long text up to 10,000, numbers with the field's decimals, money, dates from 2000-01-01, yes/no, pick lists (an archived option only when the record holds it), web address, email, and phone in E.164.
- **Rules.** Unknown key 400 `CUSTOM_FIELD_UNKNOWN`; archived field 400 `CUSTOM_FIELD_ARCHIVED`; bad value 400 `INVALID_INPUT` on `customFields.<key>`. Required on member create; on update a required value cannot be cleared, and older records stay editable. 64 KiB per record. Update merges, and `null` clears. Lead conversion and integration captures skip required custom fields (D158).
- **Audit.** `changes.customFields` lists the changed keys only, never values.
- **Web.** The four forms show active fields after the built-in ones, with the `*` marker, help text and errors on the inputs. Edits send changed values only. Record pages show the values formatted: money in the workspace currency, dates, Yes/No, option labels, links for URL and email, line breaks kept. Values of archived fields sit in a read-only "Archived fields" section.

Migration: `0043_custom_values.sql` adds `custom_values jsonb not null default '{}'` to leads, contacts, companies and deals, with an object-and-128 KiB check and a GIN index (`jsonb_path_ops`). Additive.

Decisions: D158 (stored by field ID, `INVALID_INPUT`, system creates, decimal strings, size, tags later).

Files changed:
- Database: `packages/database/{src/schema/{customers,leads,sales}.ts,migrations/0043_*,migrations/meta/*,tests/foundation.test.mjs}`.
- Contracts: `packages/contracts/{package.json,src/custom-values.ts,src/customization.ts,src/customers.ts,src/leads.ts,src/sales.ts}`.
- API contract: `docs/openapi/modules/{customization,customers,leads,sales}/*` and the generated files.
- API: `apps/api/src/customization/{custom-values,public,types}.ts`, `apps/api/src/customers/{companies,contacts,types}.ts`, `apps/api/src/leads/{leads,types}.ts`, `apps/api/src/sales/{deals,types}.ts`.
- Web: `apps/web/features/customization/{custom-values.tsx,public.ts}`, the lead, contact, company and deal forms and detail pages.
- Tests (new): `custom-values.test.mjs`, `customization-values.test.mjs`, `customization-values-browser.test.mjs`.

Checks:
- Contract: `pnpm api:check` reproduced the bundle; `pnpm api:diff HEAD` reports no breaking change.
- Static: web `tsc --noEmit` and `pnpm lint` pass; `pnpm architecture:check` 5/5; `pnpm docs:check` no problems.
- `node --test`:

| Suite | Result |
|---|---|
| custom-values (unit) | 2/2 |
| customization-values | 8/8 |
| customization-values-browser | 6/6 |
| foundation | 4/4 |
| companies, contacts, leads, deals | 15/15, 16/16, 18/18, 20/20 |
| lead-conversion, leads-integration, acquisition-processing | 19/19, 8/8, 13/13 |
| customization-fields, query, reports | 13/13, 15/15, 14/14 |
| leads, lead-conversion, companies, contacts, deals, pipelines browser | 1/1 each |
| customization-browser, customization-fields-browser | 7/7, 6/6 |

Tests cover:
- Every type stored by ID and shown by key; the audit lists keys only.
- Bad values of each type and 64 KiB over the limit refused with nothing stored.
- Merge and clear; required on create and on clearing; older records still editable.
- An archived field read-only, then editable after restore; an archived option kept by the record that holds it.
- Contacts, leads and deals; conversion with required fields succeeds.
- Browser: required marker; errors on the custom inputs with focus on the first; every type through the form, by keyboard for the multi-select; values formatted on the page; edit sends only the changed key with `null` to clear; required value cannot be cleared; archived section read-only with no input in the form; long text line breaks; URL link with `noopener`; deal edit; 390 px form and pages fit; no page errors.

Seen in screenshots: lead form errors and lead page at 1440 px; company page with the archived section; lead form and page at 390 px.

Not verified:
- Filters, sorts and columns on custom fields: M14-C04.
- Bulk edit and import of custom values: not in this chore.

Manual test steps:
1. In Settings → Customization, add a required text field "Badge number" on leads. Open New lead. Expected: "Badge number *" after Owner.
2. Save without it. Expected: "Enter Badge number." under the field, focus on it, nothing saved.
3. Fill it and save. Expected: the lead page shows Badge number among the details.
4. Archive the field in Settings, then reopen the lead. Expected: "Archived fields" with the value, and no input in Edit lead.

### 2026-12-22 · M14-C04 Custom descriptors in filters, sorts and columns · DONE except AC-CFG-020 (D84, D150, D151)

Summary: The workspace's own fields work like built-in fields in lists (REQ-CFG-004, REQ-CFG-008, AC-CFG-009).
- **Descriptors.** `getFieldDescriptors` lists the active custom fields after the built-in ones (`custom.<key>`, source `CUSTOM`), per workspace. Lead source and the new lifecycle stage filter on contacts and companies take their choices from the pick lists.
- **Compiler.** New type `number`. A `matchAny` hook lets an owner replace "is"/"is any of" with containment. Customization builds each expression from the field ID and validated type; values are always parameters. Owners read their fields once per unit of work and parse the query inside it.
- **Web.** A Columns menu on the lead, contact, company and deal lists lets members show custom fields (address `columns=`, at most 20). Clicking a sortable custom header sorts by it through the query operation, keeping the quick filters. Stacked rows below 768 px list the chosen columns. The filter builder offers custom fields with their choices, and a decimal keypad for numbers.
- **Benchmark.** `apps/api/benchmarks/custom-values.mjs` (TC-CFG-008, spike S-A) is kept as a repeatable script.

Migration: none. The GIN indexes come from M14-C03.

Decisions: D159 (descriptors, `number`, containment, contract widening, columns, S-A result). Readiness checklist item 22.

Spike S-A (100,000 leads, 20 custom fields, 815 bytes of values per lead, 30 rounds, this laptop). p95 in ms for Owner, Manager and Rep; Owner sees about 90,000:

| Question | With values | Fields without values |
|---|---|---|
| Plain list, newest first | 408 / 183 / 82 | 349 / 193 / 64 |
| Status and created | 79 / 86 / 70 | 94 / 247 / 116 |
| Pick list equality | 225 / 281 / 85 | 223 / 100 / 61 |
| Number range | 481 / 267 / 126 | 105 / 67 / 62 |
| Multi-select containment | 444 / 313 / 85 | 196 / 102 / 41 |
| All three together | 197 / 172 / 94 | 163 / 80 / 42 |
| Three with status, sorted by number | 277 / 164 / 99 | 316 / 200 / 86 |
| Sort by money | 341 / 156 / 292 | 345 / 346 / 77 |

Result: **not met**. The over-budget cases are the Owner's very large lists, and the plain list is over budget even without values. The cost is counting and sorting about 90,000 visible rows, so it is not the JSONB storage. Run-to-run noise on this machine is large (for example the Manager's "status and created" at 86 and 247 ms). Owner decision: readiness checklist item 22.

Files changed:
- Contracts: `packages/contracts/src/analytics.ts` (`number`, source `CUSTOM`).
- API contract: `docs/openapi/modules/analytics/{schemas,paths}.yaml` and the generated files.
- API: `apps/api/src/platform/query.ts`, `apps/api/src/customization/{descriptors,public}.ts`, `apps/api/src/{leads,customers,sales}/{fields,queries}.ts`, `leads.ts`, `companies.ts`, `contacts.ts`, `deals.ts`, `apps/api/src/analytics/{controller,types}.ts`.
- Web: `apps/web/features/customization/{custom-columns.tsx,custom-values.tsx,public.ts}`, `apps/web/components/ui/dropdown-menu.tsx` (checkbox item), `apps/web/features/analytics/{api,quick,public,filter-builder}.ts|tsx`, the lead, customer and deal `api.ts`, `filters.ts`, `queries.ts` and list pages.
- Tests: new `customization-query.test.mjs`, `customization-columns-browser.test.mjs`, `benchmarks/custom-values.mjs`. Changed `query.test.mjs` (lifecycle stage added to the expected contact and company fields; nothing removed). `customization-values-browser.test.mjs` renamed to its spec ID TC-CFG-007 and uses `textContent`.

Checks:
- Contract: `pnpm api:check` reproduced the bundle. `pnpm api:diff HEAD` reports 2 errors, both `response-property-enum-value-added` (`number`, `CUSTOM`), accepted in D159.
- Static: `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check` 5/5.
- `node --test`:

| Suite | Result |
|---|---|
| customization-query | 9/9 alone, three runs; failed once in the batch run, at setup, with no error printed (unexplained) |
| customization-columns-browser | 6/6 |
| query, conditions, search, reports | 15/15, 5/5, 7/7, 14/14 |
| leads, contacts, companies, deals, lead-conversion, acquisition-processing | 18, 16, 15, 20, 19, 13 (all pass) |
| customization-values, customization-values-browser, customization-fields-browser | 8/8, 6/6, 6/6 |
| filter-browser, leads, contacts, companies, deals browser | 9/9, 1/1 each |

Tests cover:
- Metadata: types, operators, sortability, order, choices; archived fields absent; no SQL, columns or field IDs published; per workspace.
- Filters of every type, with built-in fields and in nested groups; literal `%`, `_` and `\`; phone punctuation.
- Sorts with empty values last, and keyset pages across a custom sort.
- Refusals: unknown, archived and raw-column fields, bad numbers and dates, unknown options, wrong operators, unsortable fields.
- Injection fixtures return no extra rows and change nothing.
- Rep scope and other workspaces still apply.
- Pick list choices on lead source and lifecycle stage.
- Contact, company and deal custom filters and sorts.
- Browser: Columns menu by keyboard; columns kept in the address and after clearing filters; custom sort both ways with a quick filter; filter builder fields and multi-select operators; deal column; an empty menu pointing Owners to Settings and telling Reps there are none; 390 px stacked rows.

Seen in screenshots: leads with two custom columns at 1440 px; stacked rows with custom values at 390 px.

Not verified:
- AC-CFG-020 (see above).
- Saved views of columns: M14-C06.

Manual test steps:
1. Add a pick list field "Interest" on leads and set it on two leads. Open Leads → Columns → tick Interest. Expected: an Interest column; the address has `columns=interest`.
2. Add filter → Field: Interest → is → Wholesale → Apply. Expected: only the matching leads.
3. Clear filters. Expected: the Interest column stays.

### 2026-12-22 · M14-C05 Tags · DONE (D84, D150, D151)

Summary: Workspaces define tags and members tag records (REQ-CFG-005, AC-CFG-010, BR-CFG-009).
- **Tags.** Name 1–40 characters, unique case-insensitive among active tags; 8 colours; archived, never deleted. `listTags`, `createTag`, `updateTag`, `archiveTag` with version checks, `TAG_EXISTS` and `TAG_LIMIT` (500, `[OPEN]`). Audited as `tag.created`, `tag.updated`, `tag.archived`. New permission `tags.manage` (Owner, Admin, Manager).
- **Records.** Leads, contacts, companies and deals take `tagIds` (at most 20, unique) in create and update, under the record's own permission. Only newly added tags must be active tags of the workspace, so a kept archived tag survives an edit. Owners audit `tagIds` as old and new IDs.
- **Lists.** Field `tags` filters with "is any of" (array overlap, GIN index) and "is not set"/"is set".
- **Web.** Settings → Customization → Tags: name, colour, record count, New, Edit and Archive dialogs, archived tags folded away. Managers see only this section. Forms have a tag picker (removable chips and a searchable list of active tags). Record pages show tags as chips, archived ones marked.

Migration: `0044_tags.sql`. It adds the `tags` table (RLS, no DELETE or TRUNCATE for the app role) and `tag_ids uuid[]` with a check of at most 20 and a GIN index on `leads`, `contacts`, `companies` and `deals`. It only adds; nothing is dropped.

Decisions: D160. Readiness checklist item 23 (workspace limit).

Files:
- Database: `packages/database/src/schema/{customization,customers,leads,sales}.ts`, `migrations/0044_tags.sql`, `meta/_journal.json` and the snapshot, `tests/foundation.test.mjs` (count 45, table `tags`).
- Contracts: `packages/contracts/src/{customization,customers,leads,sales}.ts`.
- API contract: `docs/openapi/modules/customization/{paths,schemas}.yaml`, the owners' `schemas.yaml`, the customers `paths.yaml` examples, `shared/parameters.yaml` (`TagId`), `openapi.yaml`, and the regenerated files.
- API: `apps/api/src/customization/{tags,tags-controller,types,module,public,erasure}.ts`, `apps/api/src/{leads,customers,sales}/tag-usage.ts` (new), and the owners' `fields.ts`, `types.ts` and `module.ts`, `leads.ts`, `companies.ts`, `contacts.ts`, `deals.ts`, `tenancy/permissions.ts`, `app.ts` (strict inputs).
- Web: `apps/web/app/design-system.css` (`--tag-*`), `features/customization/{tags.tsx,api.ts,queries.ts,settings.tsx,public.ts}`, `features/tenancy/{app-shell,settings-nav}.tsx`, the four forms and record pages.
- Spec: `docs/modules/tenancy/specification.md` (row `tags.manage`).
- Tests: new `customization-tags.test.mjs` (TC-CFG-004 tags part) and `customization-tags-browser.test.mjs` (TC-CFG-007 tags part). Changed: `query.test.mjs` and `filter-browser.test.mjs` (the new `tags` field added to the expected lists), and `tenancy-permissions.test.mjs` (`tags.manage`). Nothing removed.

Checks:
- Contract: `pnpm api:check` reproduced the bundle. `pnpm api:diff HEAD` found no breaking changes.
- Static: `pnpm typecheck`, `pnpm lint` and `pnpm architecture:check` (5/5) pass.
- `node --test`:

| Suite | Result |
|---|---|
| customization-tags, customization-tags-browser | 9/9, 7/7 |
| query, conditions, search, reports | 15/15, 5/5, 7/7, 14/14 |
| leads, contacts, companies, deals, lead-conversion, acquisition-processing | 18, 16, 15, 20, 19, 13 (all pass) |
| tenancy-permissions, foundation | 9/9, 4/4 |
| customization-values, -query, -fields, -options | 8/8, 9/9, 13/13, 12/12 |
| filter-browser, customization-browser, -values-browser, -columns-browser, -fields-browser | 9/9, 7/7, 6/6, 6/6, 6/6 |
| leads, contacts, companies, deals browser | 1/1 each |

Tests cover:
- Create, rename, recolour and archive, including refusals: Rep 403; bad name or colour 400; unknown field 400; duplicate name 409 (case-insensitive); stale version 409; unknown tag 404.
- Archiving twice and saving unchanged values are no-ops. An archived tag's name is free again.
- Tag IDs on all four record types. Refused with 400 and nothing stored: unknown, other-workspace, repeated or malformed IDs, 21 tags, and a newly added archived tag. The database check also refuses 21.
- Keeping an archived tag on edit works. A Rep can tag their own lead.
- Audit carries old and new IDs. Record counts go to managers; Reps get `null`.
- Filters "is any of" and "is not set" on every list. A tag that is not a choice is refused.
- The workspace limit, with archived tags counted.
- RLS isolation; the app role cannot delete tags; erasure empties the workspace's tags and leaves another workspace's.
- Browser:
  - A Manager sees only Tags. Empty state, a name error, a duplicate name error, and the colour chosen by keyboard.
  - Edit returns focus to the menu. A Rep has no Customization tab.
  - The picker adds and removes tags; the update sends only the new set.
  - Chips show on the record page; an archived tag is kept and marked, and no longer offered.
  - The leads filter by tag works. At 390 px, Settings and the form fit with no sideways scroll.

Seen in screenshots: Tags section at 1440 px; the New tag dialog with the colour grid; the lead form picker at 390 px with an archived chip.

Not verified:
- Tags as list columns: the spec asks for filters only.
- Saved views: M14-C06.

Manual test steps:
1. As a Manager, open Settings → Customization. Expected: only the Tags section.
2. New tag → "Newsletter", Teal → Create tag. Expected: the toast "Tag “Newsletter” created." and a row with 0 records.
3. As an Owner, edit a contact → Add a tag → Newsletter → Save. Expected: a Newsletter chip under Tags on the contact page.
4. Archive Newsletter in Settings. Expected: the contact shows "Newsletter (archived)", and the picker no longer offers it.
5. Contacts → Add filter → Tags → is any of → Newsletter (archived) → Apply. Expected: only that contact.

Security: tag writes need `tags.manage`, checked on the server. Record tagging uses the owner's update policy. Tag IDs are checked under RLS and against the workspace, and every value is a bound parameter.

### 2026-12-22 · M14-C06 Saved views, default views, views bar; erasure · DONE (D84, D150, D151)

Summary: Members save a list's filter, columns and sort as views. Lists apply them in the viewer's own scope, check them at every use, and open a member's default view (REQ-CFG-006, REQ-CFG-007, REQ-CFG-011; AC-CFG-011–015, 019, 021).
- **API.** `listSavedViews`, `createSavedView`, `updateSavedView`, `deleteSavedView`, `setDefaultView`.
- **Sharing.** Visibility `PRIVATE`, `TEAM` (needs `views.share` and one of the caller's teams) or `WORKSPACE` (needs `customization.manage`).
- **Limits.** 50 views per member (`VIEW_LIMIT`); names unique per member and list (`VIEW_EXISTS`). Shared views are audited.
- **Checks at use.** Each view is checked against the list's current fields: `needsAttention`, with problems naming the field's label.
- **Queries.** The four query operations take `viewId`: the view's filter joins the request's with AND, and the view's sort applies when the request has none. A view that needs attention adds nothing, and the response's `view` says so.
- **Permission.** New `views.share` (Owner, Admin, Manager).
- **Web.** A views bar on leads, contacts, companies and deals:
  - Built-in list and saved views, with badges for Everyone or a team, Default and Needs attention.
  - Save view (dialog with name, who can use it, open by default), Save changes, and a menu to rename or share, set or stop default, and delete.
  - Banners for a view that needs attention or is no longer available.

Migration: `0045_saved_views.sql` adds `saved_views` and `member_view_defaults`, with composite FKs (team and default cascade), checks and RLS. It only adds.

Decisions: D161.

Files:
- Database: `packages/database/src/schema/customization.ts`, the migration, journal and snapshot, `tests/foundation.test.mjs` (count 46, two tables).
- Contracts: `packages/contracts/src/customization.ts` (view inputs), `analytics.ts` (`viewId`).
- API contract: customization `paths.yaml` and `schemas.yaml`, `shared/parameters.yaml` (`SavedViewId`), `openapi.yaml`, analytics `RecordQueryInput.viewId`, and `view` on the four list responses. Generated files regenerated.
- API: `apps/api/src/customization/{views,views-controller,types,module,public,erasure}.ts`, `{leads,customers,sales}/list-views.ts` (new), the owners' `module.ts`, `types.ts` and query methods, `tenancy/{scope,public,permissions}.ts`, `analytics/types.ts`, `app.ts`.
- Web: `features/customization/{views.tsx,api.ts,queries.ts,public.ts}`, `features/analytics/api.ts`, and the lead, customer and deal `api.ts`, `filters.ts`, `queries.ts` and list pages, plus `deals-board.tsx`.
- Spec: `docs/modules/tenancy/specification.md` (row `views.share`).
- Tests: new `customization-views.test.mjs` (TC-CFG-006) and `customization-views-browser.test.mjs` (TC-CFG-007 views part); `tenancy-permissions.test.mjs` (`views.share`). Nothing removed.

Checks:
- Contract: `pnpm api:check` reproduced the bundle. `pnpm api:diff HEAD` found no breaking changes.
- Static: `pnpm typecheck`, `pnpm lint` and `pnpm architecture:check` (5/5) pass.
- `node --test`:

| Suite | Result |
|---|---|
| customization-views, customization-views-browser | 11/11, 7/7 |
| query, conditions, search, reports | 15, 5, 7, 14 (all pass) |
| leads, contacts, companies, deals, lead-conversion, acquisition-processing | 18, 16, 15, 20, 19, 13 (all pass) |
| tenancy-permissions, foundation | 9/9, 4/4 |
| customization-values, -query, -fields, -options, -tags | 8, 9, 13, 12, 9 (all pass) |
| filter-browser, board-browser, the four list browser tests | 9/9, 1/1, 1/1 each |
| customization-browser, -values-, -columns-, -fields-, -tags-browser | 7, 6, 6, 6, 7 (all pass) |

Tests cover:
- Sharing refusals: Rep team or workspace view 403; Manager with a team they are not in, or a workspace view, 403; team id without TEAM visibility 400.
- Who sees what, per member.
- A shared view lists only the viewer's records. The view's filter is joined with the request's, and the request's sort wins.
- `viewId` refusals: another member's private view, another team, an unknown or malformed ID, a view of another list.
- Bad filters, columns and sorts return 400 with the path.
- Limit 50, and duplicate names per member and list.
- Updates by the creator; an Owner may edit shared views; another member's private view is 404; a version conflict is 409; unchanged values write nothing.
- Audit of shared views only, with changed keys.
- An archived field makes a view need attention, and it is not applied in part.
- Default views: set, refused when not visible or of another list, dropped when the member leaves the team or the view is deleted.
- A team going removes its views. RLS, and erasure of views and defaults.
- Browser:
  - Save a filtered list as a shared default; a plain address opens the default; "All leads" stays built-in.
  - Save changes by keyboard; a Rep uses the shared view in their own scope with no edit actions and sets their own default.
  - The needs-attention banner, a view no longer available, and deleting.
  - Contacts, companies and deals have the bar. 390 px has no sideways scroll.

Seen in screenshots: the save dialog, the bar with badges, the needs-attention banner at 1440 px, and leads at 390 px.

Not verified: a view menu at 390 px with many views. The bar scrolls sideways inside itself, which was not driven by touch.

Manual test steps:
1. Leads → click the New chip → Save view → name "New this week", Everyone, tick "Open this view…" → Save. Expected: the tab is current with a star and "Everyone".
2. Open Leads again from the menu. Expected: "New this week" opens.
3. Columns → tick a field → Save changes. Expected: the toast "View … saved." and the column stays.
4. Archive that field in Settings, then open the view. Expected: "Needs attention", a banner naming the column, all leads shown.

Security: views store filter data, never SQL. They are applied inside the owner's scope and checked again at use. Sharing is checked on the server, team membership at creation and at use, and RLS applies on both tables.

### 2026-12-22 · M15-C01 CSV import: upload, parsing, staging, mapping; wizard steps 1–2 · DONE (D84, D150, D151)

Summary: Owners, Admins and Managers upload a CSV of companies, contacts or leads. The server parses it in memory, stages its rows and suggests a mapping; the creator maps the columns, and the job can be cancelled (REQ-DAT-001, REQ-DAT-002; AC-DAT-001–004, 017).
- **API.** `createImport` (multipart, Idempotency-Key), `listImports`, `getImport`, `saveImportMapping`, `cancelImport`.
- **File rules.** RFC 4180, UTF-8 with an optional byte-order mark, comma, semicolon or tab, a header, 5 MiB, 10,000 rows, 100 columns, 10,000 characters a cell. Refusals are 400 `FILE_INVALID` with `reason` and `line`, and create no job. The bytes are stored nowhere.
- **Participants.** New Platform kind `import`; Leads and Customers register their importable fields, active custom fields included, and their group rules.
- **Mapping.** `MAPPING_INVALID` (unknown field or column, a field or column twice, companies for a non-contact import), `MAPPING_INCOMPLETE` (required field or group), `OWNER_NOT_ALLOWED` (another default owner by a Manager, or an inactive member). Remapping a validated job returns it to `MAPPED`.
- **Access.** Only the creator maps; the creator, an Owner or an Admin reads and cancels; others get 404. Audited as `import.uploaded` and `import.cancelled`.
- **Permissions.** New `data.import` and `data.export` (Owner, Admin, Manager).
- **Web.** `/w/{ws}/imports/new`: the four steps, step 1 (record type, file chooser and drop zone, limits stated, server reasons shown) and step 2 (each column with examples, a field picker, suggestions marked, what is still required, default owner for Owners and Admins, "create missing companies" for contacts, save and cancel). The job is in the address, so a reload resumes. An Import action on the leads, contacts and companies lists.

Migration: `0046_imports.sql` adds `import_jobs` and `import_rows` (composite FKs, checks, RLS, no DELETE for the app role) and `import_job_id` with a partial index on `leads`, `contacts` and `companies`. It only adds.

Dependencies: `busboy` 1.6.0 and `@types/busboy` 1.5.5 (D162). `pnpm audit --audit-level high`: no high findings (5 moderate, unchanged).

Decisions: D162.

Files:
- Database: `packages/database/src/schema/{data-transfer,leads,customers}.ts`, `package.json`, the migration, journal and snapshot, `tests/foundation.test.mjs` (count 47, two tables).
- Contracts: `packages/contracts/src/data-transfer.ts`, `package.json`.
- API contract: `docs/openapi/modules/data-transfer/{paths,schemas}.yaml` (new), `openapi.yaml`, `shared/parameters.yaml` (`ImportJobId`). Generated files regenerated.
- API: `apps/api/src/data-transfer/{csv,upload,cursor,imports,types,controller,erasure,module}.ts` (new), `platform/{imports,public}.ts`, `{leads,customers}/import.ts` (new) and `module.ts`, `customization/{descriptors,public}.ts`, `tenancy/{permissions,pipeline,public}.ts`, `auth/{http,access}.ts`, `app.ts`.
- Web: `features/data-transfer/{api,queries,labels,import-wizard,import-button,public}` (new), `app/w/[workspaceId]/imports/new/{page,loading}.tsx` (new), `features/tenancy/api.ts` (FormData bodies), the three list pages.
- Spec: tenancy rows `data.import` and `data.export`; data-transfer BR-DAT-001 (`NO_ROWS`) and BR-DAT-004 (contact rule), per D162.
- Tests: new `data-transfer-csv.test.mjs` (TC-DAT-001, mapping rules), `data-transfer-imports.test.mjs` (TC-DAT-002), `data-transfer-import-browser.test.mjs` (TC-DAT-006 import part); `stack.mjs` sends FormData; `tenancy-permissions.test.mjs`. Nothing removed.

Checks:
- Contract: `pnpm api:check` reproduced the bundle. `pnpm api:diff HEAD` found no breaking changes.
- Static: `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check` (5/5) and `pnpm docs:check` pass.
- `node --test`:

| Suite | Result |
|---|---|
| data-transfer-csv, data-transfer-imports, data-transfer-import-browser | 12/12, 13/13, 7/7 |
| leads, contacts, companies, tenancy, tenancy-permissions, query | 18, 16, 15, 8, 9, 15 (all pass) |
| customization-fields, -views, -tags | 13, 11, 9 (all pass) |
| leads-, contacts-, companies-browser, customization-views-browser, filter-browser | 1, 1, 1, 7, 9 (all pass) |
| foundation | 4/4 |
| security | 11 of 12 subtests pass; `updateOption` answers 404 where the sweep expects 400 (see below) |

Tests cover:
- Parser: delimiters and ties, quotes, doubled quotes and line breaks in cells, CRLF, LF and CR, BOM, accents and emoji, blank lines; `NOT_UTF8` for Latin-1, UTF-16 and binary; `NO_HEADER`, `NO_ROWS`; `MALFORMED_ROW` with the line for width, unclosed quote, text after a quote and a bare quote; each limit at and over the boundary.
- API: staging and samples, audit, the idempotency record holding only the job ID; a repeated key returns the same job, the key with another file is 409, no key is 400; every refused file creates no job; not multipart, missing or unknown entity, no file, extra parts and a foreign Origin; a Rep is 403; another Manager and another workspace get 404; an Owner reads but cannot map another member's job; RLS and no DELETE; paging and bad cursors; each mapping error with its details; default owner rules; companies only by Owners and Admins; remapping a validated job; cancel rules and final state; erasure.
- Browser: Import on the three lists, not for a Rep; a Rep sent to the wizard sees why; keyboard through the record type, send without a file (focus returns to the chooser), server refusals with the reason and line, a file over 5 MB refused before sending, a valid file; the loading skeleton, suggestions, the required-field list, a field on two columns, saving by keyboard, resuming after a reload; 390 px without sideways scroll; a failed read with retry; a missing job; cancelling through the confirm dialog.

Seen in screenshots: step 1 with an error at 1440 px, step 2 at 1440 and 390 px (the table stacks into cards), the cancel dialog.

Not verified:
- Dragging a file onto the drop zone (Playwright sets the file through the input; the drop handler is not driven).
- The `security` sweep's `updateOption` result. It is in customization option sets, which this chore does not change, and was not run at the previous commit to confirm it predates M15.
- `customization/tags.tsx` uses `sm:` classes, which the theme does not define (only `md`, `lg`, `xl`). Not changed here.

Manual test steps:
1. Leads → Import. Expected: "Import leads", step 1 current.
2. Choose a CSV saved in a non-UTF-8 encoding → Upload and continue. Expected: the "CSV UTF-8" message; no step change.
3. Choose a valid CSV with a header → Upload and continue. Expected: step 2, the file name and row count, suggested fields marked.
4. Set the last name column to "Don’t import". Expected: "Still to map: Map a column to Last name." Set it back → Save mapping. Expected: "Mapping saved."
5. Reload. Expected: the saved mapping. Cancel import → confirm. Expected: "This import was cancelled".

Security: the upload is read in memory with hard limits before parsing, and the parser stops at the first problem. Origin and CSRF apply to the upload; the multipart check runs after authentication. Jobs are scoped by RLS and composite keys, readable by their creator, Owners and Admins only. The idempotency record keeps no file data.

### 2026-12-22 · M15-C02 CSV import: dry run, commit, issues file, purge; wizard steps 3–4 and imports list · DONE (D84, D150, D151)

Summary: the importer checks the staged rows without saving anything, reviews what will be created, skipped or refused, then imports. A stopped import resumes without creating a row twice. Staged cells are purged after seven days (REQ-DAT-003 to REQ-DAT-005; AC-DAT-005–011, 018).
- **API.** `validateImport` and `commitImport` (202, `expectedVersion`), `listImportRows` (verdict, result, cursor), `downloadImportIssues` (`text/csv`, the rows not created with a Reason column; 410 `CELLS_PURGED` after the purge). `processedCount` on the job.
- **Worker.** Job `data-transfer.import` in batches of 200 under a per-workspace advisory lock; recovery task every 5 minutes; purges `data-transfer.validated-jobs` and `data-transfer.staged-cells`.
- **Owners.** Leads, Companies and Contacts expose `createIn(tx, actor, input, importJobId)`, so imported records go through the same validation, ownership policy, audit (with `importJobId`) and outbox as a form. Duplicates: lead email or phone, contact email, company domain, among active records; the duplicate's ID only if the importer can see it.
- **Web.** Step 3: progress while checking, then Ready, Already in Folio and Errors, the rows not imported with their reason, a download, Back to mapping, Import N. Step 4: progress, the result with the list link and the download, or why it stopped with Resume. `/w/{ws}/imports`: the jobs with status, counts, creator and time; empty state; Show more. "Check rows" replaces "Save mapping".

Migration: `0047_import_messages.sql` adds `import_rows.error_message` with its length check and the RLS policies for the purge, sweep and recovery system jobs. It only adds.

Decisions: D163.

Files:
- Database: `packages/database/src/schema/data-transfer.ts`, the migration, journal and snapshot, `tests/foundation.test.mjs` (count 48).
- Contracts: `packages/contracts/src/data-transfer.ts`.
- API contract: `docs/openapi/modules/data-transfer/{paths,schemas}.yaml`, `openapi.yaml`, `shared/responses.yaml` (`ApiGone`, `NOTHING_TO_IMPORT`). Generated files regenerated.
- API: `data-transfer/{process (new),imports,controller,types,module,csv}.ts`, `platform/{imports,public,database}.ts`, `customization/{import-text (new),public}.ts`, `leads/{leads,import}.ts`, `customers/{companies,contacts,import}.ts`, `tenancy/directory.ts`.
- Web: `features/data-transfer/{api,queries,labels,import-wizard,public}.ts(x)`, `imports-list.tsx` (new), `app/w/[workspaceId]/imports/{page,loading}.tsx` (new).
- Tests: new `data-transfer-commit.test.mjs` (TC-DAT-003, TC-DAT-005); `data-transfer-import-browser.test.mjs` extended to steps 3–4 and the list. Nothing removed.

Checks (baseline a9fd0cd):
- Contract: `pnpm api:check` exit 0, bundle reproduced. `pnpm api:diff HEAD`: no breaking changes.
- Static: `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check`, `pnpm docs:check` exit 0. `pnpm --filter @folio/web build` exit 0.
- `node --test`:

| Suite | Result |
|---|---|
| data-transfer-commit, -imports, -csv | 13/13, 13/13, 12/12 |
| data-transfer-import-browser | 11/11 (10 subtests) |
| leads, contacts, companies, lead-conversion, acquisition-processing | 18, 16, 15, 19, 13 (all pass) |
| foundation | 4/4 |
| security | the new operations pass the sweep; `updateOption` still answers 404 where 400 is expected, as at M15-C01 |

Tests cover: the dry run's verdicts with nothing created, audited or queued; in-file and in-Folio duplicates; owner-column and default-owner rules for a Manager; refusals with field and message; paging rows; the issues file (BOM, formula cells escaped); the commit's records, audit and untouched existing records; a crash in batch 2 of 450 rows, then resume to exactly 450; two runs at once; a row refused only at commit; a deactivated importer in each phase; contact company linking, ambiguity and creation; company domain duplicates; every invalid transition; the purge, the sweep and the 410; recovery of a stuck job. Browser: checking by keyboard, progress, the review's counts and rows, reload resumes, back to mapping and check again, 390 px without sideways scroll, importing, a stopped import resumed by keyboard, the result and its list link, the imports list at 1440 and 390 px, the empty list, cancelling a new job.

Seen in screenshots: the review, the stopped import and the result at 1440 px; the imports list at 390 px (fixed: the file name wrapped one letter per line).

Not verified:
- The worker process running the job through Redis end to end; tests call the runner in the API process.
- The download links in the browser (their `href` is checked; the file is checked through the API).

Manual test steps:
1. Leads → Import → upload a CSV with one invalid email and one repeated email → Check rows. Expected: "Checking N rows", then Ready, Already in Folio 1, Errors 1 and both rows with reasons.
2. Download these rows. Expected: a CSV with Row, the headers and Reason.
3. Import N leads. Expected: progress, then "Imported N leads"; Go to leads shows them.
4. All imports. Expected: the job, Completed, its counts.

Security: imported records pass the owners' own validation, policy and audit. Batches run under the importer's actor and stop if the importer leaves. Duplicate IDs are shown only when visible. System jobs use narrow RLS policies keyed on their name. The issues file escapes formula cells, and staged personal data is purged after seven days.

### 2026-12-22 · M15-C03 CSV export: participants, streaming and stored files, download, expiry; export dialog; erasure · DONE (D84, D150, D151)

Summary: Owners, Admins and Managers export a lead, contact, company or deal list as CSV, with the list's filter or view and the columns they choose. Up to 5,000 rows download at once. Larger lists are prepared in the background, kept for 7 days and downloadable only by their creator. Every export is audited (REQ-DAT-008 to REQ-DAT-011; AC-DAT-012–016, 019, 020). M15 is done.
- **API.** `createExport` (200 `text/csv` or 202 job), `listExports`, `downloadExport`.
- **Owners.** Leads, Contacts, Companies and Deals register `export` participants. Their list queries share one plan, so the export is the list's exact query inside the visibility scope.
- **Worker.** Job `data-transfer.export` writes the file to the Blob store, then emits `data-transfer.export-ready`. Purge `data-transfer.export-files`. `data-transfer.import-finished` is now emitted with each completed import.
- **Web.** An Export button and dialog on the four lists: the count, columns preselected from the list, move up or down by keyboard, an immediate download or "we're preparing the file". A `/w/{ws}/exports` page with downloads. Page header actions wrap at 320 px.

Migration: `0048_exports.sql` adds `export_jobs` with composite keys, checks, RLS, no DELETE for the app role, and purge policies for system job `purge-expired`. It widens the `outbox_events_type` check to accept a hyphenated context; existing rows all match. It only adds or widens.

Configuration: `EXPORT_MAX_ROWS` (100,000), `EXPORT_PER_HOUR` (10) and `EXPORT_RETENTION_DAYS` (7), all `[OPEN]` defaults.

Decisions: D164.

Files:
- Database: `packages/database/src/schema/{data-transfer,platform}.ts`, the migration, journal and snapshot, `tests/foundation.test.mjs` (count 49, `export_jobs`).
- Config and contracts: `packages/config/src/env.ts`, `packages/contracts/src/data-transfer.ts`.
- API contract: `docs/openapi/modules/data-transfer/{paths,schemas}.yaml`, `openapi.yaml`, `shared/parameters.yaml` (`ExportId`). Generated files regenerated.
- API: `platform/{exports (new),public}.ts`; `{leads/leads,customers/companies,customers/contacts,sales/deals}.ts` (shared plan, `exportPage`); `{leads,customers,sales}/export.ts` (new) and `module.ts`; `data-transfer/{exports,export-format (new),controller,types,module,erasure,process}.ts`; `app.ts`.
- Web: `features/data-transfer/{api,queries,labels,public}.ts`, `export-dialog.tsx` and `exports-list.tsx` (new), `app/w/[workspaceId]/exports/{page,loading}.tsx` (new), the four lists, `features/tenancy/{api,public}.ts` (`requestResponse`), `features/analytics/public.ts`, `components/shared/page-header.tsx`.
- Docs: data-transfer spec (§F, §G, BR-DAT-012), deployment (export variables), event catalogue.
- Tests: new `data-transfer-export.test.mjs` (TC-DAT-004, TC-DAT-005 export part), `data-transfer-export-browser.test.mjs` (TC-DAT-006 export part); `data-transfer-csv.test.mjs` adds export cells (TC-DAT-001). Nothing removed.

Checks (baseline 0dbc023):
- Contract: `pnpm api:check` exit 0, bundle reproduced. `pnpm api:diff HEAD`: no breaking changes.
- Static: `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check` (5/5), `pnpm docs:check` exit 0. `pnpm --filter @folio/web build` exit 0.
- `node --test`:

| Suite | Result |
|---|---|
| data-transfer-export, -export-browser, -csv | 10/10, 7/7, 16/16 |
| data-transfer-commit, -imports, -import-browser | 13, 13, 11 (all pass) |
| leads, contacts, companies, deals, deal-moves, query, customization-views | 18, 16, 15, 20, 20, 15, 11 (all pass) |
| leads-, contacts-, companies-, deals-browser | 1 each (all pass; leads and contacts failed at 320 px before the header fix) |
| foundation | 4/4 |
| security | the new operations pass the sweep; `updateOption` still answers 404 where 400 is expected, as at M15-C01 |

Tests cover:
- Streaming: BOM, labels, owner names, status labels, Dhaka offsets, a neutralized formula, the file name, the READY record without a file, and an audit entry without cells.
- Scope: a Manager's team, a Manager without a team, a Rep refused, filter and search.
- Refusals: an unknown, duplicate, empty or 51st column; an unknown entity; an extra field; a bad filter; another workspace; no session; a foreign Origin.
- Contacts name only visible companies. Deals export an amount with a Currency column, pipeline, stage and state.
- Stored export: 5,004 rows give 202, then the file, `export-ready` and the list. The creator downloads with an audit entry; an Admin or Manager gets 404, a Rep 403, another workspace 404.
- Limits: the row limit and the hourly limit (429 with Retry-After) for one member only.
- Expiry: 404, then the purge deletes the file and marks the job EXPIRED. A stuck job becomes FAILED. An exporter who lost the permission fails the job.
- RLS and no DELETE. Erasure deletes files and rows.
- Cells: every formula lead character, quoting, offsets across clock changes, names, hidden references, many values, currency once.
- Browser: no Export for a Rep. The count and preselected columns; ticking and moving by keyboard; the download's name, order and neutralized cell; the toast. A 429 shown in the dialog; no columns refused. A 5,001-row list prepared, then Preparing, Ready and download on the exports page. 390 px. The empty exports page.

Seen in screenshots: the dialog at 1440 and 390 px, the exports page at 1440 px.

Not verified:
- The worker process running the export through Redis end to end. Tests call the job handler in the API process.
- A real S3-style blob store. Only the local-disk adapter exists (Platform §14).
- Exports from the deals list in the browser (covered by the API test).

Manual test steps:
1. Leads → Export. Expected: "Export leads", the count, the list's columns ticked.
2. Untick Status and move Email up → Download CSV. Expected: a `leads-<date>.csv` download with those columns in that order; a toast.
3. On a list over 5,000 rows → Export → Prepare file. Expected: "We're preparing the file"; Go to exports shows Preparing, then Ready with Download.
4. As another member, open the file URL. Expected: 404.

Security: rows come only from the owner's list query as the member; columns only from the list's published fields. Stored files have no bearer link and are downloadable only by their creator, with an audit entry. Expiry and the purge remove files; erasure deletes them. Formula neutralization covers every cell, labels included. The hourly limit protects against bulk extraction.

### 2026-12-22 · M16-C01 Bulk reassignment: job, participants, resume; reassign screen · DONE (D84, D150, D151)

Summary: Owners and Admins, and Managers within their teams, move a member's open leads, contacts, companies, deals and open tasks to another active member in one background job. The job shows progress, can be cancelled after the batch in progress, resumes after a failure without moving anything twice, and audits every moved record with the job ID (REQ-TEN-016, REQ-TEN-017; AC-TEN-058–062, 071).
- **API.** `previewReassignment`, `createReassignment` (202), `listReassignments`, `getReassignment`, `cancelReassignment`, `resumeReassignment` (added, D165). Permission `members.reassign` (Owner, Admin, Manager).
- **Participants.** Leads, Customers (contacts, companies), Sales (deals) and Engagement (tasks) register the B2 kind `reassign`, each through its own assign rule and audit (`*.reassigned` with `reassignmentJobId`). Tasks the new assignee cannot see stay and count as skipped; their scheduled reminders are cancelled with `reassigned`.
- **Worker.** Job `tenancy.reassign` (batches of 200, cursor and counts committed with each batch) and recovery `tenancy.reassignment-recovery` every 5 minutes. Erasure purger `tenancy.reassignments`.
- **Web.** Settings → Members → member menu → Reassign records: from, to, preview counts, "Move only open deals", live progress, cancel, resume, recent reassignments.

Migration: `0049_reassignments.sql` adds `reassignment_jobs` with composite keys, checks, a partial unique index (one queued or running job per source), RLS, no DELETE for the app role, and a read policy for system job `reassignment-recovery`. Only adds.

Decisions: D165.

Files:
- Database: `packages/database/src/schema/tenancy.ts`, the migration, journal and snapshot, `tests/foundation.test.mjs` (count 50, `reassignment_jobs`).
- Contracts: `packages/contracts/src/tenancy.ts`.
- API contract: `docs/openapi/modules/tenancy/{paths,schemas}.yaml`, `openapi.yaml`. Generated files regenerated.
- API: `tenancy/{reassign,reassignments,reassignments-controller}.ts` (new), `tenancy/{module,permissions,public,types}.ts`; `{leads,customers,sales,engagement}/reassign.ts` (new) and their `module.ts`; `platform/database.ts`; `app.ts`.
- Web: `features/tenancy/{api,queries}.ts`, `members-settings.tsx` (menu item), `reassign-records.tsx` (new), `app/w/[workspaceId]/settings/members/reassign/{page,loading}.tsx` (new).
- Docs: Tenancy spec (BR-TEN-031, §F, §H, contract row).
- Tests: new `tenancy-reassign.test.mjs` (TC-TEN-011) and `tenancy-reassign-browser.test.mjs` (TC-TEN-015); `tenancy-permissions.test.mjs` adds `members.reassign` and the six routes (23). Nothing removed.

Checks (baseline 0476d6a):
- Contract: `pnpm api:lint` and `pnpm api:check` exit 0, bundle reproduced. `pnpm api:diff HEAD`: no breaking changes.
- Static: `pnpm typecheck` (10/10), `pnpm lint`, `pnpm architecture:check` (5/5), `pnpm docs:check` exit 0. `pnpm --filter @folio/web build` exit 0.
- `node --test`:

| Suite | Result |
|---|---|
| tenancy-reassign, tenancy-reassign-browser | 11/11, 5/5 |
| tenancy, tenancy-permissions, members, teams-invitations, audit | 8, 9, 7, 11, 8 (all pass) |
| leads, leads-integration, contacts, companies, deals, tasks | 18, 8, 16, 15, 20, 19 (all pass) |
| tenancy-members-, journey-, loading-states-, home-browser | 1, 7, 11, 8 (all pass) |
| data-transfer-export, foundation | 10/10, 4/4 |

Tests cover:
- Eligibility: target is the source, deactivated, in another workspace, or outside a Manager's teams (400 `TARGET_NOT_ALLOWED`); a Manager's source outside their teams and a Rep (403); an unknown source (404); bad entities and extra fields (400); no session (401).
- A deactivated member's book moved by an Admin: preview equals moved plus skipped per kind; final, archived and closed records stay; a hidden task stays; the reminder is cancelled; one audit entry per record with the job ID, by the actor.
- One job per source, including two requests at once (one 202, one 409).
- Cancel while a batch waits on a row lock: stops after that batch with 400 moved. A fault mid-batch: FAILED `INTERRUPTED` after 200, resume, 450 moved with exactly one audit entry each, a duplicate run does nothing.
- A row changed by another transaction during the batch: skipped, the other change stands.
- The actor demoted (`ACTOR_INACTIVE`) or the target deactivated (`TARGET_INACTIVE`); resume re-checks the target.
- Listing and paging; a Manager sees only their jobs; RLS, no DELETE, recovery queues only the stalled job; erasure in batches, workspace by workspace.
- Browser, keyboard only: member menu → Reassign records, preview, choose the target, untick Contacts, move; Queued, then Completed with counts; 390 px without sideways scroll; resume of a stopped job; no entry for a Rep.

Seen in screenshots: the form and the result at 1440 and 390 px. Fixed after review: kinds with nothing to move showed full "0 of 0" bars; the form now has the content width.

Not verified:
- The worker process running the job through Redis end to end; tests call the job handler in the API process.
- A Manager using the screen in the browser (covered by the API test).

Manual test steps:
1. Settings → Members → a member's menu → Reassign records. Expected: From preset, counts per kind.
2. Choose To, untick a kind → Move N records. Expected: progress per kind, then Completed with the count moved.
3. Open the records. Expected: the new owner; the audit log shows `*.reassigned` entries.
4. Start a second reassignment for the same member while one runs. Expected: "This member's records are already being moved."

Security: every batch re-checks the actor's permission and scope and the target; each owner applies its own assign rule inside the workspace's RLS context; nothing moves outside the source's records; no DELETE for the app role; jobs are visible only to Owners, Admins and their Manager creator.

### 2026-12-22 · M16-C02 Merge of contacts and companies with undo · DONE (D84, D150, D151)

Summary: Owners, Admins and Managers merge two contacts or two companies they can see. They choose the record to keep and, field by field, the value to keep. Everything that pointed at the other record moves to the kept one in a resumable job. The other record becomes a tombstone that redirects. The merge can be undone within the undo window while nothing involved has changed (REQ-CUS-010 to 013; AC-CUS-033 to 039).
- **API.** `previewContactMerge`, `previewCompanyMerge`, `mergeContacts`, `mergeCompanies` (202, `Idempotency-Key`), `getMerge`, `undoMerge`. Permissions `contacts.merge`, `companies.merge` (Owner, Admin, Manager).
- **Participants** (B2 kind `merge`): `customers.company-contacts`, `leads.converted-contacts`, `leads.converted-companies`, `engagement.{contact,company}-{activities,tasks}`, `sales.deals`, `sales.deal-contacts` (collapses a duplicate pair and promotes the primary flag).
- **Worker.** Job `customers.merge`, recovery `customers.merge-recovery` every 5 minutes (retries `FAILED` up to 5 attempts), purge participant `customers.merge-undo` (drops moves and the snapshot after the window), erasure purger `customers.merges`.
- **Web.** "Merge…" in the record menu, and on each duplicate hint in the edit form. The dialog has the picker, the record to keep, one radio group per differing field and what will move. On the kept record, a banner shows progress with Undo; a merged record redirects with a notice.

Migration: `0050_merges.sql` adds `archived_reason` and `merged_into_id` (self composite FK, checks) to contacts and companies, and the tables `merge_jobs` and `merge_moves`. RLS: tenant policies; no DELETE for the app role on jobs; moves are insert-only; read policies for system jobs `merge-recovery` and `purge-expired`; purge may delete moves only of expired jobs. Only adds.

Configuration: `MERGE_UNDO_HOURS` (1–720, 24 by default, `[OPEN]`).

Decisions: D166.

Files:
- Database: `packages/database/src/schema/customers.ts`, the migration, journal and snapshot, `tests/foundation.test.mjs` (count 51, two tables).
- Config and contracts: `packages/config/src/env.ts`, `packages/contracts/src/customers.ts`.
- API contract: `docs/openapi/modules/customers/{paths,schemas}.yaml`, `openapi.yaml`. Generated files regenerated.
- API: `customers/{merges,merge-controller,merge-kind,merge-participants}.ts` (new), `customers/{companies,contacts,module,public,types}.ts`; `leads/merge.ts`, `engagement/merge.ts`, `sales/merge.ts` (new) and their `module.ts`; `tenancy/permissions.ts`; `platform/database.ts`; `app.ts`.
- Web: `features/customers/merge-dialog.tsx` (new), `{api,queries,contact-detail,company-detail,contact-actions,company-actions,contact-form,company-form,duplicate-hints}.tsx|ts`, `features/customization/public.ts`, `features/tenancy/api.ts` (messages).
- Docs: Customers spec (BR-CUS-026, audit, §F, §H, contracts, plan), deployment (`MERGE_UNDO_HOURS`).
- Tests: new `customers-merge.test.mjs` (TC-CUS-009) and `customers-merge-browser.test.mjs` (TC-CUS-010). `tenancy-permissions.test.mjs` adds the two permissions and six routes. `duplicate-hints-browser.test.mjs` asserts the new note ("Folio never merges records" is no longer true) and that a create form offers no Merge. Nothing removed.

Checks (baseline 68ed11f):
- Contract: `pnpm api:lint` and `pnpm api:check` exit 0, bundle reproduced. `pnpm api:diff HEAD`: no breaking changes.
- Static: `pnpm typecheck` (10/10), `pnpm lint` (903 files), `pnpm architecture:check` (5/5), `pnpm docs:check` exit 0. `pnpm --filter @folio/web build` exit 0.
- `node --test`:

| Suite | Result |
|---|---|
| customers-merge | 10/10 |
| customers-merge-browser with duplicate-hints-browser | 16/16 |
| contacts, companies, deals, lead-conversion, leads, leads-integration, activities, tasks | 16, 15, 20, 19, 18, 8, 14, 19 (all pass) |
| tenancy-permissions, tenancy-reassign, data-transfer-export, data-transfer-commit | 9, 11, 10, 13 (all pass) |
| contacts-, companies-, deals-, journey-browser | 10 (all pass) |
| foundation | 4/4 |

`data-transfer-commit` failed once with 55P03 (lock timeout) while the web build ran beside it; alone it passed 13/13.

Tests cover:
- Refusals: a Rep (403), outside a Manager's scope or another workspace (404), other kind (`DIFFERENT_KINDS`), already merged, stale versions (409), invalid bodies (400), a missing or reused Idempotency-Key.
- Resolution: chosen values, custom fields, tags as a union, the survivor taking the loser's email. (`EMAIL_IN_USE` guards a race with a concurrent create; no test forces it.)
- Re-pointing for every participant, the deal-contact collapse with primary promotion, tombstone (`mergedIntoId`, restore 409 `MERGED`), audit on both records with no values.
- Undo: restores rows, survivor values and the loser; refused after any later change, before completion, twice, and after the window; purge after the window.
- A fault mid-job with 450 contacts: `FAILED`, recovery resumes, each row moved once. Two merges of the same pair at once: one succeeds. RLS across workspaces, no DELETE, erasure.
- Browser: keyboard-only contact merge, progress and undo at 1440 px; the merged record redirects; the dialog at 390 px without sideways scroll; company merge; "Merge…" on a duplicate hint opens the dialog with that company chosen and drops the edit; no entry for a Rep.

Seen in screenshots: the dialog at 1440 and 390 px (scrolling body, fixed footer), and the kept record with the "Merged into this record" banner and Undo.

Not verified:
- The worker running the job through Redis end to end; tests call the handler in the API process.
- Conversations, Files and Sales operations participants; they register in their own milestones.

Manual test steps:
1. Open a contact → ⋯ → Merge… → choose a duplicate. Expected: one choice per differing field and "Moves to …".
2. Merge. Expected: the kept contact with "Merging…", then "Merged into this record" and Undo; the other contact's activities and tasks are on it.
3. Open the old contact's link. Expected: redirect with "The contact you opened was merged into this one."
4. Undo. Expected: both contacts back as before. Edit one first and try again: "Something changed since the merge".
5. Edit a company, type another company's domain → Merge… on the hint. Expected: the merge dialog with that company chosen.

Security: both records must be in the actor's scope; moved rows keep their own owners and visibility; jobs are visible only to their creator, Owners and Admins; the audit holds field keys, never values; RLS on every table, with system-job policies limited to stalled or expired rows.

### 2026-12-22 · CAP-042 independent security review (gate before M16-C03; D151, D167)

Reviewer: a separate, read-only security-review agent. It read the Tenancy W1 design (BR-TEN-034 to 039, AC-TEN-063 to 071), the threat model §3k, D131 and D151, and the visibility code across Tenancy, Customers, Leads, Sales, Engagement, Analytics and Data transfer. It ran no commands, so every finding is a code trace.

| ID | Severity | Finding | Applied |
|---|---|---|---|
| SEC-01 | High | Role-name branches (`MANAGER`, `REP`) outside Tenancy let a `CUSTOM` role fall through to Owner/Admin assignment and reassignment | BR-TEN-038: `memberScope`; no role-name comparisons outside Tenancy, enforced by `architecture:check` (M16-C03) |
| SEC-02 | High | Search, dashboard and timelines accept any one read permission and return every entity | Per-entity scope "none"; AC-TEN-073 |
| SEC-03 | High | One scope per actor cannot express per-grant scopes, and about 60 call sites build owner conditions themselves | `recordScope(entity, access)` and one compiler (M16-C03) |
| SEC-04 | High | No ceiling on role assignment; the non-grantable list is a deny-list | Allow-list, assignment ceiling, no self-change; AC-TEN-072 |
| SEC-05 | Medium | `TEAM` and `DEPARTMENT` scopes undefined for custom roles | Defined in BR-TEN-034 |
| SEC-06 | Medium | Shares outlive reassignment and the sharer; race with archive; merge not covered | End conditions and record lock in BR-TEN-037 |
| SEC-07 | Medium | Sharing has no permission gate; exposure undefined | `records.share` required; exposure listed (`[OPEN]`) |
| SEC-08 | Medium | Export job takes the role once at start | Per-page re-resolve; AC-TEN-075 |
| SEC-09 | Low | `can()` is a synchronous role lookup; grants could be cached | Grants read per transaction (BR-TEN-035) |
| SEC-10 | Low | Threat residuals understated | TM-113 and TM-114 raised; TM-198 and TM-199 added |

Hardening adopted: composite FKs and cascade rules listed in the spec's Database section. The role check is widened deliberately. Invitations stay built-in only. `CUSTOM` fails closed where code checks Owner/Admin.

Docs changed: Tenancy spec and criteria, the threat model, the implementation plan, the traceability matrix, D167. `pnpm docs:check`: no problems.

Not examined by the reviewer: the web app, M17+ modules, erasure for the new tables (M11-C02).

### 2026-12-22 · M16-C03 Departments and one scope API in every module (D167, D168)

Baseline: 2ff1f08. Criteria: AC-TEN-074, AC-TEN-075 (TC-TEN-012).

What changed:
- Database: `departments` table with RLS, composite FKs for the head and `teams.department_id` (migration `0051_departments`).
- Tenancy: `recordScope(actor, permission)`, `memberScope`, `reportScope` and `departmentMembers` in `scope.ts`. Opaque `RecordScope` and `MemberScope` are exported as types only. `can(member)`, `roleCan`, `isAdministrator`, and the `departments.manage` permission (Owner and Admin).
- Departments API: `listDepartments` (`teams.read`); `createDepartment`, `updateDepartment` and `deleteDepartment` (`departments.manage`); audit `department.created`/`.updated`/`.deleted`.
- Every module (Customers, Leads, Sales, Engagement, Customization, Data transfer) takes its owner conditions and assignee checks from the scope API. Each operation uses the permission it needs: archive, reassign and convert each have their own scope. No role-name branch is left outside Tenancy, and `pnpm architecture:check` refuses new ones.
- Exports re-read the member before each page; losing `data.export` fails the job with `EXPORTER_INACTIVE`.
- Web: a Departments section in Settings → Teams with list, create, edit (name, head, teams) and delete. Teams already in another department are shown but disabled. It has loading, empty, error and refresh-failure states, and is read-only without `departments.manage`.

Commands and results:
| Command | Result |
|---|---|
| `node --test apps/api/tests/tenancy-departments.test.mjs` | 9/9 |
| `node --test apps/api/tests/tenancy-departments-browser.test.mjs` | 5/5 |
| All non-browser API tests (concurrency 4; `resilience` and `zz-repro-stop` left out as pre-existing local changes) | 707/713. Failures: `data-transfer-commit` concurrent resume (13/13 when run alone, a load race); `security` `updateOption` 404 vs 400 (known since M15-C01); `mail` AC-PLT-024 (the worker reports `SECRET_KEYS` before `WEB_ORIGIN`; Platform config is not touched in this chore) |
| Browser suites for touched modules (18 files, concurrency 2) | 83/85. `customers-merge-browser` 6/6 when run alone |
| `packages/database` foundation | 4/4 |
| `pnpm typecheck`, `pnpm lint` | pass, clean |
| `pnpm architecture:check` | 7/7 |
| `pnpm api:lint`, `api:check`, `api:diff HEAD` | valid; bundle reproduced; no breaking changes |
| `pnpm docs:check` | no problems |

Tests changed with the same strictness: `tenancy-permissions` (27 routes, `can({role})`), `principal` (scope objects, an outside-ceiling case), `teams-invitations` (reach derived from `recordScope`).

Seen in screenshots: the create dialog at 1440 px (name, head, team checkboxes, a disabled team with "In Care"); a Rep's read-only list at 390 px; the Owner's view at 390 px with no sideways scroll.

Not verified:
- Custom roles with `TEAM` and `DEPARTMENT` scopes: M16-C04.
- Erasure of `departments`: M11-C02 (D168).

Manual test steps:
1. Settings → Teams as an Owner → Create department, name "Sales", head, two teams. Expected: the toast, and the row with "2 teams · Head: …" and team badges.
2. Create another department. Expected: the teams already in Sales are disabled with "In Sales".
3. Delete Sales. Expected: "This department still has teams…". Clear its teams in Edit, then delete. Expected: it is deleted.
4. Sign in as a Rep. Expected: the list without Create or actions.

Security: department writes need `departments.manage`; RLS on `departments`; the head grants nothing. Scopes cannot be built outside Tenancy. A permission a role lacks reaches no records.

### 2026-12-22 · M16-C04 Custom roles with team and department scopes (D169)

Baseline: 842e5a6. Criteria: AC-TEN-063, 064, 065, 069, 072, 073 (TC-TEN-013, TC-TEN-015).

What changed:
- Database: `custom_roles` and `custom_role_grants` with RLS; `workspace_memberships.custom_role_id`, set exactly when the role is `CUSTOM` (check and composite FK, restrict) (migration `0052_custom_roles`).
- Tenancy:
  - Grants are read with the actor in the request's transaction. `can()` answers for `CUSTOM` from the grants.
  - Each scope reaches as defined: `OWN`, `TEAM`, `DEPARTMENT`, `ALL`.
  - Roles API: `listRoles`, `getRole` (`members.read`); `createRole`, `updateRole`, `deleteRole` (`roles.manage`).
  - `updateMembership` accepts `{role: "CUSTOM", customRoleId}` with the ceiling and no self-assignment.
  - A re-invited holder gets the invitation's built-in role.
- Contract: the role schemas; `Member.customRoleId` and `customRoleName`; `WorkspaceRole` gains `CUSTOM`. The 24 workspace reads that lacked 403 now document it; the security sweep requires it on every workspace operation.
- Config: `CUSTOM_ROLES_MAX` (1–200, default 20, `[OPEN]`).
- Web:
  - Settings → Roles & permissions: built-in roles read-only, with expandable permissions; custom roles with grants grouped by area; create, edit and delete; loading, empty and error states.
  - Members → Change role offers custom roles.

Commands and results:
| Command | Result |
|---|---|
| `node --test apps/api/tests/tenancy-roles.test.mjs` | 9/9 |
| `node --test apps/api/tests/tenancy-roles-browser.test.mjs` | 5/5 |
| All non-browser API tests (concurrency 4) | 717/723. The same three files as at M16-C03: `data-transfer-commit` (13/13 alone), `security` `updateOption` 404 (known since M15-C01), `mail` AC-PLT-024 (pre-existing worker config order). The new 403 sweep passes |
| Tenancy and leads browser suites (5 files) | 13/13 |
| `packages/database` foundation | 4/4 |
| `pnpm typecheck`, `pnpm lint` | pass, clean |
| `pnpm architecture:check` | 7/7 |
| `pnpm api:lint`, `api:check` | valid, no new warnings; bundle reproduced |
| `pnpm docs:check` | no problems |

Tests changed: `tenancy-permissions` (`roles.manage`, 32 routes, a custom-role case); `security` (403 now required, stricter).

Seen in screenshots: the role editor at 1440 and 390 px; the roles list with grants grouped by area; a Rep's read-only page at 390 px with no sideways scroll.

Not verified:
- An Admin's ceiling against a permission they lack. No allow-listed permission is outside an Admin's role today, so the check is unit-level only.
- Erasure of the new tables: M11-C02.

Manual test steps:
1. Settings → Roles & permissions as an Owner → Create role "Lead desk", See leads: Their own. Expected: the toast, and the card under Custom roles.
2. Members → a Rep → Change role → Lead desk. Expected: "… is now Lead desk"; that member sees only their own leads.
3. Delete Lead desk. Expected: "Members still hold this role…".
4. Edit the role to Their teams'. Expected: the holder sees their teams' leads on the next load.

Security:
- Grants come from an allow-list, checked on create, edit, delete and assignment. Only Owners and Admins manage roles, and nobody gives themself a custom role.
- Grants are read per request and never cached; a custom role without grants holds nothing.
- RLS on both tables. TM-113 is verified by AC-TEN-064 and AC-TEN-072.

### 2026-12-22 · M16-C05 Record sharing (D170)

Baseline: 508a92a. Criteria: AC-TEN-066, 067, 068, 070 (TC-TEN-014, TC-TEN-015).

What changed:
- Database: `record_shares` with RLS; one grantee (member or team), access `READ` or `EDIT`; team shares cascade with the team (migration `0053_record_shares`).
- Tenancy:
  - `recordScope` adds the actor's member and team shares to the `*.read` and `*.update` scopes of leads, contacts, companies and deals. `condition(owner, id)` and `allows(owner, id)` count shares only when given the record's ID.
  - Shares API: `listRecordShares`, `shareRecord`, `revokeRecordShare` at `/shares/{entity}/{recordId}`; `records.share` (Owner, Admin, Manager; grantable).
  - `recordShareEnded` and the `share` participant kind; deactivation ends a member's received and created shares.
- Owners (Customers, Leads, Sales): register share participants; end shares on archive, owner change, lead assignment, conversion, bulk reassignment and merge (the loser). A command the role scope does not reach, on a record the caller can open, is 403, not 404.
- Contract: the three operations, `RecordShare`, `ShareRecordInput`, path parameters `ShareEntity`, `RecordId`, `ShareId`.
- Web: "Share…" in the record header menu of leads, contacts, companies and deals; the share dialog (add a member or team, Can view or Can edit, list, end a share; loading, empty and error states).

Commands and results:
| Command | Result |
|---|---|
| `node --test apps/api/tests/tenancy-shares.test.mjs` | 10/10 |
| `node --test apps/api/tests/tenancy-shares-browser.test.mjs` | 5/5 |
| All non-browser API tests (concurrency 4) | 733/739. The same three files as at M16-C04: `data-transfer-commit`, `security` `updateOption` 404 (known since M15-C01), `mail` AC-PLT-024 |
| Tenancy, merge, conversion, leads, contacts and deals browser suites | 25/25 after the fixes below |
| `packages/database` foundation | 4/4 |
| `pnpm typecheck`, `pnpm lint` | pass, clean |
| `pnpm architecture:check` | 7/7 |
| `pnpm api:lint`, `api:check` | valid; bundle reproduced |
| `pnpm docs:check` | no problems |

Tests changed: `tenancy-permissions` (`records.share`, 35 routes); `security` (the `{entity}` path value is now a valid kind, so the body checks are reached; stricter).

Found and fixed during verification:
- "Share…" first in the contact and company menus broke keyboard Merge; it now sits above Archive.
- After a share, access returns to "Can view", so the next share is never wider by accident.

Seen in screenshots: the dialog with a member and a team share at 1440 px; the dialog at 390 px with a long list and no sideways scroll.

Not verified:
- Purge of `record_shares` with the workspace: M11-C02.
- Shares on the lead, contact and deal pages in the browser: the same dialog, tested on the company page only.

Manual test steps:
1. As a Manager, open a company of a team member → More actions → Share… → choose a Rep, Can edit → Share. Expected: "Shared with …", the row with "Can edit".
2. Sign in as that Rep. Expected: the company opens and saves edits; no Share or Archive action.
3. Archive the company as the Owner, restore it. Expected: the Rep no longer sees it.

Security:
- Shares widen read and edit only; archive, reassign, convert, merge and share check the role (TM-115).
- Every end condition is tested, including team deletion and the sharer leaving (TM-198). TM-114 is verified by TC-TEN-014.
- RLS on `record_shares`; another workspace's rows are invisible and cannot be inserted.

### 2026-12-22 · M17-C01 Signal stream and publishing (D171)

Baseline: 035cd27. Criteria: AC-PLT-052, 053, 054 (TC-PLT-021).

What changed:
- Platform: `Signals.publish(workspaceId, membershipIds, {topic, ids})` sends through Redis pub/sub after the unit of work commits; `SignalHub` holds this process's streams. Limits: 3 per member and workspace, 1,000 per process. Each stream has a heartbeat, a session and membership check, and a 30-minute lifetime. After a Redis reconnect every stream gets `resync`. Streams close before the HTTP server does.
- Tenancy: `GET /{workspaceId}/signals` (`openSignalStream`, `members.read`), with `no-store, no-transform` and `X-Accel-Buffering: no`.
- Data transfer: import jobs (validated, completed, failed, cancelled) and background exports (ready, failed) signal their creator.
- Contract: `openSignalStream` (text/event-stream).
- Web: one `EventSource` per workspace page in the app shell; `useSignal`. Imports and exports refetch on a signal; polling stays.
- Audit: sentences for every action and record kind added in M14 to M16 (tags, saved views, imports, exports, merges, bulk reassignment, departments, custom roles, shares). The audit log had shown them as codes.

Commands and results:
| Command | Result |
|---|---|
| `node --test apps/api/tests/signals.test.mjs` | 7/7 |
| `node --test apps/api/tests/signals-browser.test.mjs` | 4/4 |
| All non-browser API tests (concurrency 4) | 740/746. The same three files as before: `data-transfer-commit`, `security` `updateOption`, `mail` AC-PLT-024 |
| All browser tests (concurrency 2) | 287/288; the one failure was the missing audit sentences, fixed; `audit-browser` then 11/11 |
| `pnpm typecheck`, `pnpm lint` | pass, clean |
| `pnpm architecture:check` | 7/7 |
| `pnpm api:lint`, `api:check` | valid; bundle reproduced |
| Measurement, 1,000 streams on one process | about 40 MB; one signal reached all 1,000 in 147 ms |

Tests changed: `tenancy-permissions` (36 routes).

Found and fixed during verification:
- Opening a fourth stream for one member looped forever, because the eviction loop read a list that `close` had replaced.
- Open streams kept `app.close()` waiting; they now end in `beforeApplicationShutdown`.

Not verified:
- The stream through the release stack's Caddy. Caddy flushes event streams by itself, and the API sends `no-transform`; checked only through the Next.js proxy.
- Several API processes: delivery uses Redis pub/sub, so it should not depend on the process. Tested with one process.

Manual test steps:
1. Open Exports in a workspace and start an export of more than 5,000 rows. Expected: the list shows it as ready shortly after the worker finishes, without reloading.
2. In the browser's network panel, `signals` stays open with `: heartbeat` every 25 seconds.

Security:
- Frames carry a topic and IDs only; they go to the named members of that workspace only (TM-129).
- The session and membership are checked at open and every 5 minutes; signing out or deactivation closes the stream.

### 2026-12-22 · M17-C03 Notifications (D172)

Baseline: 4a7759a. Criteria: AC-NTF-001 to 008 (TC-NTF-001, 002).

What changed:
- Events: `leads.lead-assigned`, `sales.deal-assigned`, `engagement.task-assigned` and `integrations.connection-attention` (v1), emitted in the producer's transaction.
- Notifications: fan-out in the worker, one row per event and recipient (bulk jobs collapse to one row with a count); list, unread count, mark read, mark all read, preferences; retention purge (`NOTIFICATION_READ_DAYS`, `NOTIFICATION_UNREAD_DAYS`, `[OPEN]`).
- Subjects: each owning module names its records for the reader; rows the reader can't see are left out.
- Web: header bell with count and panel; `/w/{id}/notifications` with Unread, All and preferences.

Commands and results:
| Command | Result |
|---|---|
| `node --test apps/api/tests/notifications.test.mjs` | 9/9 |
| `node --test apps/api/tests/notifications-browser.test.mjs` | 5/5 |
| All browser tests, one at a time | 50/51 suites; `deal-moves-browser` failed, see below; 5/5 after the fix |
| All non-browser API tests | 756/767. Known: `data-transfer-commit` (TC-DAT-003), `mail` AC-PLT-024, `security` `updateOption`. `onboarding` 6, see below |
| `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check`, `pnpm api:check` | pass, clean, 7/7, bundle reproduced |

Found and fixed during verification:
- A new deal now emits `sales.deal-assigned`, so `deal-moves`, `deal-moves-browser` and `onboarding` counted one outbox row more than they expected. Their helpers now leave that event out and still fail on any other unexpected row (2506666 and the M18-C01 docs commit).
- The worker loaded only some modules: import and export jobs, webhook lead capture and token revocation never ran outside tests (since M13 and M15). Fixed in 4ce625a with `worker-handlers.test.mjs` (D173 item 8).

Not verified:
- The bell's live update through the release stack's proxy; checked through the Next.js proxy only.

Manual test steps:
1. As an Owner, assign a lead to a Rep. Expected: the Rep's bell shows 1 within seconds; the panel names the lead.
2. As the Rep, turn off "Lead assigned to me" and get another lead. Expected: no new notification.

Security:
- Every read and write is limited to the caller's membership by the service and a restrictive RLS policy.
- A notification names a record only while the reader may see it.

### 2026-12-22 · M18-C01 Mailboxes and inboxes (D173)

Baseline: 4ce625a. Criteria: AC-COM-001, 002, 020; AC-INT-027 (TC-COM-001, TC-COM-008 settings part, TC-INT-012).

What changed:
- Database: `channel_accounts`, `inboxes`, `inbox_channels`, `inbox_members` (migration 0055, RLS); connections gain `scope` and `owner_membership_id`; OAuth states keep the scope.
- Tenancy: five conversation permissions; `tenancy.membership-deactivated` v1.
- Integrations: personal mailbox connections; connection listeners; the deactivated member's personal connections are revoked; `scope` on connection views.
- API: 11 operations for mailboxes and inboxes; erasure purger before Integrations'.
- Web: Settings → Inboxes; "My mailbox" in the account menu; "Personal" on Integrations connections; audit sentences.

Commands and results:
| Command | Result |
|---|---|
| `node --test apps/api/tests/communication-accounts.test.mjs` | 12/12 |
| `node --test apps/api/tests/communication-settings-browser.test.mjs` | 9/9; screenshots at 1440 and 390 px checked |
| `node --test packages/database/tests/foundation.test.mjs` | 4/4 |
| Browser regressions: `integrations-oauth`, `audit`, `tenancy-roles`, `notifications`, `deal-moves` | all pass; `integrations-browser` 8/10 once under load, 10/10 on a re-run |
| `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check`, `pnpm api:lint`, `pnpm api:check` | pass, clean, 7/7, valid, bundle reproduced |

Found and fixed during verification:
- Disconnecting a mailbox or deleting an inbox showed no confirmation: the refetch removed the row before the call's `onSuccess` ran. The refresh is no longer awaited.

Not verified:
- `shell-browser` cases 14 and 15 expect "Sign out" as the account menu's only item; "My mailbox" is now the first (Conversations §J). The file holds uncommitted work of the owner and was left untouched: its expected list needs "My mailbox" added.

Manual test steps:
1. As an Owner, open Settings → Inboxes, connect a shared mailbox, create an inbox, choose its members and mailboxes. Expected: the inbox row lists both; the mailbox row names the inbox.
2. As a Rep, open the account menu → My mailbox. Expected: "What Folio keeps", then connect, pause, resume and disconnect.

Security:
- Another member's personal mailbox is never listed in Conversations; Owners and Admins see it only in Integrations (TM-146).
- A deactivated member's personal connections are revoked in the event's unit of work.
- RLS on the four tables; another workspace's IDs answer 404.

### 2026-12-22 · M18-C02 Inbound pipeline (D174)

Baseline: 8cdd4b8. Criteria: AC-COM-003 to 007, 019 (TC-COM-002).

What changed:
- Database: `conversations`, `conversation_participants`, `conversation_links`, `messages`, `channel_sync_states` (migration 0056, RLS); policy `channel_accounts_sync_job` for the poll.
- Platform: `InboundRejected` can delete the payload at once; system job `mailbox-sync`.
- Integrations: `AccessTokens.refused`; per-provider notices routed by capability. Acquisition ignores mailbox deliveries.
- Customers and Leads: ID-only lookups by email and by company domain.
- API: `MailboxSync` (sync job, 5-minute poll, notice consumer), mail normalization and storage, `linkConversation` and `unlinkConversation`, `sync` on mailbox views, erasure of the new tables.
- Web: the mailbox table shows a failing sync, why and how far behind; labels for `SYNC_FAILED` and `ACCOUNT_NOT_FOUND`.

Commands and results:
| Command | Result |
|---|---|
| `node --test apps/api/tests/communication-inbound.test.mjs` | 11/11 |
| `node --test apps/api/tests/communication-settings-browser.test.mjs` | 10/10; failing-sync screenshots at 1440 and 390 px checked |
| Regressions: acquisition (3 files), communication-accounts, erasure, inbound, integrations (4 files), security, tenancy-permissions, worker-handlers, database foundation | 146/148; the 2 are the known `security` `updateOption` case. Re-run after the last fixes: 50/50 |
| `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check`, `pnpm api:lint`, `pnpm api:check` | pass, clean, pass, valid, bundle reproduced |

Found and fixed during verification:
- A message with 500 named recipients or many escaped characters passed the ledger's 256 KiB as JSON, and one sender with 500 recipients passed the 500-address lookup. Either would have stopped the mailbox's sync for good. The payload now shrinks to fit and lookups run in batches (D174 item 7).

Not verified:
- Real providers: the Gmail and Microsoft 365 adapters come with M18-C05 and C06, which need their verification notes.
- The poll and sync jobs in the running worker; the test calls `MailboxSync` directly.

Manual test steps:
1. Without a provider adapter, a connected mailbox shows "Sync failing" and "Provider not supported yet" once its first sync runs.
2. In Settings → Inboxes, a mailbox whose sync failed shows "Sync failing" and, on wide screens, the reason and lag.

Security:
- A personal mailbox's private mail is classified before any write and never stored; a ledger row records only that it was discarded (TM-130).
- A notice cannot inject content: messages are read from the provider (TM-136); a forged notice gets 404.
- Links need sight of both the conversation and the record; anything else is 404.

### 2026-12-22 · M18-C03 Conversation scope and inbox (D175)

Baseline: ffdc8de. Criteria: AC-COM-008 to 010, 012, 013 (notes part), 021 without failed-send (TC-COM-003, 004, 005 and 009 in part, 008 inbox part).

What changed:
- Database: `conversation_assignments`, a check on internal notes, two notification kinds (migration 0057, RLS). The migration runner's lock timeout starts after its advisory lock.
- Customers and Leads: visible-ID subqueries. Leads exports its create command.
- API: 8 conversation operations; one conversation scope; round robin; `message-received` and `conversation-assigned` v1; signals.
- Notifications: `CONVERSATION_ASSIGNED` and `CONVERSATION_REPLY`.
- Web: the inbox page and its sidebar item; the lead form takes a prefill and another create call.

Commands and results:
| Command | Result |
|---|---|
| `node --test apps/api/tests/communication-conversations.test.mjs` | 10/10 |
| `node --test apps/api/tests/communication-inbox-browser.test.mjs` | 8/8 cases, three runs in a row after the last fix; screenshots at 1440 and 390 px checked |
| Regressions, 18 files: communication, integrations-oauth, acquisition-processing, leads, notifications, security, tasks-browser, tenancy-permissions, worker-handlers, shell-browser, database foundation | 156/167 before the conflict fix below. The failures: the inbox conflict (fixed), the known `security` `updateOption` case, and `shell-browser` (below) |
| `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check`, `pnpm api:lint`, `pnpm api:check` | pass |
| `node scripts/diff-api.mjs ffdc8de` | New operations; reports the two new notification kinds as added response enum values. Folio's web app is the only client and is updated with them |

Found and fixed during verification:
- After a version conflict the page said the latest version was shown before it had loaded, so a quick retry conflicted again. The command now stays pending until the refresh arrives.
- Text typed right after "Clear search" could be overwritten when the address caught up.
- A second migration runner waiting for the first failed after 5 seconds.

Not verified:
- `shell-browser` fails in cases 1, 5, 12, 14 and 15. Its lists need "Inbox" after "Home" and "My mailbox" before "Sign out", and case 15 needs "My mailbox" as the first action. On a temporary copy with the lists changed, only case 15 failed. The file holds uncommitted work of the owner and was left untouched.
- The sending job's refusal of internal notes and the failed-send state: M18-C04.
- Real providers: M18-C05 and C06.

Manual test steps:
1. As a member of an inbox, open Inbox, choose Unassigned and open a conversation. Expected: messages, details, and a note form.
2. Assign it, set it to Pending and add a note. Expected: a confirmation each time; the note is marked "Internal note, never sent".
3. In Unmatched, choose Create lead. Expected: the sender's email is filled in; after saving, the conversation is linked to the lead and leaves Unmatched.

Security:
- Lists, counts, search and reads share one scope; anything outside it is 404 (TM-131).
- Seeing a conversation through a link does not allow assigning it or changing its status (403).
- Linked records the reader cannot see are shown without a name.

### 2026-12-22 · Known test failures fixed

| Test | Cause | Fix | Result |
|---|---|---|---|
| `security`, server-controlled fields | Option commands and `setDefaultView` looked at the address before the body: 404 for a malformed body | Body first, as everywhere else | all pass |
| `mail` AC-PLT-024 | The worker now asks for secret keys before it checks mail settings; the test gave none | Valid keys in the test; its assertions are unchanged | 5/5 |
| `shell-browser` | "Inbox" and "My mailbox" were added to the menus | Expected lists updated at the owner's request; the owner's other edits in the file stay uncommitted | 18/18 |
| `data-transfer-commit` | Fails only under a loaded full run | None | 13/13 alone |

### 2026-12-22 · M18-C04 Sending, templates and the composer (D176)

Baseline: 97f2dd7. Criteria: AC-COM-011, 013 (send job), 014, 015, 021 (composer and failed send) (TC-COM-005, 006 template part, 008 composer part).

What changed:
- Database: `message_templates`, `message_delivery_events`, `messages.failure_code` and `attempted_at` (migrations 0058, 0059, RLS); policy `messages_send_job` for the sweep.
- Customers and Leads: the merge fields of a visible record.
- API: 9 operations for sending, retry and templates; the send job and its sweep; `failureCode` and `canRetry` on messages.
- Web: Reply and Internal note under a thread, New email, the failed state with Retry, templates in Settings → Inboxes and My mailbox, audit sentences for conversations.

Commands and results:
| Command | Result |
|---|---|
| `node --test apps/api/tests/communication-sending.test.mjs` | 12/12 cases |
| Browser: `communication-composer`, `communication-inbox`, `communication-settings` | 26/26; composer screenshots at 1440 and 390 px checked |
| Browser regressions: leads, audit, shell, notifications | pass; audit first failed for want of names for the `conversation` and `message-template` records, now added |
| API regressions: foundation, communication, erasure, security, worker-handlers, tenancy-permissions, notifications, customers-merge, leads | 121/121 |
| `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check`, `pnpm api:lint`, `pnpm api:check` | pass |

Not verified:
- Sending through a real provider: the adapters come with M18-C05 and C06. Until then an email fails with "Sending is not supported for this mailbox yet".
- The send job inside the running worker; the tests call `Sending` directly. `worker-handlers` checks that the worker registers it.

Manual test steps:
1. As a member of an inbox, open a conversation. Expected: Reply is chosen, To holds the latest sender.
2. Insert a template, then send. Expected: empty fields are named; the email shows "Queued", then its result.
3. On a failed email choose Retry. Expected: it goes back to "Queued".

Security:
- Another member's mailbox, or a shared one outside the sender's inboxes, is 403 when queued and refused again when sent (TM-135).
- An internal note is refused by the send job and by the database.
- Addresses and subjects are single lines, so no header can be added. The audit entry holds IDs and a count, no address or text.

### 2026-12-22 · M18-C05 Gmail adapter (D177)

Baseline: 0ea60f9. Criteria: AC-COM-016 (TC-COM-007).

What changed:
- The [Gmail verification note](integrations/providers/gmail.md), from Google's official pages.
- API: the Gmail adapter (sign-in, reading, sending, push), MIME helpers, `ProviderThrottled`, asynchronous webhook verification.
- Sync: long reads continue across runs; the daily reconciliation asks for push notices; a rate limit pauses instead of failing.
- Settings: optional `GOOGLE_*` and `GMAIL_*` variables, passed through the release Compose file.
- Tests: `mailbox-contract.mjs`, the suite every mailbox adapter must pass.

Commands and results:
| Command | Result |
|---|---|
| `node --test apps/api/tests/communication-gmail.test.mjs` | pass: the contract (9 cases), Gmail's own cases (5), and connect, sync, push and reply in the app |
| Regressions, with the file above: foundation, communication, integrations, acquisition, erasure, worker-handlers, security | 170/170 |
| `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check`, `pnpm api:check` | pass |

Found and fixed during verification:
- The first HTML-to-text version took minutes on crafted HTML and would have blocked the worker. The new one reads the input once; the test holds it to 3 seconds for several hostile inputs together.
- A first read of more than 20 pages started again on every run and never finished (since M18-C02).

Not verified:
- Real Gmail. Every test uses a fake of its API. The note lists what to check with a test account, first whether Gmail keeps Folio's Message-ID: if it does not, a retry after an unclear failure could send twice.
- The release Compose file with the new variables.

Security:
- A push is accepted only with Google's signature, the expected service account and audience, and before its expiry. It never carries content.
- Header values are single lines, so a subject or name cannot add recipients.
- Tokens go only to the three declared Google hosts, through the safe HTTP client.

### 2026-12-22 · M18-C06 Microsoft 365 adapter (D178)

Baseline: 15167fb. Criteria: AC-COM-017 (TC-COM-007).

What changed:
- The [Microsoft verification note](integrations/providers/microsoft.md), from Microsoft's official pages.
- API: the adapter (sign-in, reading, sending, push). The public intake answers a provider's address check. A send may return no provider ID.
- Settings: optional `MICROSOFT_*` variables, passed through the release Compose file.

Commands and results:
| Command | Result |
|---|---|
| `node --test apps/api/tests/communication-{microsoft,gmail,sending,inbound}.test.mjs` | 59/59 after the last fix |
| Regressions: foundation, communication, integrations, acquisition, erasure, worker-handlers, security | 183/186 before the last fix; the 3 were this adapter's own cases, fixed since |
| `pnpm typecheck`, `pnpm architecture:check`, `pnpm api:check` | pass |
| `pnpm lint` | pass |

Found and fixed during verification:
- A message that appears after a later one was read would have waited for the daily reconciliation. Reads now overlap by 10 minutes.

Not verified:
- Real Microsoft 365. Every test uses a fake of its API. The note lists what to check with a test account: whether Exchange keeps Folio's Message-ID, and how soon a sent message can be found. Both decide whether a retry after an unclear failure can send twice.
- The release Compose file with the new variables.

Security:
- Every notice in a batch must carry the server's secret, compared in constant time; it never carries content.
- The address check echoes the sender's text as plain text with `nosniff`, stores nothing, and is rate limited like every public request.
- Folio holds no permission to change or delete mail.

### 2026-12-23 · M18-C07, slices 1 and 2: email HTML and merge (D179)

Baseline: 80312d5. Criteria: AC-COM-018; AC-COM-022, merge part (TC-COM-006, 009). The chore stays open.

What changed:
- API: `getMessageBody`; HTML cleaned before storage; `hasHtml` and `remoteImages` on messages; the merge participant for conversation links.
- Database: an index for replies (migration 0060).
- Web: emails in their own layout in a sandboxed frame, with "Show images"; "conversations" in the merge dialog's counts.
- Dependency: `sanitize-html` 2.19.0, and its types for development.

Commands and results:
| Command | Result |
|---|---|
| `node --test apps/api/tests/communication-html.test.mjs` | pass, with Chromium at 1440 and 390 px; screenshot at 1440 px checked |
| Foundation, all communication, erasure, customers-merge, worker-handlers and security tests | 165/165 |
| `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check`, `pnpm api:check` | pass |
| `pnpm audit --audit-level high` | nothing high; 5 moderate |

Found and fixed during verification:
- Two messages of a new thread processed at the same time could split it into two conversations (since M18-C02).

Not verified:
- The email layout in Firefox and Safari.
- Real newsletters; the samples are written for the tests.

Security:
- 22 hostile samples are cleaned, and in Chromium none runs a script or asks for anything outside Folio until images are shown.
- The document is 404 for anyone who does not see the conversation.

### 2026-12-23 · M18-C07, last slices without files: records, timelines and search (D180)

Baseline: 8210754. Criteria: AC-COM-008 for timelines and search, AC-COM-022 timeline part (TC-COM-008 record tab, TC-COM-009). Attachments stay open (M17-C02), so the chore is BLOCKED, not done.

What changed:
- Database: `messages.search`, a generated column (migration 0061).
- API: conversations by deal; emails on timelines through the new `timeline-source` kind; full-text search; "Conversations" in the header search.
- Web: Activity and Emails tabs on record pages, "New email" from a record, emails in the timeline.
- BR-ENG-023 amended: timelines hold activities and emails; tasks stay in their panel.

Commands and results:
| Command | Result |
|---|---|
| `node --test apps/api/tests/communication-records.test.mjs` | pass, with Chromium at 1440 and 390 px; screenshots at 1440 px checked |
| Wide regressions: foundation, communication, timeline, activities, search, merge, security, worker-handlers, record pages, shell | 201/216; the 15 were tests that pinned the old search label and response shapes |
| After updating those: search, search-browser, timeline, timeline-browser, journey-browser, communication-records | 45/45 |
| `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check`, `pnpm api:check` | pass |

Changed tests: the search tests expect the `conversations` group and the longer label; the timeline tests expect `emails`. No check was removed.

Found and fixed during verification:
- Clicking a conversation in the header search led to a missing page; Enter worked.

Not verified:
- Search and timeline speed with very many emails. The search column has no usable index under row security (D180 item 4).
- Firefox and Safari.

Run afterwards, with the owner's uncommitted versions: `loading-states-browser` and `motion-browser`, 18/18 with the new row of tabs.

### 2026-12-23 · M19-C01, API keys (D181)

Baseline: 3359d01. Criteria: AC-INT-022 to 024 (TC-INT-010). The HTTP side of AC-INT-023 (the 401) and AC-INT-024 (create but not list) needs the public API and is tested with M19-C02.

What changed:
- Database: `api_keys` with row security and a read-only lookup by prefix (migration 0062).
- API: `listApiKeys`, `createApiKey`, `revokeApiKey`; the key as an `INTEGRATION` principal; erasure removes keys.
- Web: Settings → API keys, with a creation dialog, the key shown once, and revoking. Audit log names for both changes.

Commands and results:
| Command | Result |
|---|---|
| `node --test apps/api/tests/api-keys.test.mjs` | 13/13 |
| `node --test apps/api/tests/api-keys-browser.test.mjs` | 7/7 in Chromium at 1440 and 390 px; screenshots checked |
| Foundation, integrations (API, health, browser), principal, audit and shell-browser tests | 86/86 |
| `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check`, `pnpm api:check` | pass |
| `pnpm api:diff 3359d01` | no breaking changes |

Found and fixed during verification:
- The page said "Something went wrong" when the key limit was reached; the new error codes now have their own text.

Security:
- Only the SHA-256 of the secret is stored. The test looks for the secret in the keys, audit, idempotency and outbox tables and finds none.
- Missing, malformed, wrong, unknown, expired and revoked keys get the same 401.
- Six keys requested together at 18 of 20: exactly two are created.

Manual test: Settings → API keys → New key. Expected: the key shows once, the list shows its prefix, and Revoke marks it.

Not verified: Firefox and Safari; Swagger UI by hand.

### 2026-12-23 · M19-C02, public API v1 (D182)

Baseline: 6ac5a8a. Criteria: AC-INT-025, AC-INT-026 and the HTTP side of AC-INT-023 and AC-INT-024 (TC-INT-011).

What changed:
- Contract: `docs/openapi/public/v1` with 12 operations, its published version and the compatibility check.
- API: `public-api` context (key guard, commands, views). Leads, Contacts and Companies accept a key's principal.
- Database: idempotency scope `API_KEY` with its row security policy (migration 0063).

Commands and results:
| Command | Result |
|---|---|
| `node --test apps/api/tests/public-api.test.mjs` | 15/15 |
| `node --test tests/public-compat.test.mjs` | 3/3: 21 removals or changes fail the check, 6 additions pass |
| Leads, contacts, companies, merge, principal, API keys, audit, integrations, imports, security, observability, acquisition, custom values, database and architecture tests | 226 passed; see below for the 7 that did not |
| `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check`, `pnpm api:check` | pass |
| `pnpm api:diff 6ac5a8a` | no changes to the internal API |

The 7 failures:
- Two are one case of `data-transfer-commit` and its parent. It failed twice beside other suites and passed alone, 13/13. It is the known sensitivity to load; the cause is not found.
- Five are `workspace.test.mjs`, which has to run from the repository root. There, two tests still failed for reasons older than this chore: production needs `BLOB_DIR` since M12, and Swagger draws only the operations near the viewport. The test now sets the variable and scrolls; no check was removed. 5/5.

Security:
- A cookie is never a credential, and an API key opens nothing in the browser API.
- Another workspace's records are 404. A hidden company shows only as `companyRestricted`.
- A repeat of a write after the key was revoked is 401, not the stored answer.

Manual test: create a key that reads and creates leads, then `curl -H "Authorization: Bearer <key>" http://127.0.0.1:3001/public/api/v1/leads`. Expected: the workspace's leads. Without the header: 401.

Not verified: behaviour through Caddy; list speed with very many records (the shared list query also counts the total).

### 2026-12-23 · M19-C03, web forms (D183)

Baseline: 2774cc6. Criteria: AC-ACQ-016 to AC-ACQ-021 (TC-ACQ-008, 009 and the form part of 011).

What changed:
- Database: migration 0064 with `capture_forms`, `capture_form_versions`, `capture_sources.kind`, form version and consent on submissions.
- API: form builder operations, two public operations, form tokens, the `ChallengeVerifier` port without an adapter.
- Web: Settings → Integrations → Forms, the builder at `/settings/forms/{id}`, the hosted page at `/f/{publicId}` with its framing policy in `proxy.ts`.
- Deployment: `API_URL` for the web container in both Compose files.

Commands and results:
| Command | Result |
|---|---|
| `node --test apps/api/tests/acquisition-forms.test.mjs` | 29/29, six runs in a row after the fix below |
| `node --test apps/api/tests/acquisition-forms-browser.test.mjs` | 11/11 |
| Acquisition, leads integration, inbound, webhook, integrations, vault, erasure, audit and principal tests | 128 passed; 1 case (and its parent) failed once, see below |
| Acquisition, audit, sign-in, integrations, API keys and security browser tests | 75/75 with the form test |
| Leads, conversion, custom values, shell and tenancy browser tests | 27/27 |
| `packages/database/tests/foundation.test.mjs` | 4/4 |
| `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check`, `pnpm api:lint`, `pnpm api:check` | pass |
| `pnpm api:diff 2774cc6` | one expected change: `connectionId` is nullable (D183 item 8) |

Failures on the way:
- Two tests raced the clock on a busy machine: a webhook 301 seconds ahead of a 300-second window, and a token 0.1 seconds too young. The first now uses 310 seconds, the second makes its token when it sends. No check was removed.
- One run of the form test stopped after 18 passes. Its output was not kept, and it did not return in the next seven runs. Cause unknown.

Security:
- Unknown, paused, archived, replaced and awaiting-erasure addresses give the same 404, as do scripts on other sites.
- The page sets no cookie. An allowed site shows the form in a frame; another does not (seen in Chromium).
- A redirect must be https on an allowed site.

Seen in the browser: builder and hosted page at 1440 and 390 px, errors, sent, not found, framed.

Manual test: Settings → Integrations → New form, then Activate, then open the link in a private window and send it. Expected: the message shows, and the lead appears under Leads once the worker has run.

Not verified: the page behind Caddy with `API_URL`; Firefox and Safari; screen readers by ear; Swagger UI by hand.

### 2026-12-23 · M19-C04, lead sources report (D184)

Baseline: 135d684. Criterion: AC-ACQ-022 (TC-ACQ-010 and the report part of TC-ACQ-011). No migration.

What changed:
- API: `getAttributionReport`, through Acquisition's new `public.ts` and a visible-leads subquery from Leads.
- Web: Reports has a third tab, Lead sources. Reports now opens for members who read leads but not deals, and that tab works without a pipeline.

Commands and results:
| Command | Result |
|---|---|
| `node --test apps/api/tests/lead-sources.test.mjs` and `lead-sources-browser.test.mjs` | 16/16 |
| `reports.test.mjs`, `reports-browser.test.mjs` | 23/23 |
| Shell, roles and acquisition processing tests | 36/36 |
| `pnpm typecheck`, `pnpm lint`, `pnpm architecture:check`, `pnpm api:lint`, `pnpm api:check` | pass |
| `pnpm api:diff 135d684` | no breaking change |

Security: figures and campaign names come only from leads the reader can see; another workspace is 404; the report shares the limit of 30 a minute.

Seen in the browser: data, loading, empty and failure at 1440 px; both groupings from 320 to 1440 px.

Manual test: Reports → Lead sources, then By campaign. Expected: one row per campaign of the leads your web forms brought in this month.

Not verified: speed with very many submissions; screen readers by ear; Swagger UI by hand.

### 2026-12-23 · M19-C05, lead scoring (D185)

Baseline: fdd33c1. Criteria: AC-LEA-036 to AC-LEA-040 (TC-LEA-021, TC-LEA-022). Migration 0065 only adds.

What changed:
- API: five `scoring-model` operations; the worker scores leads every 5 seconds; leads carry score, band and reasons, and `queryLeads` filters and sorts by them.
- Web: Settings → Lead scoring (rules, bands, try on a lead, progress, versions); the score with "Why this score" on the leads list and the lead page.
- `TC-LEA-007` lists the five new routes with their permissions.

Commands and results:
| Command | Result |
|---|---|
| `lead-scoring`, `lead-scoring-browser`, `filter-browser`, `audit`, `audit-browser` tests | 59/59 |
| Conditions, leads, saved views, reports, public API, merge, worker and permission tests | 228/229; the one failure was the route list above, passes since |
| Leads, views, columns, roles and shell browser tests together | 75/78: all three failures in `shell-browser`, which passes alone, 18/18 |
| `foundation.test.mjs` | 4/4 |
| `pnpm typecheck`, `lint`, `architecture:check`, `api:check`, `docs:check` | pass |
| `pnpm api:diff fdd33c1` | no breaking change |

Found while testing and fixed: a version saved but not started was shown as someone else's change; the leads table was wider than a tablet with the score column (the date is hidden there now).

Security: only Owner and Admin change the rules; conditions go through the one compiler; the application cannot change a saved version; other workspaces are 404; score and reasons follow the lead's visibility.

Seen in the browser: all states at 1440 px; settings, list and lead from 320 to 1440 px; the rule dialog at 390 px.

Manual test: Settings → Lead scoring → Add rule (Source is Website, 20 points) → Save and rescore, with the worker running. Expected: progress, then each website lead shows 20 and its band; pressing it names the rule.

Not verified: rescoring speed with very many leads; screen readers by ear; Swagger UI by hand.
Open: `shell-browser` reads the user menu before permissions have loaded, so it can fail under load. It is one of the owner's changed files and was left alone.

### 2026-12-23 · M20-C01, automation rules and runs (D186)

Baseline: b441311. Criteria: AC-AUT-001 to AC-AUT-009, AC-AUT-011, AC-AUT-017 (TC-AUT-001 to TC-AUT-004, TC-AUT-007). Migration 0066 only adds.

What changed:
- Leads, Customers, Sales, Engagement, Acquisition and Tenancy emit the events of event catalog §2b; events carry the run that caused them and its depth.
- API: ten operations for the catalogue, rules, versions, states, runs and retry. The worker starts runs and does their steps through the owners' own commands.
- Audit entries and notes name the rule; notifications have two new kinds.
- Web: labels only. The screens are M20-C03.

Commands and results:
| Command | Result |
|---|---|
| `automation`, `automation-contract` tests | pass |
| Permissions, leads, integration, conversion, transitions, scoring, contacts, companies, deals, conditions, principal | 159/160; the failure was an exact list of constraints, extended, passes since |
| Activities, tasks, notifications, audit, events, worker, acquisition, communication, public API, tenancy, roles, reassign, merge | 181/185; the failures were the exact audit and notification lists, extended, pass since |
| `audit-browser`, `notifications-browser`, `activities-browser` | pass |
| `foundation`, `workspace` tests | 9/9 |
| `pnpm typecheck`, `lint`, `architecture:check`, `api:check`, `docs:check` | pass |
| `pnpm api:diff b441311` | nine expected findings, all new values of `kind` and `subject.type` in the notifications response (exit 1) |

Tests changed: four exact lists got the new entries (audit `runId`, notification kinds, mandatory kinds, constraints). Nothing was loosened.

Security: only Owners and Admins write rules; a rule acts within its ceiling and its author's rights as they are at each step; conditions go through the one compiler; other workspaces are 404; saved versions cannot be changed by the application.

Manual test (no screen yet): with the worker running, create and activate a rule through `createAutomationRule` and `activateAutomationRule` (trigger `lead.created`, step `create-task`), then add a lead. Expected: the task appears on the lead, and `listAutomationRuns` shows the run as succeeded.

Not verified: condition and run speed at volume (specification section K); runs in a deployed worker; Swagger UI by hand.

### 2026-12-23 · M20-C02, schedule triggers (D187)

Baseline: 799e3d5. Criterion: AC-AUT-012 (TC-AUT-005). Migration 0067 only adds.

What changed:
- Two triggers, `daily` and `relative-date`; the catalogue has two new parameter types (`time`, `dateField`).
- The worker looks for due rules every 15 seconds, reads their records in pages of 500 and does the runs in a loop of its own.
- A run shows the day it was for (`schedulePeriod`).
- `pnpm api:diff` failed once the committed contract passed 1 MiB; its read limit is raised.

Commands and results:
| Command | Result |
|---|---|
| `automation-schedules`, `automation-contract`, `automation`, `conditions` tests | 30/30 |
| Worker, events, lead scoring, permissions, tasks and saved views tests | 68/68 |
| `foundation.test.mjs` | 4/4 |
| `pnpm typecheck`, `lint`, `architecture:check`, `api:check`, `docs:check` | pass |
| `pnpm api:diff 799e3d5` | four expected findings: the new trigger kinds and parameter types in the catalogue (exit 1) |

Tested edges: a workspace whose date is not the date in UTC; 1,100 deals over three pages with two workers at once; the same day due twice; missed days; a removed date field; a lost author; a paused rule; a workspace waiting for erasure.

Security: the application reads marks only of its workspace, and the worker's round only those that are due; records are chosen with the author's visibility and checked again as the rule before each run.

Manual test (no screen yet): with the worker running, create and activate a rule with trigger `{"kind": "relative-date", "record": "DEAL", "field": "expectedCloseDate", "days": 3, "when": "BEFORE", "time": "<two minutes from now>"}`. Expected: each deal that closes in three days gets one run.

Not verified: 100,000 records in one day; a clock change; Swagger UI by hand.

### 2026-12-23 · M20-C03, rule builder, dry run and run history (D188)

Baseline: e2ce61b. Criteria: AC-AUT-010, AC-AUT-016 (TC-AUT-003, TC-AUT-008). Migration 0068: run steps go with their run, an index for the purge, and a delete right limited to the purge and to runs that finished over 30 days ago.

What changed:
- API: `dryRunAutomationRule`; finished runs are purged after `AUTOMATION_RUN_DAYS`.
- Web: Settings → Automation with the rules, their switches and the run history; the rule builder at `/settings/automation/{ruleId}` and `/new`.
- The permission a step needs is defined once, in the shared contracts, for the API and the page.

Commands and results:
| Command | Result |
|---|---|
| `automation`, `automation-contract`, `tenancy-permissions` tests | 31/31 |
| `automation-browser` test (new) | 19/19 |
| `shell-browser`, `acquisition-forms-browser`, `customization-values-browser`, `api-keys-browser` | 43/43 |
| `lead-scoring-browser` | pass |
| `foundation.test.mjs` | 4/4 |
| `pnpm typecheck`, `lint`, `architecture:check`, `api:check`, `docs:check`, web build | pass |
| `pnpm api:diff e2ce61b` | no breaking changes |

Seen in Chromium: loading, empty, error, paused, refused, overtaken and success states; the rules, history and builder at 320, 390, 768, 1024 and 1440 px without a page wider than the screen; a rule made with the keyboard; a Manager reading only; a Rep without the page. Screenshots of the builder, list, history and run were reviewed.

Security: a try is for Owners and Admins, only on records they can see (404 otherwise), and leaves no record, run, audit entry or event.

Differences from the mockup: see D188 item 8; lead routing gets its tab with M20-C04.

Manual test: as an Owner open Settings → Automation → New rule. Name it, choose "A lead is created", add "Create a task", choose a lead under "Try on a lead" and press Try it. Expected: the task it would create, and no task on the lead. Press Save and activate, then add a lead with the worker running. Expected: the task on the lead and a succeeded run under Run history.

Not verified: runs in a deployed worker; Firefox and Safari; a screen reader; workspaces with more than 100 members, whose member choices show the first 100; Swagger UI by hand.

### 2026-12-23 · M20-C04, lead routing (D189)

Baseline: f2c0bdc. Criteria: AC-AUT-013 to 015 and 018 (TC-AUT-006, TC-AUT-008). Migration 0069 only adds.

What changed:
- API: `listRoutingRules`, `saveRoutingRules`, `testRouting`; sources and forms have `ownerSetting`; the public API takes `owner: "route"`; the step `assign-owner` can leave the choice to routing.
- Leads defines the participant kind `assignment-policy`; Automation registers it. A routed lead is created already assigned.
- Web: Settings → Automation → Lead routing; "Routing rules" under "New leads go to"; labels in audit and submissions.

Commands and results:
| Command | Result |
|---|---|
| `automation-routing` test (new) | 17/17 |
| `automation-routing-browser` test (new) | 13/13 |
| Automation, acquisition, public API, leads, import and export, API keys, tenancy, audit, customization suites, all at once | 545 of 570. 10 failures were the routing test, edited while the older build was in use. The other 11 failing cases were in `customization-values-browser` (3), `data-transfer-commit` (7) and `data-transfer-import-browser` (1); the remaining 4 are the tests around them |
| Those suites again, one at a time, on the final build | `customization-values-browser` 6/6, `data-transfer-commit` 13/13, `data-transfer-import-browser` 11/11 |
| `foundation` and workspace tests | 19/19 |
| `pnpm typecheck`, `lint`, `architecture:check`, `api:check`, `docs:check`, web build | pass |
| `pnpm api:diff f2c0bdc` | two expected findings: the new values `newOwner` (catalogue) and `ROUTED` (submissions) (exit 1). The public API only adds |

Found and fixed during review: the table was cut off at 768 px, so it stacks below 1,024 px; a member who had left and was named in two rules blocked every change to the list, so a save now checks only what is newly named.

Tested edges: 20 leads at once; a member who left, a custom role without the right, an empty and a deleted team, a condition that stopped working; another workspace; a stale version; an erasure.

Security: only Owners and Admins save or test; Managers read; other workspaces are 404; an API key needs `leads.assign`; row-level security on the three new tables; a test leaves no trace.

Differences from the mockup: buttons instead of dragging (D189 item 11).

Manual test: as an Owner open Settings → Automation → Lead routing, add a rule "In turn" with two members, press "Test with a lead". Expected: the first member is named and no lead changes. Set a web form's "New leads go to" to "Routing rules" and send the form twice with the worker running. Expected: one lead for each member, "assigned by routing" in the submissions.

Not verified: a routing choice under 20 ms at volume (section K); why the import and custom-field suites fail under full parallel load; a deployed worker; Firefox and Safari; a screen reader; Swagger UI by hand.

### 2026-12-23 · M24-C01, plans, trial, limits and the read-only lock (D191)

Baseline: 485fc6d. Criteria: AC-BIL-001, 002, 007 to 010, 015 to 018 (TC-BIL-001, TC-BIL-003). Migration 0070 only adds: `billing_plans`, `subscriptions`, `usage_meters`.

What changed:
- Database: the three tables with row-level security; `pnpm billing:plans` writes the plan file (samples: Starter, Growth, Business).
- API and worker: the Billing module; the `entitlements` port in Platform; the lock in the workspace pipeline; limits on seats, active rules, runs per hour, run history and API keys; background work and public addresses stop while locked.
- Contract: 402 on 141 operations and on the 6 writes of the public API.
- Web: messages for the three refusals; audit labels.
- Settings: `BILLING_ENABLED` (off), `BILLING_TRIAL_DAYS`, `BILLING_GRACE_DAYS`, `BILLING_PLANS_FILE`.

Commands and results:
| Command | Result |
|---|---|
| `billing`, `billing-lock`, `billing-rules` tests (new) | 24/24 |
| `billing-browser` test (new) | 5/5 |
| `tenancy-permissions`, `worker-handlers`, `erasure`, `audit` | 31/31 |
| The other 83 API suites with billing off (all but the owner's `resilience` and `zz-repro-stop`) | all pass, `deal-moves` after its fix below |
| `audit-browser`, `automation-browser`, `api-keys-browser`, `tenancy-members-browser`, `shell-browser` | pass on the last run |
| `foundation.test.mjs` | 4/4 |
| `pnpm build`, `typecheck`, `lint`, `architecture:check`, `api:check`, `docs:check` | pass |
| `pnpm api:diff 485fc6d` | no breaking changes |

Older fault found: `deal-moves` failed since M20-C01, which added the events deal created, stage changed and lost; the suite was not run then and still expected only deal won. The product was right. The test now names the deal-won events and also checks which events a lost deal sends.

One browser failure did not repeat: `automation-browser` failed once (an option list did not open within 30 s, and later steps followed) while run beside `api-keys-browser`. It then passed alone (19/19) and beside it again (27/27). Cause unknown.

The builds under test contained the owner's uncommitted changes to `platform/queues.ts` and `platform/runtime.ts`.

Implementation: Billing depends on Tenancy and Platform; no module imports Billing. No new package.

Security: every write of a locked workspace was tried from the contract, so a new one is refused by default; a 403 comes before the 402; plans are read-only to the application; no workspace sees another's subscription; seats and meters are reserved under a row lock.

Tested edges: two people and one last seat; two uses and one last unit; a smaller plan below current usage; month change in UTC; a cancellation undone after the period; switching on twice; a rule, an import and a mailbox that wait and continue after payment; a start without plans; an unknown key in the plan file.

Seen in Chromium: refusals in a locked workspace at 390 and 1440 px, at the plan's limit and at the last seat, and the audit entries at 1440 px. Typed values stay.

Manual test: run `pnpm db:migrate`, then `pnpm billing:plans`, set `BILLING_ENABLED=true` for the API and the worker, and restart both. Within 15 minutes existing workspaces have a trial; a new one has it at once. In the database run `update subscriptions set trial_ends_at = now() where workspace_id = '<id>'`. Expected: records open, exports work, and adding a lead says the workspace is read-only. Then run `update subscriptions set trial_ends_at = now() + interval '14 days', state = 'TRIALING' where workspace_id = '<id>'`. Expected: adding works again. Set `BILLING_ENABLED=false` afterwards.

Known gaps: no billing page, banner or email yet (M24-C03); nobody can pay yet (M24-C02); in tall dialogs on a phone, any server refusal can appear below the visible part (older, all dialogs).

Not verified: the switch in the release stack, which does not pass these settings yet; Firefox and Safari; a screen reader; the full suite in one run; Swagger UI by hand.

### 2026-12-23 · M11-C02, workspace erasure (D193)

Baseline: 99dd177. Criteria: AC-PLT-027 to 034 (TC-PLT-012). Migrations: 0071 adds `erasure_ledger` and the rights of the role `folio_erasure`; 0072 adds three indexes. Nothing is dropped.

What changed:
- Platform: the runner, the ledger, the file outside the database, the check for due erasures, the metric.
- Each module: a purger for its own tables. Tenancy: which workspaces are due, and the workspace itself last.
- Worker: the command `reapply-erasures.js` for restores.
- Infrastructure: role script, settings and a volume for the file in the release and staging stacks; backup and restore; the alert `ErasureFailing`.

Commands and results:
| Command | Result |
|---|---|
| `erasure-runner` test (new) | all pass, also on the final build |
| `erasure`, `erasure-browser`, `customers-merge`, `customers-merge-browser`, `purge` and 38 other API suites | pass, except the next row |
| `data-transfer-commit` | 5 cases timed out on database locks beside 19 other suites; alone 13/13. The same happened in M20-C04 |
| Workspace and database tests | 21/21 |
| `pnpm build`, `typecheck`, `lint`, `architecture:check`, `api:check`, `docs:check` | pass |
| `pnpm api:diff 99dd177` | no change |
| `promtool test rules` | pass |
| Release stack rehearsal under another project name | pass: backup from 33 migrations, release to 73, erasure, restore, lost list, damaged list |

Found and fixed during review: the role could not start a run (`updated_at`); it could add events for the open workspace; the API would not have started in production for want of a setting only the worker has; erasure slowed with the square of the workspace; `restore.sh` kept tables unknown to an older backup; `backup.sh` did not work from Git Bash.

AC-PLT-034 measured: 200,075 rows in 22 to 60 s, at most 1,000 rows per transaction; another workspace's p95 52 to 69 ms meanwhile.

Tested edges: not due yet; cancelled; cancel after the start; the runner killed; rows written behind the run; a damaged file; a lost job; two checks at once; running twice; restoring twice. The test fills every table with a workspace from the catalog, with every foreign key set.

Security: the application role can neither read the ledger nor delete history; the erasure role sees nothing without an open entry, cannot change tenant rows and cannot read accounts. The file holds IDs and times only.

Not applicable: Swagger and permission tests, as no API operation changed.

Manual test: set `ERASURE_DB_PASSWORD`, run `erasure-role.sql` ([README](../README.md#troubleshooting)), `pnpm db:migrate`, start the worker. Request an erasure in the workspace settings, then in the database run `update workspaces set erasure_due_at = now() where id = '<id>'` and restart the worker. Expected: within a minute the workspace is gone, `erasure_ledger` has one complete entry, and the requester gets the email.

Not verified: the staging rehearsal script and `deploy.sh` after their change (syntax only); backups encrypted with age; the full suite in one run.

The builds under test contained the owner's uncommitted changes to `platform/queues.ts` and `platform/runtime.ts`.

### 2026-12-23 · M24-C02, payment through Stripe in test mode (D194)

Baseline: 1b8035c. Criteria: AC-BIL-003 to 006 and 011 (TC-BIL-002, TC-BIL-004); the API half of AC-BIL-012. Migration: 0073 adds `billing_events` and three nullable columns. Nothing is dropped.

What changed:
- Billing: five operations, the webhook `/hooks/billing`, the Stripe adapter, and two worker jobs that ask Stripe what is true.
- Tenancy: the permissions `billing.read` (Owner, Admin) and `billing.manage` (Owner).
- Plan file: `providerPriceId`.
- Release stack: billing and Stripe settings, and the command `plans`. The image now holds the sample plan file.

Commands and results:
| Command | Result |
|---|---|
| `billing-provider` (new, 24 cases) and `billing-rules`, on the final build | 32/32 |
| `billing`, `billing-lock`, `billing-browser`, `tenancy-permissions`, `teams-invitations`, `inbound`, `erasure-runner`, `health` | pass |
| Workspace tests, database tests | 15/15, 6/6 |
| `pnpm build`, `typecheck`, `lint`, `architecture:check`, `api:check`, `docs:check` | pass |
| `pnpm api:diff 1b8035c` | additions only, nothing breaking |
| The adapter against `stripe-mock` 0.208.0, Stripe's own request checker | seven requests accepted; a wrong one was refused. Reading a customer was added afterwards and not run there |
| Server image built; the sample plan file is in it | pass |

Found and fixed during review: a customer deleted at Stripe would have blocked every later checkout; the image had no sample plan file; one test depended on the speed of the machine.

Tested edges: eleven forged or damaged webhooks and one too large; the same event three times; late events; an answer overtaken by another change; two checkouts at once; paid but not reported; a price no plan has; a plan no longer offered; more seats than the plan; Stripe down, slow, refusing or with a wrong key; one workspace's failure beside another's news; a lost event; paying while locked; erasure while Stripe is down.

Security: `billing.manage` is checked again inside the unit of work. The state never comes from an event, only from Stripe's answer. Events are stored without names or addresses. Keys appear in no error or log. A live key is refused outside production and with sample plans. Pages Folio sends people to must be https. No workspace reads another's events.

Known gaps: no page yet, so checkout is started through the API (M24-C03). In a server with a **test** key, anyone can "pay" with Stripe's test card.

Manual test: follow [Try it in test mode](integrations/providers/stripe.md#try-it-in-test-mode). Expected: about 20 seconds after paying, `getBilling` says `ACTIVE`; after cancelling in the portal it says `CANCELING`.

Not verified: a real Stripe account, its portal and its webhooks (needs the owner's test keys); the release stack running with billing on (settings checked with `docker compose config` only); Swagger UI by hand; the full suite in one run.

The builds under test contained the owner's uncommitted changes to `platform/queues.ts` and `platform/runtime.ts`.

### 2026-12-23 · M24-C03, billing page, banners and notices (D195)

Baseline: dd0bce9. Criteria: AC-BIL-012 to 014 (TC-BIL-004, TC-BIL-005). Migration: 0074 adds two nullable columns to `subscriptions`. Nothing is dropped.

What changed:
- API: the worker job `billing.notices` (every 15 minutes) and the email handler; `getMyMembership` returns `billingEnabled` and `readOnly`.
- Web: Settings → Billing, the plan dialog, invoices, and the banner in the shell. `HiddenPage` moved to the shared components.
- Architecture test: `billing/notice-mail.ts` added to the list of delivery code that may read a member's address. It runs in the worker only.

Commands and results:
| Command | Result |
|---|---|
| `billing-notices` (new, 7 cases, real Mailpit) and `billing-page-browser` (new, 6 cases, Chromium) | pass |
| `billing`, `billing-rules`, `billing-provider`, `billing-lock`, `billing-browser`, `tenancy-permissions`, `worker-handlers`, `erasure-runner`, `erasure`, `onboarding`, `integrations-browser`, `integrations-oauth-browser`, `home-browser`, and all 12 `tenancy*` suites except the next row | pass |
| `shell-browser`, `events`, `tenancy-reassign` | one case each failed beside other suites and passed when the file ran alone. All three depend on timing |
| Database tests, workspace tests | 6/6, 15/15 |
| `pnpm typecheck`, `lint`, `architecture:check`, `api:check`, `docs:check`, web and API builds | pass |
| `pnpm api:diff dd0bce9` | additions only, nothing breaking |

Seen in Chromium at 390 and 1440 px: trial, trial ending, past due, canceled, read-only, the plan dialog, waiting for a payment, invoices, Admin and Rep. Paying was done with the keyboard only. Changed after looking: the dialog's plan texts were too dense and pushed the total out of sight on a phone.

Found and fixed: the two faults of M24-C02 named in D195. The API tests could not show either, because they never open the web app.

Tested edges: a minute before 7 and 3 days; two rounds at once; the same failure reported twice; paid between notice and email; an Owner deactivated meanwhile; a workspace waiting for erasure, and one kept after all; empty, zero, fractional and too many seats; the provider down; Back from the provider's page; a currency without cents.

Security: the page hides what a role may not do and the API refuses it (AC-BIL-012). A Rep's browser asks for no billing data. Names in emails are escaped. Events hold IDs only.

Not verified: a real Stripe account; the message after waiting 2 minutes for a payment; Swagger UI by hand; a screen reader; the full suite in one run. The builds under test contained the owner's uncommitted changes to `platform/queues.ts` and `platform/runtime.ts`.

Manual test: follow [Try it in test mode](integrations/providers/stripe.md#try-it-in-test-mode). For a banner without Stripe, set `BILLING_ENABLED=true` and run `update subscriptions set trial_ends_at = now() + interval '6 days' where workspace_id = '<id>'`. Expected: every page says when the trial ends, and within 15 minutes each Owner gets one email.

### 2026-12-23 · M21-C01, product catalog and page (D196)

Baseline: dce68d5. Criteria: AC-SOP-001, 002 (catalog part), 014 (TC-SOP-002, TC-SOP-006). Migration: 0075 adds the table `products` with row-level security. Nothing is dropped.

What changed:
- API: list, get, create, update, archive and restore products; permission `products.manage`; audit entries; workspace erasure removes the catalog.
- Web: Sales → Products with search, sorting, paging, the form, read-only details, archive and restore. The audit page names the new actions.
- Shared: the list skeleton can show a description and leave out the filter button.

Commands and results:
| Command | Result |
|---|---|
| `products` (new, 10 results) and `products-browser` (new, 11 results, Chromium) | pass |
| `shell-browser` | 18/18 |
| `loading-states-browser`, `audit-browser`, `billing-lock`, `worker-handlers`, `erasure-runner`, `tenancy-permissions`, `audit` | pass |
| Database tests, workspace tests | 6/6, 15/15 |
| `pnpm typecheck`, `lint`, `architecture:check`, `api:check`, `docs:check`, web and API builds | pass |
| `pnpm api:diff dce68d5` | additions only, nothing breaking |

Seen in Chromium: list, form and no match at 390 and 1440 px; loading, empty, failed, archived, form errors, SKU taken, archive dialog and details at 1440 px.

Found and fixed: a taken SKU was answered with 503 instead of 409; the loading skeleton showed an "Add filter" button the page does not have; sorting by price moved the column header by 2 px. The amount column of the deals list uses the same markup and was not changed.

Security: every query names the workspace and row-level security confines it. The role is read again inside each change. The description is audited as "changed", never its text. A list position (cursor) from another workspace or filter is refused.

Not verified: archived products on quote lines and in the picker (M21-C02); Swagger UI by hand; a screen reader; the full suite in one run. The builds under test contained the owner's uncommitted changes to `platform/queues.ts` and `platform/runtime.ts`.

Manual test: run `pnpm db:migrate`, build and start. As Owner open Sales → Products and add one with SKU `CCL-40`, price 6.4. Expected: the list shows 6.40 in the workspace currency. Add another with SKU `ccl-40`. Expected: the SKU field says it is taken. Archive the first. Expected: it moves to Archived and can be restored. As a Rep. Expected: the list and details, no New product and no row menu.

### 2026-12-23 · M21-C02, quotes (D197)

Baseline: d0a654c. Criteria: AC-SOP-003 to 007, 015, and the part of AC-SOP-002 about quote lines and the picker (TC-SOP-001, 003, 006). The PDF part of AC-SOP-003 comes with M21-C03. Migration: 0076 adds `quotes`, `quote_lines` and `quote_number_sequences` with row-level security and two triggers, and allows the new notification kind. No table or column is dropped.

What changed:
- API: create, read, list, change, send, revise, accept and decline quotes; the number prefix; expiry every 5 minutes; audit entries; one event; workspace erasure.
- Sales: `assertEditable`, `dealOwners` and `setAmount` in its public interface.
- Notifications: the deal's owner hears when a quote is accepted, declined or expires.
- Web: Quotes panel on the deal, the quote page, Settings → Quotes, "Offer in new quotes" on products.

Commands and results:
| Command | Result |
|---|---|
| `quotes` and `quotes-browser` (new, Chromium), final build | 29/29 |
| `quote-money` (new), `quotes`, `products`, `notifications`, `deals`, `deal-moves`, `audit`, `erasure`, `erasure-runner`, `billing-lock`, `tenancy-permissions`, `worker-handlers`; in Chromium `shell`, `products`, `deals`, `audit`, `notifications`, `loading-states` | 184/184 in one run, before two small wording and skeleton changes |
| Database tests, workspace tests | 6/6, 15/15 |
| `pnpm typecheck`, `lint`, `architecture:check`, `api:check`, `docs:check`, web and API builds | pass |
| `pnpm api:diff d0a654c` | 4 reports, all new response values: the kind `QUOTE_STATUS_CHANGED` and the subject type `quote`. Folio's web app is the only client and is updated with them |

Seen in Chromium: draft, line form and accepted at 390 px; at 1440 px also the deal's panel, empty, loading, form errors, conflict, sent, replaced, declined, expired, not found, the dialogs and the settings page.

Found and fixed: the quote page kept its loading skeleton for ever when the workspace's settings could not be read. The deal page has had the same fault since before this chore; about ten more pages look the same in the code. It was offered to the owner as a separate task and is not fixed here.

Tested edges: totals and bounds; two quotes at once; one key twice; a sent quote changed through the API and directly in the database; the last day in time zones on both sides of UTC; an answer after the last day; a revision while the first version is answered; closed and archived deals; a Rep without the deal (404) and with a read-only share (403); another workspace; a contact out of sight.

Security: a quote is read and changed only with the rights to its deal, read again inside each change. Row-level security confines all three tables. Notes and lines are not copied into the audit log or the event.

Not verified: Swagger UI by hand; a screen reader; the full suite in one run. The builds under test contained the owner's uncommitted changes to `platform/queues.ts` and `platform/runtime.ts`.

Manual test: run `pnpm db:migrate`, build and start. As a Rep open one of your deals, press New quote and add 2000 of a product at 6.40 with 5 % discount. Expected: total 12,160.00. Mark it as sent. Expected: no more edit buttons. Press Revise, change the discount to 10, mark as sent. Expected: version 1 says it was replaced. Record the answer as accepted with the amount ticked. Expected: the deal's amount is 11,520.00 and its stage is the same.

### 2026-12-23 · M21-C04, sales targets (D198)

Baseline: 94190d6. Criteria: AC-SOP-011, 012, and 013 and 016 without the parts about links, PDFs and the shared quote page, which come with M21-C03 (TC-SOP-005, 006). Migration: 0077 adds `sales_targets` with row-level security. No table or column is dropped.

What changed:
- API: list, set, change and remove targets with what was won; audit entries; permission `targets.manage`; workspace erasure.
- Sales: `wonByOwner` in its public interface. Tenancy: `ledTeams`, `teamExists`.
- Contact merge: quotes move to the surviving contact, and back on undo. The merge dialog counts them.
- Web: Targets page in the sidebar under Sales; dialogs to set, change and remove; audit labels.

Commands and results:
| Command | Result |
|---|---|
| `targets` (new) | 12/12 |
| `targets-browser` (new, Chromium), final build | 11/11 |
| `tenancy-permissions`, `tenancy-roles`, `worker-handlers`, `erasure-runner`, `quotes`, `audit`, `billing-lock` | pass, in one run with `targets` |
| `customers-merge`, `reports`, `deals`, `teams-invitations` | 59/59 |
| In Chromium: `audit`, `customers-merge`, `quotes`, `products` | pass |
| In Chromium: `shell`, `loading-states` | 18/18, 11/11 |
| Database tests, workspace tests | 6/6, 15/15 |
| `pnpm typecheck`, `lint`, `architecture:check`, `api:check`, `docs:check`, web and API builds | pass |
| `pnpm api:diff 94190d6` | Reports only the new response value `QUOTES` in the merge counts. Folio's web app is the only client and is updated with it |

Expectations extended, not loosened: the merge counts in `customers-merge` list quotes, and the sidebar in `shell-browser` lists Targets. `loading-states` failed once on a 1-second limit while six browser files ran, and passed alone.

Seen in Chromium: list, loading, empty and set dialog at 390 px; at 1440 px also error, form errors, duplicate, menu, change, remove, a past period, a Rep's view and the audit log.

Found and fixed: after a refused save the focus did not return to the field, because the field was still disabled.

Tested edges: the first and last millisecond of a quarter and a month in New York, in winter and summer time; lost, open, archived and ownerless deals; a deal that changes owner; a member who joins, leaves or is in two teams; six equal targets at once; two changes at once; a Manager who loses the team; a deactivated member; another workspace; amounts and periods at and past the limits.

Security: rights are read again inside each change. A target out of sight answers 404, one that is visible but not the caller's to set 403. Row-level security confines the table.

Not verified: Swagger UI by hand; a screen reader; the full suite in one run; speed with many targets. The builds under test contained the owner's uncommitted changes to `platform/queues.ts` and `platform/runtime.ts`.

Manual test: run `pnpm db:migrate`, build and start. As an Owner open Targets, press Set target, choose a Rep, this quarter, won value and 1000. Win a deal of 600 owned by that Rep and open Targets again. Expected: 60%, 400.00 to go. Sign in as the Rep. Expected: only their own target, without Set target.

### 2026-12-23 · M17-C02, files on records with ClamAV (D199)

Baseline: 51720d0. Criteria: AC-FIL-001 to 010 (TC-FIL-001 to 004). Migration: 0078 adds `files` with row-level security. No table or column is dropped.

What changed:
- API: list, upload, download, rename, delete and check again; storage use; content check; limits; ClamAV adapter; scan job and sweep; audit entries; contact and company merge; workspace erasure.
- Web: Files tab on leads, contacts, companies and deals; storage use in Settings → General; audit labels; files in the merge preview.
- Infrastructure: ClamAV in the local (profile `files`) and release stacks. Nothing is deployed.

Commands and results:
| Command | Result |
|---|---|
| `files`, `files-detect`, `files-clamav` (new; the last with a real ClamAV) | 24/24 |
| `files-browser` (new, Chromium) | 13/13, four times in a row |
| In Chromium: `companies`, `contacts`, `leads`, `deals`, `quotes`, `timeline`, `communication-inbox`, `communication-composer`, `customers-merge`, `audit`, `tenancy`, `setup`, `data-transfer-import`, `erasure`, `shell`, `loading-states`, `motion`, `memory` | pass |
| `customers-merge`, `audit`, `resilience` | 24/24 |
| `erasure-runner`, `erasure`, `billing-lock`, `worker-handlers`, `blobs`, `tenancy-permissions`, `m04-permissions`, `observability` | pass |
| Database tests, workspace tests | 6/6, 15/15 |
| `pnpm typecheck`, `lint`, `architecture:check`, `api:check`, `docs:check`, `audit --audit-level high`, web and API builds, release compose config | pass |
| `pnpm api:diff 51720d0` | Exit 1 with 6 reports, all the new response value `FILES` in the merge counts. Folio's web app is the only client and is updated with it |

Existing expectations changed, for the owner to check:
- `tests/architecture.test.mjs` lists the files that may open a network connection. `apps/api/src/files/scanner.ts` was added: ClamAV does not speak HTTP, and only the operator sets its address.
- `customers-merge` expects a count for files.

Seen in Chromium: every status, uploading, empty, rename and storage at 1440 px; the deal at 390 px.

Found and fixed: `files-browser` failed now and then because it pressed Enter before Playwright was listening for the file dialog. On a plain page without Folio that lost 11 of 150 presses, and none once it listened from the start. The test now does; no expectation changed.

Tested edges: wrong and hidden types, macros, web pages, empty and damaged files; one byte past the limit; a full record and a full workspace; the last room wanted twice; one key twice; an upload cut off; a scanner that is away, slow or silent; archived records; two changes at once; a record out of sight, another workspace; keyboard use, drag and drop.

Security: rights are read again inside each change, and a file of a record out of sight answers 404. Only the scanner's exact word for clean opens a download. Downloads are always attachments, with `nosniff` and `no-store`. File names are not written to logs.

Not verified: Swagger UI by hand; a screen reader; the full suite in one run; the release stack on a real server; ClamAV's peak memory while it reloads signatures (about 955 MiB in normal use, limit 1.5 GiB); uploads over a slow line. A request may take 5 minutes, so 25 MiB needs about 0.7 Mbit/s. The builds under test contained the owner's uncommitted changes to `platform/queues.ts` and `platform/runtime.ts`.

Manual test: set `BLOB_DIR`, `CLAMAV_HOST` and `CLAMAV_PORT` in `.env` as in `.env.example`, start the services with `--profile files`, run `pnpm db:migrate`, build and start the API, web app and worker. Open a deal you may edit, choose Files and attach a PDF. Expected: "Checking…", then "Ready", and its name downloads it. Attach a ZIP. Expected: refused with a reason. Rename the PDF to end in `.txt`. Expected: refused.

### 2026-12-23 · M18-C07, email attachments (D200)

Baseline: 7b57dfc. Criteria: AC-COM-022, attachment part (TC-COM-009). With it the chore is complete. Migration: 0079 adds `message_attachments` with row-level security. No table or column is dropped.

What changed:
- API: five operations for files of an email, `attachmentIds` when sending, `attachments` on messages, a job that fetches received files, and files in the Gmail and Microsoft 365 adapters.
- Web: attach from the computer or from Folio in replies and new emails; files in the thread with download, fetch again and delete. The upload rows of the Files tab are shared with it.

Commands and results:
| Command | Result |
|---|---|
| `communication-attachments`, `communication-attachments-browser` (new) | 22/22, 8/8 |
| All `communication-*`, `files*`, `erasure*`, `audit*`, `customers-merge*`, `billing-lock`, `observability`, `tenancy-permissions`, `worker-handlers` together | 286/286 |
| Database tests, workspace tests | 6/6, 15/15 |
| `pnpm typecheck`, `lint`, `architecture:check`, `api:check`, `docs:check`, `audit --audit-level high`, web and API builds | pass |
| `pnpm api:diff 7b57dfc` | no breaking change |

The first run of the related suites hung: seven database stacks started at once beside a type check, and several timed out while starting. Two files at a time, all pass.

Existing expectations changed, for the owner to check: the database test expects one more table and one more migration. The mailbox contract asks each adapter for more; nothing was removed from it.

Seen in Chromium: every status in the thread and the composer, the choice from Folio and the delete dialog at 1440 px; a new email, the choice and the thread at 390 px. Changed after looking: the status moved under the file name, because it squeezed long names on a phone; a blocked file no longer offers Delete, since nothing of it is left.

Tested edges: wrong type, hidden type, empty, too large alone and together, malware, a file gone from the mailbox, a provider that is down, full storage, a paused mailbox; sending while a file uploads, is checked or is blocked; one refused copy among several; another member's draft; another workspace; private mail. Six deliberate breaks of the built code were each caught by a test.

Security: a file is seen by whoever sees its conversation, else 404. Its address is given only once it is clean. Drafts belong to their author. Nothing is asked about the files of mail that is not kept.

Not verified: real Gmail and Microsoft accounts, and so their largest email; Swagger UI by hand; a screen reader; the full suite in one run. The builds under test contained the owner's uncommitted changes to `platform/queues.ts` and `platform/runtime.ts`.

Manual test: set up files as for M17-C02 and connect a test mailbox. Send it an email with a PDF from a known contact's address and open Inbox. Expected: the file shows "Fetching…", "Checking…", then downloads. Reply with "Attach files" and a PDF. Expected: Send waits until it is checked, and the reply arrives with the file.

### 2026-12-23 · M21-C03, quote PDFs and share links, with spike S-B (D201)

Baseline: a486699. Criteria: AC-SOP-008 to 010 (TC-SOP-004, 006, 007). M21 is complete with it. Migration: 0080 adds `quote_share_links` with row-level security and three columns on `quotes`. No table or column is dropped.

What changed:
- Spike S-B: Typst chosen over pdfkit and Chromium; figures in D201, repeatable with `scripts/spike-pdf.mjs`.
- API and worker: the PDF of a sent quote, share links, the public page and its PDF, and quote PDFs for emails. Answers of public endpoints carry `no-store` on refusals too.
- Web: "PDF and links" on the quote page, the shared page `/q/{token}`, quote PDFs in the email composer.
- Infrastructure: fonts in the server image, 448 MiB for the worker, no link addresses in Caddy's logs.

Commands and results:
| Command | Result |
|---|---|
| `quote-documents`, `quote-documents-browser` (new) | pass |
| Related suites in batches: quotes, files, email attachments and composer, platform, forms, public API, permissions, tenancy, merge, purge, erasure, billing lock, worker, audit | pass |
| `security` | **1 fails**, see below |
| Database tests, workspace tests | 6/6, 15/15 |
| `pnpm typecheck`, `lint`, `architecture:check`, `api:check`, `docs:check`, `audit --audit-level high`, web and API builds | pass |
| `pnpm api:diff a486699` | no breaking change |
| Server image, read-only and without network | renders all S-B cases |
| Both Caddyfiles: validated; one real run | link addresses are not in the log |

**Failing before this chore:** `security.test.mjs`, "every table with a workspace enforces row security". `erasure_ledger` (migration 0071, M11-C02) has no row-level security. The API's database role has no rights on that table, so no data is exposed. The test was not changed; the fix is a small migration of its own.

Existing expectations changed, for the owner to check: the database test expects one more table and one more migration.

Seen in Chromium at 1440 and 390 px: PDF and links in each state, both dialogs, the shared page (open, expired, unknown address), the composer. Changed after looking: a squeezed item column and rows split over two pages in the PDF; where "Stop link…" sits on a phone.

Tested edges: nine links asked for at once; a link asked for while another is being made; a link stopped after its request was let in; the last day in time zones far apart; typed text that looks like template code; an endless layout, a crash and wrong output of the engine; full storage; a server without a file store; another workspace; a workspace waiting for erasure. Six deliberate breaks of the built code: four were caught at once, and two showed missing tests, which were added and now catch them.

Security: whoever has the address sees that quote and its PDF, nothing else. The address has 256 random bits and only its hash is stored. The PDF process has no credentials.

Not verified: the target host itself (S-B ran on this computer with the host's limits); a real mailbox; other browsers; a screen reader; Swagger UI by hand; the full suite in one run. The builds under test contained the owner's uncommitted changes to `platform/queues.ts` and `platform/runtime.ts`.

Manual test: set up files as for M17-C02, run `pnpm db:migrate`, build and start the API, web app and worker. Open a quote with a line and mark it as sent. Expected: "The PDF is being made", then Download PDF. Choose Share link, create it and open the address in a private window. Expected: the quote without Folio's navigation, with Download PDF; the quote page then counts one view. Choose "Stop link…" and reload the private window. Expected: the page says the link does not work.

### 2026-12-23 · M11-C02 follow-up, row security for `erasure_ledger`

`security.test.mjs` ("every table with a workspace enforces row security") had failed since migration 0071 (also at a486699): `erasure_ledger` has a `workspace_id` column but no row security. No data was exposed, because `folio_app` holds no rights on the table. The test was not changed.

Fix: migration `0081_erasure_ledger_rls.sql` (made with `pnpm db:generate --custom`; the snapshot carries no schema change). It turns row security on and adds one policy, `erasure_ledger_runner`, for `folio_erasure` only, the one role with rights on the table (SELECT, INSERT, UPDATE, no DELETE). The policy covers all rows: the runner reads every open entry with no workspace set in its transaction (`run(null, …)` in `platform/erasure.ts`), and the other tables' erasure policies query the ledger as this role. The owner role does not force row security, so migrations and admin reads are unchanged. Changed expectation: the database test counts 82 migrations.

| Command | Result |
|---|---|
| `node --test apps/api/tests/security.test.mjs` (with the erasure tests) | row security subtest passes |
| `node --test apps/api/tests/erasure.test.mjs erasure-runner.test.mjs` | pass |
| `node --test apps/api/tests/erasure-browser.test.mjs` | 7 of 7 run alone; one page load timed out when it ran beside the other suites |
| `node --test packages/database/tests/*.test.mjs` | pass run alone (`foundation`: 82 migrations, erasure rights); `migrate.js` failed without output once under the same load |
| `pnpm lint`, `pnpm typecheck` | pass |

Not verified: the full suite. The API build under test held uncommitted work by the owner and by the M22-C01 session.

Manual test: run `pnpm db:migrate`. Expected: `select relrowsecurity from pg_class where relname = 'erasure_ledger'` returns true, and an erasure still runs to the end (TC-PLT-012).

### 2026-12-24 · M22-C01, security review of the post-MVP boundaries (D202)

Baseline: 0848022, and c048b76 for the erasure ledger. Scope: threat model §3f to §3p and §3r. Four read-only reviewers read the code of each boundary; every finding was checked in the code before a fix. No path from one workspace to another was found. 14 findings fixed (list in D202), four wait for the owner (readiness items 27 to 30; 27 is High). Migration: 0082 makes delivery IDs unique per connection; no table, column or row is dropped.

| Command | Result |
|---|---|
| Full suite (API, browser, workspace), two at a time | 1625 of 1664 pass, 1 skipped, **38 fail**: see below |
| Every failing suite again, alone, after the corrections | pass |
| Database tests | 6/6 |
| `pnpm lint`, `typecheck`, `architecture:check`, `api:check`, `docs:check` | pass |
| `pnpm api:diff 0848022` | no breaking change |
| `pnpm audit` | none high or critical, 5 moderate |
| Eleven deliberate breaks of the built code | all caught |
| Both Caddyfiles in a real Caddy | page requests other than GET and HEAD, or with a body, are refused; a forged `X-Forwarded-For` is replaced; no quote address in the log |

**The 38 failures.** The full suite was not run again after these corrections.

| Suite | Cause | Now |
|---|---|---|
| `integrations-health`, `acquisition-processing` | This chore: a check against copied webhook requests also dropped real deliveries with equal content in the same second | Check removed; the small risk is recorded in D202 |
| `billing-page-browser` | This chore: fewer seats than active members is now refused | Test expectation changed, see below |
| `communication-composer-browser` | Older bug: after a field button in the template dialog, fast typing pressed the button again | Fixed in `templates.tsx` |
| `deal-moves-browser` | Older: the test counted events that came with M20 | The test now names each event |
| `reports-browser` | The test got a port that Chromium blocks | Passes alone, unchanged |
| `automation-browser`, one case of `public-api` (connection reset) | Only in the full run; cause not established | Pass alone, unchanged |
| `data-transfer-commit` | Under load a second import waits more than 5 seconds and fails (D202, accepted for now, item 3) | Passes alone, **not fixed** |

Existing expectations changed, for the owner to check: checkout with 1 seat for 4 members, and with 2 for 3 members, is refused; the deal test lists the six events; the database test expects one more migration.

Seen in Chromium at 390 px: the message for too few seats.

Not verified: a release stack rebuilt and started; the release compose file with real values; real mailboxes, Stripe and other providers; an attack on a running host. The builds under test contained the owner's uncommitted changes to `platform/queues.ts` and `platform/runtime.ts`.

Manual test:
1. Run `pnpm db:migrate`, build and start. Share a lead with a Rep for viewing only and open its task as that Rep. Expected: changing the task is refused.
2. As Owner of a workspace with 3 members, choose a plan with 2 seats. Expected: "This workspace has 3 active members."
3. In My mailbox, make a new template, click `contact.firstName` and type at once. Expected: the text follows the field, which stands there once.

### 2026-12-24 · Worker stop and browser test timing; full suite again

Baseline: a851ea8. Commits: 0df0f1b (browser tests wait for focus and motion), aaa6b63 (a queue that Redis does not say goodbye to is cut after one second). No migration, no API change.

| Command | Result |
|---|---|
| `pnpm build`, `lint`, `typecheck`, `architecture:check` | pass |
| Full suite: database, then API, browser and workspace files three at a time, then `resilience` alone | 1656 of 1660 pass, 1 skipped, **3 fail** (two faults; one is counted with its parent test) |
| `data-transfer-commit` again, alone | 15/15 |
| `mail` again, alone | 5/5 |

- `data-transfer-commit` (AC-DAT-009): a second import at the same time ended `FAILED` under load. Consistent with D202, accepted for now, item 3. **Not fixed.**
- `mail` (AC-PLT-024): the worker had not exited within the test's 15 seconds. Alone, all its starts together took 11 seconds, so load is the likely cause; not proven.
- `resilience` also failed once beside two browser groups: its random work tried no deal move in 20 seconds. It passed alone twice.

Not verified: a full run without failures.

### 2026-12-24 · Imports wait for each other (closes D202, accepted for now, item 3)

Baseline: 3c2d6df. An import that waited more than 5 seconds for another one of its workspace failed as `INTERRUPTED`. It now goes on waiting, as BR-DAT-003 says. Any other lock that is not granted still stops the import, which can be resumed. No migration, no API change.

| Command | Result |
|---|---|
| New test in `data-transfer-commit` with the fix switched off | fails: `FAILED` instead of `COMMITTING` |
| All six `data-transfer` suites, three at a time | 73/73 |
| `pnpm build`, `lint`, `typecheck`, `architecture:check` | pass |

Performance: a waiting import holds one database connection and one of the worker's five job slots, as before, but now until its turn comes.

Not verified: the full suite after this change; many imports of one workspace at once (M22-C02).

Manual test: start two large imports in one workspace, one right after the other. Expected: both complete, and neither has to be resumed.

### 2026-12-24 · Full suite after the import fix

Baseline: 6a2adb1, rebuilt without cache. No code changed.

| Command | Result |
|---|---|
| Full suite: database, then API, browser and workspace files three at a time, then `resilience` alone | 1641 of 1643 pass, 1 skipped, **1 fail** |
| `quote-documents` again, alone | 20/20 |

- `data-transfer-commit` and `mail`, which failed in the run before, pass in the full run.
- `quote-documents` (TC-SOP-004) failed at its first request, "fetch failed", before its server answered anything, so its other 18 tests did not run. Likely cause: a random port that `fetch` refuses, as with `reports-browser` before. This computer gives out ports 1024 to 15000, which include such ports. Not proven: the run did not record the port.

Not verified: a full run without failures.

### 2026-12-24 · Test servers avoid refused ports; full suite without failures

Baseline: 13f996b. Commit: d907156, tests only. `free-port.mjs` passes over the 19 ports above 1023 that `fetch` and browsers refuse; every test server reached over HTTP uses it. A test compares the list with what `fetch` refuses.

| Command | Result |
|---|---|
| Full suite: database, then API, browser and workspace files three at a time, then `resilience` alone | **1662 of 1663 pass, 0 fail**, 1 skipped (a symbolic link needs privileges on Windows) |
| `pnpm lint` | pass |

Not verified: `pnpm test` as one command, where `resilience` runs beside other files and can fail when its random work gets too little time (seen once today).

### 2026-12-24 · Private mail rule (D203, closes D202's High finding)

Baseline: da333ba. A personal mailbox matches only what its owner can see, and an existing conversation is never linked by itself; matching people are suggested in the conversation. The security review named received mail; a new email sent from a personal mailbox had the same fault and is fixed too. No migration.

| Command | Result |
|---|---|
| All 13 `communication` suites, after the change and before the tests were adapted | 153 of 158; the 3 failing cases expected the old rule |
| `communication-inbound`, `-conversations`, `-sending`, `-inbox-browser` after it | 52/52 |
| All 13 `communication` suites and `automation` at the end | 178/178 |
| Each half of the rule switched off in the built code | its test fails (AC-COM-033, AC-COM-034) |
| Full suite on 8cf509e: database, then API, browser and workspace files three at a time, then `resilience` alone | 1666 of 1667 pass, 0 fail, 1 skipped (a symbolic link needs privileges on Windows) |
| `pnpm build`, `lint`, `typecheck`, `architecture:check`, `api:check` | pass |
| `pnpm api:diff da333ba` | no breaking change: one new response field |

Existing expectations changed, for the owner to check: three cases let a Rep's mailbox match records the Rep could not see. They now use records the Rep sees when the mail arrives.

Seen in Chromium at 1440 and 390 px: the suggestion with its note.

Not verified: real mailboxes; the suggestion with a screen reader.

Manual test: as a Rep with a connected mailbox, receive mail from an address that only a colleague's contact has. Expected: it does not appear in Folio. Make your own contact with the address of someone copied into a stored conversation. Expected: the conversation offers it under "Same email address" and links it only when you press Link.

### 2026-12-24 · M22-C02 Load and soak tests (D204)

Baseline: 98b814b. Migration 0083 (one new index, additive). No API change. Laptop: i5-8265U, 4 cores, 15.8 GB, with the database, Redis, API, worker and the test's own requests on the same machine. Times are p95.

| Measured | Result | Target |
|---|---|---|
| 17 requests of the MVP, one person | all met; lists 59 to 103 ms, moving a deal 69 ms, conversion 117 ms, sign-in 100 ms | met |
| 100 people, a request every 10, 5 and 2 s each | 89, 87, 101 ms; 0 failures | met |
| 200 people, a request every 2 s each | 1,376 ms, waiting for database connections; 0 failures | beyond the target load |
| Conversation lists and filters, 100,000 conversations | before 0.6 to 1.0 s; now 43 to 191 ms | 200 ms, met |
| Header search with 200,000 emails | 0.38 to 0.62 s | 300 ms, **missed** (readiness item 32) |
| Search, dashboard, reports, custom fields | search up to 281 ms, dashboard 66 ms, stage duration over a year 265 ms, custom fields 190 ms | met |
| Notifications, automation, quotes | event to notification 1.1 s; 3 steps 1.1 s; 100 leads at once 7 to 8 s; PDF of 50 lines 4.0 s first, then 1.2 s; shared quote 44 ms | met |
| Import of 10,000 rows: check, commit | 242 to 281 s, 284 to 292 s | 60 s, 180 s, **missed** (item 31) |
| Six imports of one workspace at once | event to notification: before over 60 s; now 3.4 s | |
| Soak, 1 hour | 89,160 requests, 0 failed; p95 90 ms, p99 119 ms; API 491 to 494 MB, worker 195 to 198 MB, no growth | met |

The first soak was stopped after 37 minutes because the computer ran out of free memory; Folio's own memory was flat. The hour above is the second run, with less audit data.

**Fault found by the full suite.** In the rule builder, a list opened right after adding a step closed again, because focus moved to the new step 50 ms later. Focus now moves as the menu closes. The fault is older than this chore.

**Second fault found by it.** A public request with a too large body sometimes got a broken connection instead of 413, because the server closed it with the body half read. It now drops up to 1 MiB of the rest, for at most 2 seconds, before it answers. Also older than this chore. On the old code the existing test failed again, so the new test's own check was not seen failing by itself.

Commits: 129aaec (JIT, index), 0bc44b2 (imports), 26554d6 (large bodies), 736c2b3 (rule builder), 858eb52 and f2fb98a (tests, benchmarks).

| Command | Result |
|---|---|
| Full suite: database, then API, browser and workspace files three at a time, then `resilience` alone | 1677 of 1678 pass, 0 fail, 1 skipped (a symbolic link needs privileges on Windows), on f2fb98a |
| Full suite before the rule builder's fix | 16 failures: `automation-browser` (the fault above), `data-transfer-import-browser` (the test read a name before it had loaded; it now waits) and the count of migrations, now 84 |
| Full suite before the fix for large bodies | 1 failing case, in `public-api` |
| After it: `public-api` three times; 13 other suites with public endpoints | 15/15 each time; 207/207 |
| `pnpm build`, `lint`, `typecheck`, `architecture:check`, `api:check`, `docs:check` | pass |

Existing expectations changed, for the owner to check: BR-DAT-003's test now expects a second import to step aside and ask again, instead of waiting in place.

Not verified: a real server; real Gmail, Outlook or Stripe; memory over days; a soak with email, quotes and imports; `pnpm test` as one command.

Manual test: Settings, Automation, New rule: add the step "Add a tag" and open its list at once. Expected: the list stays open. Start two large imports in one workspace. Expected: the second begins when the first is done, and notifications still arrive within seconds. Send 2 MB of JSON to a web form's address. Expected: 413, not a broken connection.

### 2026-12-24 · Platform admin: specification and task list (D205)

Documents only; no application code, migration or infrastructure change. Accepted by the owner the same day, with every recommended answer.

Written: [specification](modules/operator-console/specification.md), [screens](modules/operator-console/screens.md), [criteria](modules/operator-console/acceptance-criteria.md) (26 requirements, 44 rules, 110 criteria, 20 test cases), threats TM-204 to TM-217, milestone M34 with 20 chores. Linked: scope CAP-037, module registry, charter, traceability matrix, readiness item 33. `scripts/check-docs.mjs` now also checks this module.

| Check | Result |
|---|---|
| Source | Every page of the prototype in `design/mockups/platform-admin`, read in code |
| `pnpm docs:check` | pass |

Not verified: Stripe's behaviour for pause, planned downgrade and retry, to be tried in test mode before M34-C08; measured speed of the lists. Not drawn yet: the CRM's side (question O10).

### 2026-12-24 · M34 phase 1: checklists before coding

| Implementation | Security | QA |
|---|---|---|
| Contract first, then migration, API, UI | Own port, cookies, database role; nothing of the console on the public port | Each criterion AC-OPS-001 to 044 has a named test |
| One guard for every operation; it refuses one without a stated permission | Role and status read again for each request | Every operation with every role, taken from the contract |
| Log entry in the transaction of the change | No secret in log, answer or error; the database refuses customer records | Wrong caller, used link, used code, two at once |
| Lists: search, filters, sort, pages, CSV on the server | Code sealed, used once; lock after failures | Loading, empty, error, denied, not found; keyboard; 390 to 1440 px |
| Suspension through the owning module's public call | Reason on risky actions, checked on the server | Background work of a suspended business, one test per kind |

### 2026-12-24 · M34-C01 Operator identity (D206)

Baseline: 8aed4e6. Migration 0084: five tables, six built-in roles, grants; additive. New database role `folio_operator`, to be created once on an existing database. 11 new operations, no breaking change. No new dependency.

Built: sign-in with password and code, first set-up, reset, invitation links, sessions, lock, permissions on every operation, operator log with its list, the two server commands. The CRM's CSRF check moved to a shared class; its behaviour is unchanged.

| Command | Result |
|---|---|
| `operator-identity`, `operator-access` | 14/14, 7/7 |
| `foundation`, `architecture`, `purge` | 5/5, 7/7, 10/10 |
| `tenancy`, `health`, `password`, `principal`, `observability`, `registration` | 8/8, 1/1, 2/2, 11/11, 13/13, 4/4 |
| `security`, `platform`, `vault` | 12/12, 6/6, 5/5 |
| `mail` | **4 of 5**; one case fails, see below |
| `pnpm lint`, `typecheck`, `api:check`, `docs:check`, Compose files | pass |
| `pnpm api:diff 8aed4e6` | no breaking change |

**One failing case, closed in M34-C02** (it passes on mains power). `AC-PLT-024`, the worker refusing a wrong production setting, may take 15 seconds; loading the worker alone took 16 on this laptop. The laptop ran on battery with its processor slowed. The time is the same with and without the new module (16.0 and 16.1 s against 15.1 and 16.2 s), so this chore did not cause it. The limit was not changed; the case must be run again on mains power. A similar case in `vault`, with 20 seconds, failed once beside other suites and passes alone.

Not verified: a real authenticator app, a real email provider, the role on a real server.

Manual test: set `OPERATOR_DB_PASSWORD`, run the command `invite-first` with a name and email. Expected: one link, and a refusal when run again after it was used. Ask for `/api/v1/operator/me` on the CRM's port. Expected: 404.

### 2026-12-24 · M34-C02 The platform admin's web app (D207)

Baseline: 77841f9. Migration 0085: extension `pg_trgm` and four indexes on the operator log; additive. 7 new operations. New dependency `qrcode.react` 4.2.0.

Built: `apps/admin` with sign-in, code set-up, reset, invitation, expired session, shell, page search, shortcuts, table with filters, columns, pages and CSV, confirmation dialog, every screen state, audit log with details, My account. On the server: own profile, password, preferences and sessions; audit export and filter choices.

| Command | Result |
|---|---|
| `operator-account`, `operator-access`, `operator-identity`, `operator-console-browser` | 7/7, 7/7, 14/14, 10/10 |
| `architecture`, `workspace`, `foundation`, `pool` | 7/7, 6/6, 5/5, 2/2 |
| Seven `data-transfer` suites | 74/74 |
| `platform`, `purge`, `proxy-operator`, `public-compat` | 6/6, 10/10, 5/5, 3/3 |
| `mail`, `vault`, each alone, on mains power | 5/5, 5/5; this closes the failing case of M34-C01 |
| `pnpm build`, `lint`, `typecheck`, `api:check`, `docs:check` | pass |
| `pnpm audit --audit-level high` | no high finding; 5 moderate |
| `pnpm api:diff 77841f9` | **breaking** for `GET /api/v1/operator/audit` only: pages instead of a cursor. That operation was one commit old, never pushed, and had no client |

| Operator log with 1,000,000 entries, laptop on mains power | p95 | Target |
|---|---|---|
| Pages, sorting, filters, dates | 15 to 29 ms | 300 ms |
| Search for a rare name, an ID, an address | 87, 27, 54 ms (before the indexes 2.3 s, 3.1 s, 0.8 s) | 300 ms |
| Export of 10,000 rows (one run each) | 0.2 to 0.3 s | none |

**Faults found by the browser tests and fixed.** Ending a session was refused, because the request had no content type. A form sent before the scripts had loaded would have put the password in the address. The phone menu lost the focus on opening with reduced motion, and on closing. Long names were cut off on a phone.

**Existing tests changed**, for the owner to check: the log's list test uses pages; the count of migrations is 86; the API start test sets `ADMIN_ORIGIN`, which C01 made necessary in production; the CSV test's import path.

Looked at in Chromium: every screen and state at 390, 768, 1024 and 1440 px, against the prototype.

Not verified: a real phone or authenticator app; Firefox and Safari; a screen reader; the container image build; a real server. The notice choices are saved, but nothing sends those emails until C07. The full suite runs at the end of phase 1.

Manual test: README, "Platform admin". Open the printed link, choose a password, scan the code. Expected: Audit Logs opens and shows what you just did. Filter by result, reload: the filter stays. Export: the file holds the filtered rows. My profile: change your name, end another session.

### 2026-12-24 · Handoff after M34-C02

**State.** Everything is committed on `dev`; nothing is pushed. No program of the session is left running.

| | |
|---|---|
| **Order from the owner** | "draw the customer-side screens, then build phase 1": M34-C01 to C07, local commits, no push |
| **Next** | M34-C03, administrators and roles: AC-OPS-019 to 024, BR-OPS-007, 011, 012, [screens](modules/operator-console/screens.md) "Administrators & Roles". Then C06 |
| **Waits for the owner** | Approval of the customer-side drawings (`design/mockups`, commit 8aed4e6), for C04; C05 and C07 follow it |
| **At the end of the phase** | Full suite, walk-through on desktop and phone, `code-quality-review` and `security-assessment` |

What C03 finds ready:

- **Server:** `list.ts` (count, pages), `audit.ts` as the model of a list with export, `log.ts` (add each new action and resource to its lists), `sign-in.ts`, `super-admin.ts` (invitations), `@Requires` on every operation.
- **Web:** `components/table`, `ConfirmDialog` (reason, category, typed name), `Menu`, `Drawer`, `lib/form.ts`; a page is added to `features/shell/navigation.ts` with its permission.
- **Tests:** `operator-stack.mjs` (`{ web: true }` serves the app). `operator-access` tries every operation with every role by itself, and its list `rights` names every database right.

Watch for:

- The contract check compares the order of parameters and `additionalProperties`; a new input class goes into the list in `app.ts`.
- Rebuild `apps/admin` before its browser tests; they run the build.
- The audit list is built, so C03 only adds what AC-OPS-024 still asks for.
- The local database does not have migrations 0084 and 0085 yet. `.env` lacks `ERASURE_DB_PASSWORD` and `OPERATOR_DB_PASSWORD`; the roles come first (README, Troubleshooting).
- Lock after 8 failures is a proposal (`[OPEN]`, D206 item 6).

### 2026-12-25 · M34-C03 Administrators and roles (D208)

Baseline: 79f9b9d. No migration, no new dependency. 17 new operations. New setting `OPERATOR_EMAIL_DOMAINS`.

Built: administrators with invitation, change of role, suspension, restoring, unlocking, reset of the code, export; everyone's sessions; roles with permission table and editor; the emails for an invitation and a reset code. The audit log now also filters by the new actions and by roles.

| Command | Result |
|---|---|
| `operator-administrators`, `operator-access`, `operator-account`, `operator-identity` | 15/15, 7/7, 7/7, 14/14 |
| `operator-administrators-browser`, `operator-console-browser` | 8/8, 10/10 |
| `architecture`, `workspace`, `foundation`, `public-compat` | 7/7, 6/6, 5/5, 3/3 |
| `mail`, `purge`, `security`, `proxy-operator`, `health` | 5/5, 10/10, 12/12, 5/5, 1/1 |
| `pnpm build`, `lint`, `typecheck`, `architecture:check`, `api:lint`, `api:check`, `docs:check` | pass |
| `pnpm audit --audit-level high` | no high finding; 5 moderate, as before |
| `pnpm api:diff 79f9b9d` | no breaking change |

**Faults found by the tests and fixed.** Every role showed 0 administrators. A choice in a row's menu would also have opened the row. Closing a dialog lost the keyboard focus, in the whole app. On a phone, long permission names ran over the ticks.

**Existing tests changed**, for the owner to check: two cases of `operator-console-browser` land on "Administrators & Roles", which now comes first in the menu. The refusal case of `operator-access` expected refusals for one role only; it now compares the exact refusals of every role.

**For the owner to confirm** (D208): a locked Super Admin does not count as the second one; only a Super Admin unlocks; a change of role asks for a reason.

Looked at in Chromium against the prototype: list, roles, sessions, administrator, role editor and dialogs, at 1440 px and partly at 390 px; the automated check for sideways overflow ran at 390, 768, 1024 and 1440 px.

Not verified: a real email provider; Firefox and Safari; a screen reader; a real server. Swagger was checked through the generated document, not opened by hand. The full suite runs at the end of phase 1.

Manual test: README, "Platform admin", then Administrators & Roles. Invite a colleague. Expected: an email in Mailpit, and "Invited" in the list. Suspend them after they signed in. Expected: a reason is asked for, and their window asks them to sign in again. Open your own account there. Expected: no way to change your role.

### 2026-12-25 · Handoff after M34-C03

**State.** Everything is committed on `dev`; nothing is pushed.

| | |
|---|---|
| **Order from the owner** | "draw the customer-side screens, then build phase 1": M34-C01 to C07, local commits, no push |
| **Next** | M34-C06, system health, incidents, jobs, webhook logs: AC-OPS-036 to 041, BR-OPS-035 to 038 |
| **Waits for the owner** | Approval of the customer-side drawings (`design/mockups`, commit 8aed4e6), for C04; C05 and C07 follow it |
| **At the end of the phase** | Full suite, walk-through on desktop and phone, `code-quality-review` and `security-assessment` |

Ready to reuse: `requests.ts` (queries, CSV answer), `administration.ts` (one change at a time), `Metrics`, `Person`, `LinkTabs` with counts, `ConfirmDialog` with its own label for the reason, `RecentActions`.

Watch for: the points of the handoff after C02 still hold. A page placed first in the menu becomes the first page after sign-in, and browser tests expect it.

### 2026-12-25 · M34-C06 System health, jobs and webhook logs (D209)

Baseline: bb1b4d5. Migration 0086. No new dependency, no new setting. 14 new operations.

Built: measured health with availability, response times and incidents; background jobs with retry and cancel; incoming webhooks with replay and CSV.

| Command | Result |
|---|---|
| `operator-health`, `operator-operations`, `operator-operations-browser`, `operator-console-browser` | 17/17, 19/19, 12/12, 10/10 |
| `operator-access`, `operator-account`, `operator-identity`, `operator-administrators`, its browser suite | 7/7, 7/7, 14/14, 15/15, 8/8 |
| Modules whose jobs can be cancelled: sending, automation, exports, imports, reassignment, reminders | pass |
| `inbound`, `events`, `foundation`, `architecture`, `workspace`, `security`, `observability`, `public-compat` | pass |
| `resilience` | 6/6 alone; see below |
| `pnpm build`, `lint`, `typecheck`, `architecture:check`, `api:lint`, `api:check`, `docs:check` | pass |
| `pnpm audit --audit-level high` | no high finding; 5 moderate, as before |
| `pnpm api:diff bb1b4d5` | no breaking change |

After most of these suites ran, only the health monitor's stop limit changed. The console's health, operations and browser suites, `resilience`, build, lint and types ran again after it.

**Open fault, older than this chore.** A worker told to stop while Redis does not answer sometimes never ends, so the last case of `resilience` fails now and then. In a reproduction the baseline got stuck in 3 of 4 rounds, this version in 2 of 3. The open sockets are queue connections made just before Redis stopped answering. The test is unchanged; the fix is a task of its own.

**`resilience` needs the computer to itself.** Next to two other suites, two of its load cases failed as well; alone they passed.

**Existing tests changed**, for the owner to check: two cases of `operator-console-browser` now land on System Health, the new first page. `foundation` counts the new migration and tables.

**Differences from the prototype** (D209): no outgoing webhooks, HTTP codes or headers, because Folio has none; no status link in the header until C07.

**For the owner to confirm** (D209): the thresholds, how long measurements are kept, and which jobs cannot be cancelled.

Looked at in Chromium against the prototype at 390, 768, 1024 and 1440 px, with empty and error states.

Not verified: a real email provider and public web address; 90 days of real measurements; Firefox and Safari; a screen reader; a real server. Swagger was checked through the generated document, not opened by hand. The full suite runs at the end of phase 1.

Manual test: README, "Platform admin"; run `pnpm db:migrate` first.

| Step | Expected |
|---|---|
| Open System Health a few minutes after the start | States for the API, database, Redis and workers; "unknown" for the web app on a local address |
| Stop the worker, wait two rounds (10 minutes) | Workers are down and an incident is open; it closes after the worker is back |
| Background Jobs: cancel a delayed reminder | A reason is asked for; the job shows as cancelled and the reminder is not sent |
| Webhook Logs: open a delivery, replay it | A new delivery that names the first; no lead is made twice |

### 2026-12-25 · Handoff after M34-C06

**State.** Everything is committed on `dev`; nothing is pushed.

| | |
|---|---|
| **Order from the owner** | "draw the customer-side screens, then build phase 1": M34-C01 to C07, local commits, no push |
| **Next** | M34-C04, businesses: AC-OPS-025 to 031. **Waits for the owner's approval** of the customer-side drawings (`design/mockups`, commit 8aed4e6). C05 and C07 follow it |
| **Can be done meanwhile** | The worker that does not end while Redis is silent (entry above) |
| **At the end of the phase** | Full suite, walk-through on desktop and phone, `code-quality-review` and `security-assessment` |

Ready to reuse: `LineChart`, `Timeline`, `RefreshFailure`, `FieldOutline`, `Titled`; `workspaceNames` and `workspacesNamed` of Tenancy for lists that show a business.

Watch for: a job handler can be cancelled only if it has `cancel`, which ends the owner's own record. The Overview (C07) becomes the first page and moves the expectation in the browser tests again. A local database needs migrations 0084 to 0086 and `.env` the two passwords `ERASURE_DB_PASSWORD` and `OPERATOR_DB_PASSWORD`.

### 2026-12-25 · M34-C04 Businesses and suspension (D210)

Baseline: b5f4c7e. Migration 0087. No new dependency. New optional setting `SUPPORT_EMAIL`. 12 new operations.

Built: list of businesses with figures, filters and CSV; a business with seven tabs; daily statistics; suspend and reactivate; the suspended page in the CRM with the Owner's way to billing, exports and erasure.

| Command | Result |
|---|---|
| `operator-businesses`, `operator-businesses-browser`, `workspace-suspended-browser` | 14/14, 7/7, 6/6 |
| Console: access, account, identity, administrators, health, operations; browser: administrators, console, operations | 7/7, 7/7, 14/14, 15/15, 17/17, 19/19; 8/8, 10/10, 12/12 |
| Work that waits or is refused: `api-keys`, `acquisition-forms`, `communication-sending`, `communication-inbound`, `automation-schedules`, `reminder-delivery`, `data-transfer-commit`, `teams-invitations` | pass |
| 24 more suites of tenancy, billing, deals, erasure, exports, public API, signals and shell | pass; `shell-browser` failed 2 cases of its user menu beside two other suites and passed 18/18 in a rerun |
| `foundation`, `architecture`, `workspace`, `public-compat`, `security` | pass |
| `pnpm build`, `lint`, `typecheck`, `architecture:check`, `api:lint`, `api:check`, `docs:check` | pass |
| `pnpm audit --audit-level high` | no high finding; 5 moderate, as before |
| `pnpm api:diff b5f4c7e` | 2 reports, both the new value `workspace_suspended` of a reminder's `cancelReason` in answers. Intended; our own client knows it |
| 10,000 businesses | 200 to 350 ms for the list and for the figures |

**Faults found by the tests and fixed.** An Owner of a suspended workspace could not export deals. Two quick changes to a console table lost the first one, in every table since C02. After a conflict, a second try at once met the same conflict. On a phone, the exports page could scroll sideways, and the open tab could be out of view.

**Existing tests changed**, for the owner to check: `operator-console-browser` lands on Businesses, the new first page; `foundation` counts the new migration and table; `operator-access` knows the new rights; `tenancy-permissions` counts one more route. Cases for suspended workspaces were added to `api-keys`, `acquisition-forms`, `teams-invitations` and the suites of waiting work.

**Differences from the prototype** (D210): no MRR, invoices, add-ons, coupons, modules, support access or links to user pages yet; no count of workspaces. The usage warning starts at 80 %, as specified, not at 85 %.

**For the owner to confirm** (D210): what an API key and a form answer, that late emails are marked as failed, that a daily rule lets missed days pass, what continues during a suspension, and 400 days of statistics.

Looked at in Chromium against the prototype and the approved drawing at 390, 768, 1024 and 1440 px, with empty and error states.

Not verified: a real email provider; Stripe in live use during a suspension; Firefox and Safari; a screen reader; a real server. Swagger was checked through the generated document, not opened by hand. The full suite runs at the end of phase 1.

Manual test: README, "Platform admin"; run `pnpm db:migrate` first; sign in as Super Admin.

| Step | Expected |
|---|---|
| Businesses, open one, "Suspend business" with a reason, a note and its name | A banner on every tab |
| In the CRM, a member of it clicks anything | "… is suspended", without the note; their other workspaces open |
| Its Owner opens the same page | Billing, export and erasure can be reached, nothing else |
| Reactivate it | The CRM opens again within a minute without signing in |

### 2026-12-25 · Handoff after M34-C04

**State.** Everything is committed on `dev`; nothing is pushed.

| | |
|---|---|
| **Order from the owner** | M34-C01 to C07, local commits, no push |
| **Next** | M34-C05, users: AC-OPS-032 to 035, BR-OPS-017 and 018 |
| **Then** | C07, overview and operator notifications, with the two suspension events |
| **At the end of the phase** | Full suite, walk-through on desktop and phone, `code-quality-review` and `security-assessment` |

Ready to reuse: the pattern of read-only views for the console role; `useBusinessActions` (menu, dialog and conflict); `isMissing`, `UsageBar`, `PageHeader` with `meta`; `suspend` and `reactivate` of the test stack.

Watch for: a route that must stay open during a suspension needs `WorksWhileSuspended`, and its service must pass `actor.whileSuspended` on when it reads the caller again. A local database needs migrations 0084 to 0087. `resilience` needs the computer to itself.

### 2026-12-25 · M34-C05 Users (D211)

Baseline: e29495e. Migration 0088. No new dependency or setting. 14 new operations.

Built: list of users with figures, filters and CSV; a user with five tabs; disable, enable, unlock, end one or all sessions, send the verification link again. In the CRM: a lock after 8 wrong passwords, disabled accounts, address and device of sessions, security events. Members of a business now show their user status and lead to the user.

| Command | Result |
|---|---|
| `operator-users`, `operator-users-browser` | 12/12, 8/8 |
| Console: access, identity, administrators, health, operations, businesses; browser: administrators, console, operations, businesses | 7/7, 14/14, 15/15, 17/17, 19/19, 14/14; 8/8, 10/10, 12/12, 7/7 |
| Sign-in and sessions: `registration`, `auth-ui-browser`, `session-loading-browser`, `signals`, `signals-browser`, `teams-invitations`, `integrations-oauth`, `security`, `purge` | pass |
| 20 more suites of tenancy, erasure, public API, notifications, shell and platform | pass |
| `foundation`, `architecture`, `workspace` | pass |
| `pnpm build`, `lint`, `typecheck`, `architecture:check`, `api:lint`, `api:check`, `docs:check` | pass |
| `pnpm audit --audit-level high` | no high finding; 5 moderate, as before |
| `pnpm api:diff e29495e` | no breaking change |
| 10,000 users | 17 to 61 ms for lists, search and figures |

**Fault found and fixed.** A live stream checked its session only every 5 minutes, so an ended session could go on receiving signals for longer than the minute of BR-OPS-018. It now checks every 50 seconds.

**Existing tests changed**, for the owner to check: `foundation` counts the new migration and table; `operator-access` knows the new rights and refuses the digests of sessions. None was loosened.

**Differences from the prototype** (D211): no two-step sign-in (M23); the number of businesses instead of their names in the list; security events as a table with address and device instead of a timeline; "Disabled" among the figures.

**For the owner to confirm** (D211): 8 failures, and that a lock leaves open sessions alone. How long security events are kept waits for W10; until then they are kept.

Looked at in Chromium against the prototype at 390, 768, 1024 and 1440 px, with empty, error, locked and disabled states.

Not verified: a real email provider; Firefox and Safari; a screen reader; a real server. Swagger was checked through the generated document, not opened by hand. The full suite runs at the end of phase 1.

Manual test: README, "Platform admin"; run `pnpm db:migrate` first; sign in as Super Admin.

| Step | Expected |
|---|---|
| In the CRM, sign in 8 times with a wrong password, then with the right one | Refused each time with the same message; the user is "Locked" in the console |
| Unlock with a reason, or reset the password by email | Sign-in works |
| Users, open one who is signed in, "Disable user" with a reason | Their next click in the CRM leads to sign-in, which is refused; memberships are still listed |
| Enable them; sign in on two browsers; end one session | Only that browser is signed out |

### 2026-12-25 · Handoff after M34-C05

**State.** Everything is committed on `dev`; nothing is pushed.

| | |
|---|---|
| **Order from the owner** | M34-C01 to C07, local commits, no push |
| **Next** | M34-C07, overview and operator notifications, with the two suspension events. The last chore of phase 1 |
| **At the end of the phase** | Full suite, walk-through on desktop and phone, `code-quality-review` and `security-assessment` |

Ready to reuse: `entryTable` and `entriesOf` for the operator log of one thing; `useUserActions`; `UserStatusBadge`; `recordEvent` of Identity; the figures of `businesses-summary` and `users-summary` for the overview.

Watch for: a test that signs in with wrong passwords 8 times locks the account. Whatever ends or starts a session locks the user row first (`FOR NO KEY UPDATE`). The Overview becomes the first page and moves that expectation in the browser tests. A local database needs migrations 0084 to 0088. `resilience` needs the computer to itself.

### 2026-12-25 · M34-C07 Overview and notices to administrators (D212)

Baseline: d0ca17f. Migration 0089. No new dependency or setting. 6 new operations.

Built: the Overview as first page, with range, comparison, charts that read as tables, what needs attention, CSV; the bell with 7 kinds of notice; the status and the count of dead jobs on every page; search over businesses and users; two suspension events; emails for incidents and the weekly summary.

| Command | Result |
|---|---|
| `operator-overview`, `operator-notices`, `operator-overview-browser` | 16/16, 13/13, 12/12 |
| Console: access, identity, health | 7/7, 14/14, 17/17 |
| Console in the browser: console, operations, businesses, users, administrators | 10/10, 12/12, 7/7, 8/8, 8/8 |
| `foundation`, `erasure-runner`, `workspace-suspended-browser` | 5/5, 9/9, 6/6 |
| `pnpm build`, `lint`, `typecheck`, `architecture:check`, `api:lint`, `api:check`, `docs:check` | pass |
| `pnpm audit --audit-level high` | no high finding |
| `pnpm api:diff d0ca17f` | no breaking change |
| 10,000 businesses, 95 of 100 answers within | Overview 616 ms (30 days), 875 ms (a year); target 1 s. Search 420 ms, status 27 ms, notices 20 ms |

One run of `operator-overview` ended with a failed clean-up while Docker's cache was being cleared; every check in it had passed, and the repeat passed as a whole.

**Existing tests changed**, for the owner to check: `operator-console-browser` and `operator-businesses-browser` start at the Overview; `operator-access` knows the new rights; `foundation` counts the new migration and tables; `erasure-runner` also checks the date of registration. None was loosened.

**Differences from the prototype**: MRR per currency, never added; "Not measured" where nothing was kept; the unpaid sum, tickets and access requests come with their chores.

**For the owner to confirm** (D212): notices kept 90 days; the weekly summary on Mondays at 07:00 UTC.

Looked at in Chromium against the prototype at 390, 768, 1024 and 1440 px, with empty, error and limited-role states.

Not verified: a real email provider; Firefox and Safari; a screen reader; a real server. Swagger was checked through the generated document, not opened by hand.

Manual test: README, "Platform admin"; run `pnpm db:migrate` first; sign in as Super Admin.

| Step | Expected |
|---|---|
| Sign in | The Overview opens; past months of MRR read "Not measured" on a database without history |
| Choose 7 days, then own dates; reload | The figures follow; the address keeps the range |
| Suspend a business; wait a minute | The bell counts one more; the notice opens the business |
| "Mark all as read" | The count is gone, also after a reload |
| Ctrl K, type part of a business or user, Enter | Its page opens |
| Sign in with a role without `billing.view` | No MRR anywhere |

### 2026-12-25 · Handoff after M34-C07

**State.** Everything is committed on `dev`; nothing is pushed. All chores of phase 1 are in review.

| | |
|---|---|
| **Next** | End of phase 1: full suite, walk-through on desktop and phone, `code-quality-review`, `security-assessment` |
| **Then** | The owner's review of phase 1. Phase 2 starts with C08 (plans), which needs prices and the owner's word |

Watch for: a local database needs migrations 0084 to 0089. `.turbo/cache` grows by gigabytes with every build day and can be deleted at any time. `resilience` needs the computer to itself. A test with a simulated clock must wait for each answer before moving the clock on.

### 2026-12-25 · End of phase 1 of the platform admin (M34-C01 to C07)

Baseline: 34e7c9c; reviewed from 8aed4e6. No migration, no new dependency, no change of the API.

| Check | Result |
|---|---|
| Full suite on 34e7c9c, 196 suites | 193 passed. `health` (Docker could not pause a container) and `loading-states-browser` (a 1-second limit under load) passed when repeated alone. `resilience` failed on a real fault, fixed below |
| `resilience`, alone, after the fix | 5 of 5 cases |
| After the fixes: 6 browser suites of the console; `worker-handlers`, `events`, `reminder-delivery`, `erasure-runner`, `health`, `operator-health`, `consumer-connections` | all pass |
| `pnpm lint`, `typecheck`, `architecture:check`, `docs:check`, builds of API, web and admin | pass |

The full suite was not run again after the fixes; the suites above cover what changed.

**Fixed**

| Fault | Fix |
|---|---|
| A worker told to stop while Redis is silent sometimes never ended (older than this phase, noted with M34-C06). BullMQ cuts a connection only once Redis has greeted it | The worker keeps its own sockets and cuts them (`ConsumerConnections`). It hung in 2 of 3 tries before, in none of 6 after. New test `consumer-connections` needs no Docker |
| An impossible day in the Overview's address (31 February) was sent to the server | It becomes the last 30 days, as other nonsense does |

**Code review.** Verdict: approve with comments. No blocker or major finding open. Minor, not changed:

| Where | What |
|---|---|
| `components/table/view.ts` | "Last 7 days" in a list covers 8 calendar days, on the Overview 7 |
| Audit pages | Actions read "Operator: …" where the site otherwise says administrator |
| `notices.ts` | An incident still open after 90 days is told again, because its notice was deleted |
| `subscription-statistics.ts` | Without any plan the figures read "Not measured" instead of 0 |

**Security assessment.** Method: reading the code from entry point to database, one experiment, the existing tests. All 81 operations name what they need, and the guard refuses one that does not.

| ID | Severity | Finding | State |
|---|---|---|---|
| SEC-1 | Medium, once deployed | The admin site passes `X-Forwarded-For` on as it comes (shown by an experiment). Not listed in `TRUSTED_PROXIES`, all administrators share one address and one sign-in limit; listed but reached directly, a visitor chooses the address | Not deployed anywhere. Rules in [deployment §4.1](architecture/deployment.md#41-operator-console); to be applied when the site joins a release stack |
| SEC-2 | Low | Whoever knows an administrator's email can lock the account with 8 wrong passwords, by design (BR-OPS-002). A server command lets a Super Admin back in | Limit the networks at the proxy until M34-C18 |

Decided by the owner afterwards (D213): only a Super Admin suspends a Super Admin, changes their role or resets their code.

Not examined: a real server, proxy and email provider; load on the sign-in; a penetration test. Read in part: the generated API types, styles, and some list pages. This is no statement that the console is secure.

**Walk-through.** 21 screens at 390 px and 12 at 1440 px, from the screenshots that the browser suites take in Chromium: no overflow, nothing cut off. Not verified: Firefox, Safari, a screen reader.

### 2026-12-25 · Handoff after phase 1

**State.** Everything is committed on `dev`; nothing is pushed. M34-C01 to C07 are in review.

| | |
|---|---|
| **Next** | The owner's review of phase 1, with the points to confirm in D209 to D212 |
| **Then** | Phase 2 starts with M34-C08 (plans). It needs prices and the owner's word |

Watch for: a local database needs migrations 0084 to 0089. `resilience` needs the computer to itself.

### 2026-12-25 · Only a Super Admin acts against a Super Admin (D213, M34-C03)

Baseline: ce27299. No migration, no new dependency. The contract changes in descriptions only.

| Check | Result |
|---|---|
| `operator-administrators` | 16 of 16. New: Security Admin and a custom role with every permission are refused on an active and an invited Super Admin, nothing changes, each refusal is logged |
| `operator-administrators-browser` | 8 of 8. The actions are not offered in the list or on the page, and a note says why; seen at 390 and 1440 px |
| `lint`, `typecheck`, `architecture:check`, `api:check`, `docs:check`, build of the admin site | pass |

Changed expectation: a Security Admin who tried to suspend the last Super Admin got 409 `LAST_SUPER_ADMIN` and now gets 403. The 409 is still tested, with a Super Admin as caller.

The gap left open here, giving the role, is closed by D214 below.

### 2026-12-25 · Only a Super Admin gives the role Super Admin (D214, M34-C03)

Baseline: 07f7b1b. No migration, no new dependency. The contract changes in descriptions only.

| Check | Result |
|---|---|
| `operator-administrators` | 16 of 16. New: a custom role with every permission is refused on invitation and change of role, nothing is stored, both are logged; a Super Admin still gives the role |
| `operator-administrators-browser` | 8 of 8. The role is shown with the reason and cannot be chosen |
| `lint`, `typecheck`, `architecture:check`, `api:check`, `docs:check`, build of the admin site | pass |

The full suite was not run again.

### 2026-12-26 · M10-C01 follow-up · Docker environments (D215) · REVIEW

Baseline `0672996`. Owner request for local, staging and production setup and a short guide. R15, deployment §§1–4 and D102 cover this work. The separate Azure staging rehearsal (D49) stays in place.

- Implementation checklist — extend the release initializer, reuse the mail catcher and document one setup per host.
- Security checklist — separate project volumes and generated keys, protect existing files, keep test mail private and require production SMTP.
- QA checklist — render Compose for each environment with disposable settings, check invalid options, existing settings and the original commands.

The release initializer now selects the Compose project, HTTPS and SMTP settings. Existing installations keep their files. A clean clone avoids copying private files and the production smoke command reads only the settings it needs.

**Files.** Added `tests/release-env.test.mjs` to the test command in `package.json`. Changed `infrastructure/release/{init-env.mjs,compose.yaml,compose.local.yaml,README.md}`, `infrastructure/staging/README.md`, `README.md`, `DEPLOY.md` and `docs/{README,decisions,progress,review-log}.md`. No migrations, API, permissions, events, dependencies or tenant access changed.

| Command | Exit and result |
|---|---|
| `node --test tests/release-env.test.mjs` | 1 first, Windows could not find the Compose plugin in the isolated environment. After allowing system paths, 0, 3/3 including actual Compose rendering, SMTP refusal, secret separation and overwrite protection |
| `pnpm.cmd lint` | 1 on the test's environment reads, then 0 with a portable allowlist |
| `pnpm.cmd typecheck` and `pnpm.cmd architecture:check` | 0 each, 11 tasks and 7 tests |
| `pnpm.cmd build` | 1 when the sandbox blocked the admin font download, then 0 with network access, 7 tasks |
| `pnpm.cmd api:check` | 0, existing warnings for ambiguous paths and OAuth response |
| `pnpm.cmd api:diff 0672996` | 0, no changes |
| `node --test --test-name-pattern="API starts|development Swagger" tests/workspace.test.mjs` | 1, both API startups exceeded 30 seconds |
| `node --test --test-name-pattern="API starts" tests/workspace.test.mjs` | 0 on retry, production Swagger routes return 404 |
| `node --test --test-name-pattern="development Swagger" tests/workspace.test.mjs` | 0 on retry, Chromium and JSON contract, unauthenticated 401 and invalid CSRF 403 |
| `git check-ignore infrastructure/release/.env .env .env.infra` | 0, all ignored |
| `pnpm.cmd docs:check` and `git diff --check` | 0 each |

**Manual check.** On separate clean hosts follow the [guide](../README.md#local-staging-and-production). Expect Compose validation to fail on production before filling in SMTP. On local and staging register a fictional account, open Mailpit and verify the link goes to the correct host. Stop with `docker compose down` to keep data.

**Limits.** No runtime performance change expected. The full suite and image scans were outside this setup change. No live stack, SSH tunnel, DNS, certificate issuance, provider delivery, backup or restore drill tested. Owner approval and host configuration remain prerequisites for deployment. Next step is owner review of D215 and a staging rehearsal before M10-C04. Local commits only. The pre-existing untracked `.claude/` stays untouched.

### 2026-12-26 · M34-C01 follow-up · First Super Admin at startup (D216) · REVIEW

Baseline `c87195c`. The owner approved automatic initial setup for development, staging and production. Extend BR-OPS-001 and AC-OPS-001 with the server's first-start invitation. REQ-OPS-001 and REQ-OPS-003, TC-OPS-001 and TC-OPS-004, M34-C01. The existing manual commands keep their behavior. No change to HTTP operations.

- Implementation checklist — read configuration at API startup, lock the built-in role, insert only on an empty console, use the existing invitation worker.
- Security checklist — keep the database role and private portal separate, require an explicit recipient outside local development, keep secrets out of logs, retain password choice and authenticator enrolment.
- QA checklist — disabled and malformed settings, simultaneous starts, audit rollback, one delivered invitation, acceptance and restart, existing accounts and manual replacement.

**Result.** The API calls MOD-OPS through `bootstrapSuperAdmin`. A lock on the built-in role serializes setup. The `folio_operator` transaction checks for any operator, creates one pending invitation and commits its operator log and existing `operator-console.operator-invited.v1` outbox event together. The worker issues the link. A manual replacement advances the version so a delayed initial event identified in the audit entry cannot overwrite it. No migration, new dependency, API operation, grant or public port. One short transaction per configured start.

**Files.** Added `apps/api/src/operator-console/public.ts` and `apps/api/tests/operator-bootstrap.test.mjs`. Changed `apps/api/src/main.ts`, operator console mail, operators, sign-in and super-admin, `packages/config/src/env.ts`, `.env.example`, release Compose and initializer, release and workspace tests, root and release guides, deployment inventory, operator specification and criteria, docs overview, decisions, progress and review log.

| Command | Exit and result |
|---|---|
| `pnpm.cmd exec turbo run build --filter=@folio/api --filter=@folio/worker` | 0, 5 tasks including shared dependencies |
| `node --test --test-concurrency=1 apps/api/tests/operator-bootstrap.test.mjs apps/api/tests/operator-identity.test.mjs apps/api/tests/operator-administrators.test.mjs` | 0, 33/33 with disposable PostgreSQL, Redis and Mailpit. Includes concurrency, rollback, delivery, replacement, roles, 401/403, enrolment, recovery and unchanged passwords |
| `node --test tests/release-env.test.mjs` | 0, 3/3. Private settings reach the API and worker, operator port unpublished |
| `pnpm.cmd lint`, `pnpm.cmd typecheck`, `pnpm.cmd architecture:check` | 0 each, 11 type tasks and 7 boundary tests |
| `pnpm.cmd api:check`, `pnpm.cmd api:diff c87195c` | 0 each, existing path and OAuth warnings, no API changes |
| `node --test --test-name-pattern="API starts\|development Swagger" tests/workspace.test.mjs` | 1 on an occupied port 3004. Isolated the test port, reran with exit 0, 2/2. Production 404, Chromium 401/403 and JSON match |
| `pnpm.cmd docs:check`, `git diff --check` | 0 each |

**Manual test.** Restarted the local API and worker using `node --env-file-if-exists=../../.env dist/main.js` from their app folders in development. Both readiness checks and both sign-in pages returned 200. The admin CSRF endpoint returned 200. Confirmed one invitation with a local admin URL and a second API start on ephemeral ports left it unchanged. To finish, use [Mailpit and Platform Admin](../README.md#first-super-admin), choose a password and enrol an authenticator. The owner's invitation was left unused.

**Limits and next step.** Owner review of D216. No staging or production deployment, external delivery, full suite or frontend rebuild. Release hosts still need the separate private admin site. Automatic approval review rejected the two local commits because this follow-up lacks explicit commit authorization. All files listed above remain uncommitted. Unrelated `.claude/` and the two untracked Next.js-generated app AGENTS files stay outside the change.

**Commit follow-up, 2026-12-26.** The owner explicitly authorized local commits for the implementation and documentation above. D216 remains in review. No push or deployment.

### 2026-12-26 · M34 phase 1 · approved

The owner approved phase 1 of the platform admin (M34-C01 to C07, D206 to D214) and started phase 2. D215 and D216 stay in review.

### 2026-12-26 · M34-C08 · Plans with versions (D217) · REVIEW

Baseline `4d5f17e`. REQ-OPS-010, BR-OPS-019 to 022, AC-OPS-045 to 051. Migration 0090. No new dependency.

**Result.** Plans & Packages in the platform admin: list, comparison, plan page (contents, versions, subscribers), editor with checks, publish, archive, discard. Subscriptions are tied to a version and an interval. Publishing creates the prices in Stripe. In the CRM a plan sold by month and by year is offered as two choices, and "Unlimited" is shown.

**Files.** `packages/database` (schema, 0090, plan file), `packages/contracts`, `apps/api/src/billing`, `apps/api/src/operator-console`, `apps/admin/features/plans` and shared components (leave guard), `apps/web/features/billing`, contract YAML and generated files, tests `operator-plans`, `operator-plans-browser`, `plan-rows`.

| Check | Result |
|---|---|
| `operator-plans` (server, fake Stripe) | 21 of 21. Conflicts, refusals per field, Stripe failure and retry, move of old plans, roles, database grants |
| `operator-plans-browser` (Chromium) | 14 of 14. Wrong input, two editors, leaving unsaved, publish, archive, denied, failure, no sideways overflow at 390, 768, 1024 and 1440 |
| Full suite in two halves | Database 7 of 7. 1,898 other tests: 1,891 passed, 1 skipped (symbolic links on Windows), 6 reported failures in 4 files, explained below |
| The 4 files again | All pass: `operator-console-browser` and `mail` alone; `operator-users` and `observability` with other ports, because a local Folio held 3002 and 3004 |
| `lint`, `typecheck`, `build`, `architecture:check`, `api:check`, `docs:check` | pass |
| `api:diff 4d5f17e` | No breaking changes |

**Test changes.** Fixtures write plans with versions. The search failure text and the ID of a plan choice changed with the screens. `foundation.test.mjs` fails when Compose reads an `OPERATOR_DB_PASSWORD` from `.env`; run it with that variable empty.

**Security.** Only `folio_operator` writes plans; `folio_app` reads them. It can write but not read Stripe's price IDs. Every change needs `plans.manage` or `plans.publish` and is logged in the same transaction. A database trigger keeps published versions unchanged.

**Manual test.** `pnpm db:migrate`, `pnpm billing:plans` (only if there are no plans), `pnpm build`, restart API, worker and admin site. Open Plans & Packages, start a draft of Growth, change the price, save, publish by typing its name. Expect version 2 on offer, version 1 "Superseded" with its subscribers, and entries in Audit Logs.

**Not verified.** A real Stripe account; the local database was not migrated, because the owner's local app was running on it.

**Open.** Real plans and prices; dropping the unused columns of `billing_plans`. Modules in a plan switch nothing off until M34-C12.

**Handoff.** Next proposed: M34-C09, coupons and add-ons, after the owner's review. The editor's Add-ons section comes with it.

### 2026-12-28 · M34-C09 · Coupons and add-ons (D218) · REVIEW

Baseline `e67dc80`. REQ-OPS-013, BR-OPS-026 to 028, AC-OPS-052 to 055. Migration 0091. No new dependency.

**Result.** Platform admin: Coupons & Discounts (list, coupon with its uses, form, disable and enable), add-ons in the plan editor, plan page and comparison, and add-ons, coupon and total on a business. CRM: add-ons and a coupon code when choosing a plan, both on the billing page and in the audit log. MRR counts add-ons and running discounts.

**Files.** `packages/database` (schema, 0091), `packages/contracts`, `apps/api/src/billing`, `apps/api/src/operator-console`, `apps/admin/features/coupons`, `plans`, `businesses`, `overview`, `apps/web/features/billing`, `audit`, `tenancy`, contract YAML and generated files, tests `operator-coupons`, `operator-coupons-browser`, `billing-page-browser`.

| Check | Result |
|---|---|
| `operator-coupons` (server, fake Stripe) | Pass. Field refusals, last use in a race, held uses, wrong roles, tenant isolation, erasure, add-on limits rising and falling, MRR |
| `operator-coupons-browser` (Chromium) | Pass. Wrong input, keyboard, two editors, leaving unsaved, failure, denied; no sideways overflow at 390, 768, 1024 and 1440; screenshots looked at |
| `billing-page-browser` (Chromium, 390 and 1440) | Pass, with a new case: add-ons, refused codes, payment, billing page, audit log |
| Full suite in parallel parts | 1,944 tests: 1,935 passed, 1 skipped (symbolic links on Windows), 8 reported failures in 6 files. The computer slept during the run |
| The 6 files again | All pass: `acquisition-capture-browser`, `deal-moves-browser`, `signals-browser`, `registration`, `reminders-browser`, `workspace` |
| `lint`, `typecheck`, `build`, `architecture:check`, `api:check`, `docs:check`, `audit` (high) | Pass. Audit lists 5 moderate findings |
| `api:diff e67dc80` | Exit 1: 6 times `response-property-enum-value-added` (`ADDON`, a kind of plan change). Accepted as in D159: only the admin site reads it, and it ships in the same release |

**Security.** Only `folio_operator` writes coupons and add-ons. Uses and held add-ons are under row-level security. The CRM learns only how many uses of a coupon are taken, never by whom. Every console change is logged in the same transaction.

**Manual test.** `pnpm db:migrate`, `pnpm build`, restart API, worker, admin site and web. In Plans & Packages add an add-on to a draft and publish it. Create a coupon for that plan. In the CRM, as an Owner without a subscription: Settings → Billing → Choose a plan, tick the add-on, enter the code. Expect both on Stripe's test page, and after payment on the billing page and in the coupon's "Used by".

**Not verified.** A real Stripe account; the owner's local database was not migrated.

**Open.** Changing plan or seats online with add-ons (D218). Money saved per coupon comes with M34-C10.

**Handoff.** Next proposed: M34-C10, invoices, payments, revenue, retry and refund, after the owner's review.

### 2026-12-28 · Public landing page hero concepts · REVIEW

The owner requested an animated landing page independent of the test video and future CRM screen changes. [Compare three hero studies](../design/mockups/landing/index.html) using the same headline, account links and copy. Paper Flow uses a folded plane, Connected Intelligence uses a network and Dimensional Minimalism uses layered folders. Paper Flow is the initial selection for review. The owner has yet to choose a direction.

**Scope and files.** Baseline `cae6d64`. Created `design/mockups/landing/` with `index.html`, `landing.css`, `landing.js`, `preview.test.mjs` and three desktop captures (`paper.png`, `network.png`, `stack.png`). Updated this log. All remain uncommitted. Pre-existing untracked `.claude/`, `apps/admin/AGENTS.md` and `apps/web/AGENTS.md` remain untouched.

**Checks**

- `node --check design/mockups/landing/landing.js` exited 0.
- `node --test design/mockups/landing/preview.test.mjs` exited 0. All nine tests passed in Chromium, including switching at 320, 375, 390, 768, 1024 and 1440 px, replay and reduced motion, dialog keyboard focus and account link targets. Inspected desktop, tablet, phone and intermediate animation captures. Other browsers and screen readers remain unverified.
- `pnpm.cmd docs:check` exited 0 for 110 documents, 302 requirements, 748 criteria and 227 test cases. `git -c safe.directory=C:/Users/hp/Documents/Projects/folio-crm diff --check` exited 0.
- Application lint, typecheck, build, full tests, architecture and API checks, breaking-change comparison, runtime permissions, requests, responses and Swagger were inapplicable. This standalone design study changes no application files, dependencies, module boundaries, migrations, contracts or criteria. D99 entry behavior and M02 identity flows are unchanged.

**Manual review.** Open the HTML file in a browser from this checkout. Select each concept in the footer and use Replay to watch its motion once. With reduced motion enabled the artwork should be still and Replay hidden. Open How it works and FAQ, then press Escape to return focus. Sign in and Get started lead to the existing design mockups.

**Security and performance.** The hero uses local fonts, styles and original SVG artwork. It reads no customer data and makes no API requests. The dark network illustration and large display text are marketing experiments. No product theme or routing decision has been made.

**Next.** Await the owner's concept selection before extending it to the rest of the landing page. Replacing the app entry point would need separate review.

### 2026-12-28 · Combined landing page design · REVIEW

The owner asked to combine the three concepts. The [interactive prototype](../design/mockups/landing/combined.html) connects the paper flight, a four-step sales walkthrough with layered folders and a dark team network. It also includes mobile navigation, FAQs and a closing invitation. There is no test video or dependency on CRM screenshots. Pricing remains undecided and is omitted. Account links open the existing design mockups. The original [concept comparison](../design/mockups/landing/index.html) remains available.

**Files and baseline.** Based on `cae6d64` and the previous uncommitted study. Created `combined.html`, `combined.css`, `combined.js`, shared `artwork.js`, [desktop](../design/mockups/landing/combined-desktop.png) and [phone](../design/mockups/landing/combined-mobile.png) captures in `design/mockups/landing/`. Updated that folder’s `index.html`, `landing.js`, `preview.test.mjs` and this log. The study and log remain uncommitted. Concurrent billing, database, contracts and OpenAPI edits, local agent files and unrelated work are outside this review.

**Checks**

- `node --check design/mockups/landing/artwork.js`, `node --check design/mockups/landing/landing.js` and `node --check design/mockups/landing/combined.js` each exited 0.
- `node --test design/mockups/landing/preview.test.mjs` exited 0. All 13 tests passed across the two previews. Chromium checked replay, scroll triggers, keyboard controls, the menu, folder steps, FAQ, reduced motion and widths 320, 375, 390, 768, 1024 and 1440 px. Visually inspected desktop, tablet and phone captures. No screen reader or other browser testing.
- `pnpm.cmd docs:check` and `git -c safe.directory=C:/Users/hp/Documents/Projects/folio-crm diff --check -- docs/review-log.md` exited 0.
- No app lint, typecheck, build, backend suite, architecture, breaking-change, runtime contract, permission or Swagger checks for this isolated prototype. No app, API, module, migration, dependency or requirement changes are part of the study. The entry route and D99 remain unchanged.

**Manual review.** Open the combined HTML locally. Replay the flight, then use How it works to switch sales steps. The top folder symbol follows the selection. Scroll to Teamwork, expand a question and return to the top. On a phone, open the menu and select a section. Reduced motion leaves still illustrations. The page runs local scripts, uses no customer data and makes no API calls.

**Next.** Owner review of the combined direction before any production integration.

### 2026-12-28 · M02 entry page follow-up · IN_PROGRESS

The owner requested the complete website based on the combined design. D219 proposes revising D99 for the public entry only. In Identity §J and UI/UX §4 the card description would exclude `/`. The traceability matrix still maps R01 registration and sign-in to M02. No change to acceptance criteria or account permissions. Baseline `cae6d64`.

- **Implementation.** Serve the combined design at `/` with real account links, server-rendered content, responsive artwork, keyboard navigation and a scoped loading layout. Change the web entry route, its presentation, the home and registration tests and review records only.
- **Security.** Keep the public page independent of sessions, tenant data, pricing and external media. Preserve the existing CSP and auth flows. No new table, public call, event, dependency or migration.
- **QA.** Verify links with and without JavaScript, mobile and desktop layouts, motion preferences, FAQ, menu and walkthrough. Run web checks, browser and registration tests and document outstanding limitations.

### 2026-12-28 · M02 entry page follow-up · REVIEW

Implemented D219 for R01 on the public web entry. The combined design uses original SVG illustrations, a replayable paper flight, four selectable sales steps, a teamwork scene, FAQs and links to the existing account screens. The test video and sample prices are excluded. Baseline `cae6d64`.

- **Created** `apps/web/app/(marketing)/page.tsx`, `loading.tsx` in the same group and `apps/web/features/marketing/{artwork.tsx,home.module.css,illustration.tsx,navigation.tsx}`. The group replaces `apps/web/app/page.tsx` and scopes the loading state to the homepage.
- **Updated** `tests/workspace.test.mjs`, `apps/api/tests/auth-layout.mjs`, `apps/api/tests/registration.test.mjs`, `docs/decisions.md`, `docs/progress.md` and this log. The homepage has its own layout assertions. Account form checks remain in place.
- **Security and performance** — Identity still owns the account routes. No session or tenant lookup on the homepage, no remote media, no new dependency or migration. The motion runs once on entry, finishes within 3.05 seconds and respects reduced motion. Event handlers and observers clean up on unmount.
- **API gate** — No change to public operations, DTOs, permissions, tables, transactions or events. OpenAPI generation, breaking-change comparisons, new request/response and permission cases and Swagger verification are inapplicable to this presentation change. Existing registration is covered by the integration suite.

Checks, all exit 0 on the successful runs

- `pnpm.cmd --filter @folio/web build` — production build. The sandbox blocked the existing Google font download. The permitted network retry succeeded after correcting a TypeScript guard.
- `pnpm.cmd --filter @folio/web typecheck` — passed.
- `pnpm.cmd lint` — passed after correcting CSS specificity and running against a stable build directory. One overlapping run encountered changing build output.
- `pnpm.cmd architecture:check` — seven checks passed.
- `pnpm.cmd docs:check` — 110 documents, 302 requirements, 748 criteria and 227 test cases checked.
- `git -c safe.directory=C:/Users/hp/Documents/Projects/folio-crm diff --check -- apps/web apps/api/tests/auth-layout.mjs apps/api/tests/registration.test.mjs tests/workspace.test.mjs docs/review-log.md docs/progress.md docs/decisions.md` — clean, with line-ending warnings only.
- `node --test apps/api/tests/registration.test.mjs` — four tests passed with disposable services after granting Docker access. The sandbox alone could not reach the container runtime.
- `$env:FOLIO_UI_CAPTURE_DIR=(Join-Path $PWD '.turbo/home-check'); node --test --test-name-pattern="web serves the Folio home page" tests/workspace.test.mjs` — production Chromium test passed. A no-script check initially timed out on the streaming skeleton. The fallback now offers account links. Enlarged text initially clipped the header on narrow screens. The responsive header and the 200% regression check passed on the final build.

Manual verification

1. Open `http://localhost:3000/`. Review the plane and replay it. Enable reduced motion and reload to see the completed artwork without replay. Chromium review covered 320, 375, 390, 768, 1024 and 1440 px widths, including 200% text. Desktop and mobile captures are under `.turbo/home-check/`.
2. Use the mobile menu by keyboard. Escape closes it and returns focus. Follow How it works, select each stage and check the description and symbol. Scroll to Teamwork and expand an FAQ.
3. Sign in should open `/login`. Get started and Create account should both open `/register`. Verified all three in Chromium. With scripting off the fallback provides account links. Using the CRM still requires JavaScript.

Uncommitted and awaiting owner review. No deployment. The full monorepo suite, other browser engines and screen readers were outside this focused check. Next step is owner review of D219 and the page, then reconciliation of the entry layout in Identity §J and UI/UX §4 if approved. Existing milestone order is unchanged.

### 2026-12-28 · M02 public website follow-up · IN_PROGRESS

The owner requested the multi-page expansion of D219. Baseline `cae6d64`. Scope is the marketing route group and features, associated browser checks and review records. Keep R01 and existing Identity routes unchanged. No new dependency, table, event, API, billing access or migration.

Acceptance covers shared navigation, eight new public destinations, useful help and contact flows, independent artwork, mobile layouts and reduced motion. Verify direct routes, links and account paths in Chromium. Keep unpublished commercial terms, contact destinations and policies out of public claims.

### 2026-12-28 · M02 public website follow-up · REVIEW

D221 extends D219 to nine public pages. Baseline `cae6d64`. The shared layout keeps the existing home artwork and account links. Features and Solutions explain the product. Pricing, About, Contact, Help Center, Privacy and Terms are direct routes with individual titles, descriptions and animated SVG illustrations. Contact prepares a local draft for either owner-supplied address. It never sends an email itself.

- **Created** `apps/web/app/(marketing)/layout.tsx`, the eight route pages in `{features,solutions,pricing,about,contact,help,privacy,terms}/page.tsx` in that group, and `apps/web/features/marketing/{enquiry.tsx,guide-search.tsx,page-parts.tsx,pages.module.css,scene.tsx,workflows.tsx}`.
- **Updated** the group’s `page.tsx` and `loading.tsx`, `home.module.css` and `navigation.tsx` under marketing, `apps/api/tests/auth-layout.mjs`, `tests/workspace.test.mjs`, `docs/{decisions,progress,review-log}.md` and `docs/governance/readiness-checklist.md`. Uncommitted website work awaits owner review. No push or deployment.
- **Boundaries** — Identity owns registration and sign-in. The public site makes no account or tenant requests. The authenticated Billing list remains private. No schema, migration, dependency, event, permission, API or operation ID change. OpenAPI generation, breaking-change comparison, new API runtime/permission cases and Swagger verification are inapplicable. The existing CSP remains intact. Local guide filtering and finite animations respect user input and reduced motion.
- **Open items** — Public prices and the privacy policy and terms await approval (readiness 9a and 21). Informational pages state this. No email was sent or mailbox delivery verified. Full monorepo tests, non-Chromium engines and screen readers were outside the focused check.

Verification, final runs exited 0

- `pnpm.cmd --filter @folio/web build` — production build including all eight new routes. Fixed a missing Pricing import found on the first run. Existing Google font download allowed for the build.
- `pnpm.cmd --filter @folio/web typecheck` — passed.
- `pnpm.cmd exec biome lint "apps/web/app/(marketing)" apps/web/features/marketing tests/workspace.test.mjs apps/api/tests/auth-layout.mjs apps/api/tests/registration.test.mjs --error-on-warnings` — passed after correcting CSS selector order and using native fieldsets.
- `pnpm.cmd lint` — passed.
- `pnpm.cmd architecture:check` — seven tests passed.
- `$env:FOLIO_UI_CAPTURE_DIR=(Join-Path $PWD '.turbo/home-check'); node --test --test-name-pattern="web serves the (Folio home page|public product pages)" tests/workspace.test.mjs` — both production Chromium tests passed. Includes the no-script account fallback, mobile menu, desktop resources, workflow selection, search and empty results, pricing questions, both mail links and clipboard.
- `node --test apps/api/tests/registration.test.mjs` — four tests passed using isolated Docker services.
- `pnpm.cmd docs:check` — passed.
- `git -c safe.directory=C:/Users/hp/Documents/Projects/folio-crm diff --check -- apps/web apps/api/tests/auth-layout.mjs apps/api/tests/registration.test.mjs tests/workspace.test.mjs docs/review-log.md docs/progress.md docs/decisions.md docs/governance/readiness-checklist.md` — clean apart from line-ending warnings.

Manual review

1. Open `http://localhost:3000/` and follow the footer links to all eight pages and back. Verified this on the dev server. In production Chromium the layout held from 320 to 1440 px, including 200% text. Desktop and phone captures are in `.turbo/home-check/`. The header menu should dismiss on Escape. Reduced motion shows finished artwork.
2. Switch from Agencies to Retailers and B2B sales under Solutions. The three steps should change. In Help Center search for “pipeline”, expand the match, then try an unmatched string and clear it to restore all eight guides.
3. From Pricing, choose Ask about pricing. Enter a message and verify that the email link targets `sales@folio.com`, then switch to Support and check `info@folio.com`. Copy message should copy the draft. Review the addresses without sending.
4. Review the Pricing, Privacy and Terms notices. Next step is owner review of D219 and D221 and provision of the publishable details before release. No milestone advanced.

### 2026-12-28 · M02 public website motion · IN_PROGRESS

The owner requested page transitions, smooth scrolling and animated expansion on the D221 site. Baseline `cae6d64`. Treat this as a narrow exception to the UI/UX page transition rule for public pages. Keep navigation immediate and leave R01 and the workspace unchanged. Scope covers the marketing template, styles, navigation, homepage, workflows, root scroll hint, shared popover motion, browser tests and review records. No new dependency, data, public API, event or migration. Check smooth anchors, route changes, scroll reveals, disclosure reversal, keyboard use, mobile layout and reduced motion.

### 2026-12-28 · M02 public website motion · REVIEW

D222, baseline `cae6d64`. Marketing pages share a 200 ms entrance and reveal sections once as they come into view. The new How it works link and Back to top use smooth browser scrolling. Native details elements retain keyboard support. Menus, disclosures and team changes use the existing motion tokens. Reduced motion disables these effects. The account screens keep automatic scroll behavior.

- **Created** `apps/web/app/(marketing)/template.tsx`.
- **Updated** `apps/web/app/{layout.tsx,design-system.css}`, the marketing homepage and Features page, `apps/web/features/marketing/{home.module.css,pages.module.css,navigation.tsx,workflows.tsx}`, `tests/workspace.test.mjs` and `docs/{decisions,progress,review-log}.md`. Uncommitted for review. No deployment.
- **Boundaries** — Presentation only. No Identity or other module behavior, permission, table, migration, event, API, dependency or CSP change. OpenAPI generation, breaking-change comparisons, API request/response and permission cases, and Swagger checks are inapplicable. No custom scroll event processing or delay before navigation. Observers disconnect on unmount and content stays readable without observation.

Final checks, exit 0

- `pnpm.cmd --filter @folio/web build` — production build using the existing font download.
- `pnpm.cmd --filter @folio/web typecheck` — passed.
- `pnpm.cmd lint` — passed after CSS module selector and specificity corrections.
- `pnpm.cmd architecture:check` — seven passed.
- `$env:FOLIO_UI_CAPTURE_DIR=(Join-Path $PWD '.turbo/home-check'); node --test --test-name-pattern="web serves the (Folio home page|public product pages)" tests/workspace.test.mjs` — both passed. The initial reveal assertion reused an already focused FAQ. Reloading after keyboard checks verifies the first scroll independently.
- `pnpm.cmd docs:check` — passed.
- `git -c safe.directory=C:/Users/hp/Documents/Projects/folio-crm diff --check -- apps/web tests/workspace.test.mjs docs/decisions.md docs/progress.md docs/review-log.md` — passed with line-ending warnings.

Manual review

1. Visit `http://localhost:3000/`. Use How it works, switch sales stages, scroll through Teamwork, toggle the FAQ quickly and use Back to top. In Chromium, a mobile answer animated from 56 to 157 pixels and back. Reversing midway restored its original height.
2. Open Resources or the mobile menu, then use Escape. Frame sampling at 1440 and 375 px showed the menu originally only faded out. Adding the starting style verified both directions. Navigate via the footer to check that the new page starts at the top. Switch examples on Solutions and expand an answer in Help Center. The dev server also passed the homepage to Help Center walkthrough.
3. Enable reduced motion and repeat. Verify instant changes and keyboard operation. The production checks covered the nine public pages, layout and account links. Other engines, assistive technology and the full monorepo suite were outside this focused check. Browsers without animated details support retain the native instant disclosure. The registration service suite passed for D221 and was not repeated for these presentation changes.

Next step is owner review of the public motion exception alongside D221. No release or subsequent chore started.

### 2026-12-28 · M02 public website commits · REVIEW

The owner requested local commits grouped by purpose. The website work from `cae6d64` is recorded in `da7dd71` (design studies), `065feef` (public site), `af7075b` (motion), `bc8280e` (browser and registration coverage) and this documentation commit (D219, D221, D222, readiness 9a, progress and review records). The earlier uncommitted notes describe the state at the time of each review.

No new implementation, dependency, migration or API change in this handoff. The preceding verification and manual review instructions apply. `node --test design/mockups/landing/preview.test.mjs` passed all 13 checks and `git diff --check cae6d64 HEAD` passed on the implementation commits. Each commit used a separate index with a path check to preserve the unrelated staged admin rename. Billing changes, including D220, are outside these commits. No push or deployment. The site remains in REVIEW.

### 2026-12-28 · M34-C10 · Invoices, payments, refunds and retries (D220) · REVIEW

Baseline `cae6d64`. REQ-OPS-012, BR-OPS-022, 025 and 028, AC-OPS-056 to 060. Migration 0092. No new dependency.

**Result.** Platform admin: Billing & Transactions (figures, net revenue per month, transactions, invoices, failed payments, refunds, CSV), one invoice with PDF, email copy, retry and refund. Invoices in the search and on a business; money saved on a coupon. The worker keeps copies of Stripe's invoices, charges and refunds.

**Files.** `packages/database` (schema, 0092), `packages/contracts`, `apps/api/src/billing` (`money.ts`, `money-actions.ts`), `apps/api/src/operator-console` (`billing*.ts`, `periods.ts`), `apps/admin/features/billing` and its routes, contract YAML and generated files, tests `operator-billing`, `operator-billing-browser`, `fake-stripe`.

| Check | Result |
|---|---|
| `operator-billing` (server, fake Stripe) | 19 of 19. News twice and out of order, late answers, limits, two refunds at once, no answer before and after Stripe acted, retry declined, unknown and paid, wrong roles, erasure, currencies |
| `operator-billing-browser` (Chromium) | Pass. Wrong amounts, keyboard focus, lost answer, silent Stripe, declined retry, denied, failure; no sideways overflow at 390, 768, 1024 and 1440; screenshots looked at |
| Full suite in parallel parts | 1,977 tests: 1,944 passed, 1 skipped (symbolic links on Windows), 32 reported failures in 4 files. Another session rebuilt the web app during the run |
| The 4 files again, after a fresh build | All pass: `acquisition-browser`, `acquisition-forms-browser`, `acquisition-capture-browser`, `operator-overview-browser` |
| `workspace`, repeated on the final build | Its public home page test (D222) failed once beside other suites, waiting for `#faq[data-arrived]`, and passed alone |
| `lint`, `typecheck`, `build`, `architecture:check`, `api:check`, `docs:check`, `audit` (high) | Pass. Audit lists 5 moderate findings |
| `api:diff cae6d64` | No breaking change |

Changed expectations in existing tests: the search answer has `invoices`; a customer's news also marks its invoices as due; the text of a failed search names invoices.

**Security.** `billing.view` reads, `billing.refund` moves money. The console's database role reads four views without Stripe's IDs. The copies are under row-level security. Every request for money is written down and logged before Stripe hears of it.

**Manual test.** `pnpm db:migrate`, `pnpm build`, restart API, worker and admin site. With Stripe's test keys, pay for a plan with 4242 4242 4242 4242. Within about 20 seconds the invoice is in Billing & Transactions. Refund a part of it: the payment reads "Partly refunded" and Stripe's dashboard shows the same refund once. Pay with 4000 0000 0000 0341 to get a failed payment to retry.

**Not verified.** A real Stripe account (open issues 4 to 6 of the [Stripe note](integrations/providers/stripe.md)); Swagger's page by eye; the owner's local database was not migrated.

**Open.** Disputed payments still count as collected (D220).

**Handoff.** Next proposed: M34-C11, subscriptions and their actions, pause, after the owner's review.

### 2026-12-29 · M34-C11 · Subscriptions, their actions and pause (D223) · REVIEW

Baseline `2ce517a`. REQ-OPS-011, BR-OPS-023 and 024, AC-OPS-061 to 066. Migration 0093. No new dependency.

**Result.** Platform admin: Subscriptions (figures, list, filters, CSV) and one subscription with its next renewal and timeline. Actions: change plan with a preview, remove a planned change, extend or reopen a trial, pause, resume, cancel, keep, start again. Also from a business. The CRM shows a paused workspace as read-only and says whom to contact.

**Files.** `packages/database` (schema, 0093), `packages/contracts`, `apps/api/src/billing` (`subscription-actions.ts`, `subscriptions.ts`, `stripe.ts`, `payments.ts`, `states.ts`), `apps/api/src/operator-console` (`subscriptions*.ts`, `overview.ts`), `apps/admin/features/subscriptions` and its routes, `apps/admin/components` (`business-status.tsx`, `plan-usage.ts`), `apps/web/features/billing`, contract YAML and generated files, tests.

| Check | Result |
|---|---|
| `operator-subscriptions` (server, fake Stripe) | Pass, 23 cases. Every action, refused actions with nothing sent, lost answers, two requests at once, declined payments, wrong roles |
| `operator-subscriptions-browser` (Chromium) | Pass, 9 cases, at 390, 768, 1024 and 1440 px; screenshots looked at |
| `billing-rules`, `billing-page-browser` | Pass. New: every change of `PAUSED`; the paused workspace at 390 and 1440 px for an Owner and an Admin |
| Full suite in parallel parts | 2,012 tests: 2,001 passed, 1 skipped (symbolic links on Windows), 10 reported failures in 4 files, explained below |
| The 4 files again | All pass |
| `lint`, `typecheck`, `build`, `architecture:check`, `api:check`, `docs:check`, `audit` (high) | Pass. Audit lists 5 moderate findings |
| `api:diff 2ce517a` | **Reports a breaking change:** answers have the new value `PAUSED` for the state of a subscription (10 places). Accepted: both clients are Folio's own and are changed with it |

**The four files.**

| File | Cause | Change |
|---|---|---|
| `operator-access` | The console's database role reads one more table and two views | Listed; also tested that it cannot read Stripe's IDs there or write |
| `operator-overview-browser` | "Past due" shows the unpaid sum (D223) | The test has an unpaid invoice and expects its amount |
| `operator-administrators-browser` | Existing race in the test: End and Enter in the same instant (4 of 60 runs) | It checks that End moved the focus before it presses Enter |
| `communication-settings-browser` | Timeouts beside the other suites; not explained. Passed alone, 10 of 10 | None |

Other changed expectations: `operator-overview` (unpaid sum) and `billing` (an erasure also removes the timeline).

**Found on the way.** A subscription that was ending could not be kept or canceled; a first payment whose answer was lost was never settled; three import cycles in the admin site. All fixed.

**Security.** `subscriptions.view` reads, `subscriptions.manage` acts. The console's role reads two views without Stripe's IDs. The timeline is under row-level security. Every request is written down and logged before Stripe hears of it.

**Manual test.** `pnpm db:migrate`, `pnpm build`, restart API, worker, web and admin site. With Stripe's test keys and a paying workspace: open Subscriptions, choose it, Manage subscription → Pause. Its members see "read-only". Resume: a new period starts today and the invoice is in Billing. Change to a cheaper plan: a banner names the date and offers "Remove".

**Not verified.** A real Stripe account (open issue 7 of the [Stripe note](integrations/providers/stripe.md)); Swagger's page by eye; the owner's local database was not migrated.

**Open.** Whether a pause credits the rest of the paid period (D223). The refusal of a change in a paused workspace still says "until its subscription is paid"; the banner says it right.

**Handoff.** Phase 2 is complete. Next proposed: M34-C12, modules and feature flags, after the owner's review.

### 2026-12-29 · M34-C12 · Modules, feature flags and the one access decision (D224) · REVIEW

Baseline `3cceeaa`. REQ-OPS-014 and 015, BR-OPS-029 to 031, AC-OPS-067 to 072. Migration 0094 (new tables only). No new dependency.

**Result.** One decision for every feature: module availability, then feature flag, then plan, then role. A plan now really switches modules on and off: the API answers 402 `MODULE_NOT_INCLUDED`, and the CRM hides the module and explains it at its address. Saved data is kept. Platform admin: Modules & Features (availability with its effect shown first) and Feature Flags (global switch, production and staging, percentage, rules for single businesses, a check for one business, history).

**Files.** `packages/database` (`platform.ts`, 0094), `packages/config`, `apps/api/src/platform` (`modules`, `flags`, `flag-register`, `feature-access`, `entitlement-provider`), `apps/api/src/billing`, `apps/api/src/tenancy`, the permission checks of the other contexts, `apps/api/src/operator-console` (`features*`, `modules`, `flags`), `apps/web/features`, `apps/admin/features/modules` and `flags`, `infrastructure` (`FLAG_ENVIRONMENT`), contract YAML and generated files, tests.

| Check | Result |
|---|---|
| `feature-access`, `operator-features` (server) | Pass |
| `feature-access-browser`, `operator-features-browser` (Chromium) | Pass, 4 and 9. Platform admin and the CRM's "not in your plan" page at 390, 768, 1024 and 1440 px; screenshots looked at |
| 120 server test files, in 2 parts | 1,404 passed, 2 cases failed in 2 files, explained below. Run before the last API change |
| 82 browser test files, in 3 parts; affected server files again, on the last API build | 587 and 324 passed; 2 cases failed in 2 files, explained below |
| Database, workspace and architecture, observability | Pass (7, 20, 13) |
| `lint`, `typecheck`, `build`, `architecture:check`, `api:check`, `docs:check`, `audit` (high) | Pass. Audit lists 5 moderate findings |
| `api:diff 3cceeaa` | No breaking changes |

**The four files.** All pass now.

| File | Cause | Change |
|---|---|---|
| `communication-inbound` | The test called `resolveActor` in its old form | Call adapted |
| `erasure-runner` | Speed limit missed beside other work (p95 721 ms). Alone: 52 ms, limit 500 | None |
| `operator-overview-browser` | Test data was "6 days and 2 hours" old, so it left the 7-day range between 00:00 and 02:00 UTC. A re-run also showed a race with the list's re-read | Whole days; the test waits for the re-read |
| `operator-billing-browser` | One page took over 10 s beside other suites. Passed alone, 9 of 9 | None |

**Changed fixtures and expectations.** `plan-rows.mjs`: a plan sold in a test has every built module unless it says otherwise. `operator-access` and `foundation`: the new tables and rights are listed.

**Found on the way.** Four CRM pages asked the API before the plan was known. Fixed.

**Security.** `features.view` reads, `features.manage` changes, each change with a reason in the operator log. The module check runs on the server; hiding in the CRM is only presentation.

**Manual test.** `pnpm db:migrate`, `pnpm build`, restart API, worker, web and admin site. Platform admin → Modules & Features → Leads → Change availability → Planned: the dialog says how many businesses lose it. In the CRM, Leads is gone and `/leads` explains why. Set it back: the leads are still there. Feature Flags → Create flag, turn on production, move the percentage: the page says how many businesses would have it.

**Not verified.** Staging and production (nothing deployed; both need `FLAG_ENVIRONMENT`); Swagger's page by eye; the owner's local database was not migrated.

**Open.** Whether an Owner is offered an export of a module's data before a plan without it takes effect. No shipped feature is behind a flag yet.

**Handoff.** Next proposed: M34-C13, integration providers, after the owner's word.

### 2026-12-29 · M34-C13 · Integration providers (D225) · REVIEW

Baseline `c02e717`. REQ-OPS-016, BR-OPS-032, AC-OPS-073 to 076. Migration 0095 (one new table). No new dependency.

**Result.** Platform admin → Integration Providers: Gmail, Microsoft 365, Stripe and email delivery with their status, connections, webhooks and logs. Staff can test a provider, replace its credentials and switch a mailbox provider off or on. New credentials are tested first and saved only when the provider accepts them.

**Files.** `packages/database` (`platform.ts`, 0095), `apps/api/src/platform` (`provider-settings`, `delivery-log`, `public-endpoint`), `apps/api/src/integrations`, `apps/api/src/communication`, `apps/api/src/billing/stripe.ts`, `apps/api/src/operator-console` (`providers*`), `apps/admin/features/providers`, `apps/web/features/communication/labels.ts`, contract YAML and generated files, tests.

| Check | Result |
|---|---|
| `operator-providers` (server), `operator-providers-browser` (Chromium) | Pass. Screenshots at 390, 768, 1024 and 1440 px looked at |
| All server test files, in 2 parts | 1,438 passed, 4 failures reported in 2 files, explained below |
| All browser test files, in 3 parts | 595 passed, 1 failed, explained below |
| Database, workspace and architecture, observability, `erasure-runner` alone | Pass (7, 20, 13, 9) |
| `lint`, `typecheck`, `build`, `architecture:check`, `api:check`, `docs:check`, `audit` (high) | Pass. Audit lists 5 moderate findings |
| `api:diff c02e717` | 1 finding: `lastErrorCode` of the mailbox sync answer can now be `PROVIDER_DISABLED`. Accepted (D159): only Folio's own site reads it, and both ship together |

**The three files.**

| File | Cause | Change |
|---|---|---|
| `observability` | Ran on the port of a Folio already running on this computer. On another port: 13 of 13 | None |
| `resilience` | Two event jobs gave up with `28000`. The test shortens retries to about 1.5 s in total, and its database outage lasted about 2 s. Alone: pass. Production retries start at 5 s | None |
| `reminders-browser` | **Not explained.** After a reload the tasks page shows "Something went wrong. Try again."; the API log has no `/me` request. Failed in the full run and in 1 of 7 repeats; 45 repeats with request logging passed | None. See Open |

**Changed fixtures and expectations.** `fake-stripe`: refuses unknown keys, reads one price. Gmail and Microsoft tests: a provider's settings are now read from the database. `operator-access` and `foundation`: the new table and rights are listed.

**Security.** Secrets are encrypted, never returned, and shown by their last four characters at most. Reading and changing need separate permissions; each change needs a reason and is in the operator log.

**Manual test.** `pnpm db:migrate`, `pnpm build`, restart API, worker, web and admin site. Platform admin → Integration Providers → Gmail → replace the credentials with a wrong secret: refused, nothing changes. Switch Gmail off: the CRM no longer offers it, and syncing stops. Switch it on: syncing goes on.

**Not verified.** Real Google, Microsoft and Stripe accounts (the tests use fakes); staging and production; Swagger's page by eye; the owner's local database was not migrated.

**Open.** The `reminders-browser` failure: a member could see the same error page, and "Try again" is the way out. The only change to the CRM site here is a list of labels, but a link to this chore is not ruled out.

**Handoff.** Next proposed: M34-C14, system email templates, after the owner's word.

### 2026-12-29 · M34-C14 · System email templates (D226) · REVIEW

Baseline `1396ed6`. REQ-OPS-017, BR-OPS-033, AC-OPS-077 to 080. Migration 0096 (two new tables). No new dependency.

**Result.** Platform admin → System Email Templates: the ten emails Folio sends to customers, each with a draft, preview, test to oneself, publishing and versions that can be restored. Until something is published, customers get the same wording as before.

**Files.** `packages/database` (`platform.ts`, 0096), `apps/api/src/platform` (`system-emails`, `mail-content`), the senders in `auth`, `tenancy`, `billing` and `engagement`, `apps/api/src/operator-console` (`email-templates*`, `mail`, `log`), `apps/admin/features/emails`, contract YAML and generated files, tests.

| Check | Result |
|---|---|
| `operator-system-emails` (server), `operator-system-emails-browser` (Chromium) | Pass. Screenshots taken at 390, 768, 1024 and 1440 px; a selection of them looked at |
| All server test files, in 2 parts | 1,448 passed, 0 failed |
| All browser test files, in 3 parts | 606 passed, 1 failed (`operator-businesses-browser`), explained below |
| `erasure-runner`, `observability` (own port), workspace and architecture, `foundation` | Pass (9, 13, 22 with `pool`, 5) |
| `lint`, `typecheck`, `build`, `architecture:check`, `api:check`, `docs:check`, `audit` (high) | Pass. Audit lists 5 moderate findings |
| `api:diff 1396ed6` | No breaking changes |

**The failed test.** One of four pages opened at once showed no heading for 10 seconds, and its next request is missing from the API log. Alone the file passes (2 of 2). The likely cause was found and reproduced outside the suite, with the built admin site and a stand-in API: the site reuses its connections to the API, and the API closes one after 5 idle seconds. If the API is busy at that moment, the site uses a connection that has just been closed and answers 500; the API never sees the request. 3 of 192 requests failed so; with an idle time of 65 seconds none did. It fits the unexplained `reminders-browser` failure of M34-C13 as well. Not proven for either run, since the tests discard the site's error output. It is older than this chore, and nothing was changed for it here.

**Changed fixtures and expectations.** `operator-access` and `foundation`: the new tables and rights are listed; `operator-access` clears the rate limit counters between calls, because one role now has more than 60 changing operations. `operator-billing` and `reminder-delivery`: render through the new definitions; the reminder test now compares the exact text.

**Security.** No HTML; values are escaped and put in once; the only link is made by the server. A test goes only to the signed-in operator. The CRM can read published texts, not drafts. Published versions cannot be changed or deleted. Reading and changing need separate permissions; each change is in the operator log.

**Manual test.** `pnpm db:migrate`, `pnpm build`, restart API, worker, web and admin site. Platform admin → System Email Templates → Workspace invitation. Write `{{nobody}}` into the text and publish: refused with the reason. Correct it, save, "Send test to me": the email arrives with `[Test]`. Publish, then invite someone in the CRM: the new text is sent. View "Standard text" and restore it: a draft appears, and nothing is sent.

**Not verified.** A real email provider (the tests use Mailpit); how other mail programs show the emails; staging and production; Swagger's page by eye; the owner's local database was not migrated.

**Open.** The API's idle time for connections, above: proposed as a fix of its own.

**Handoff.** Next proposed: M34-C15, announcements, after the owner's word.

### 2026-12-29 · M34-C15 · Announcements (D227) · REVIEW

Baseline `0b0073b`. REQ-OPS-018, BR-OPS-034, AC-OPS-081 to 083. Migration 0097 (two new tables). No new dependency.

**Result.** Platform admin → Announcements: write a message, choose all businesses, some of them or plans, publish it now or schedule it, archive it. Members see it as a banner above every page of the CRM. Phase 3 is complete.

**Files.** `packages/database` (`operator-console.ts`, 0097), `apps/api/src/operator-console` (`announcements*`, `member-announcements`, `log`, `feature-history`), `apps/admin/features/announcements`, `apps/web/features/announcements`, contract YAML and generated files, tests.

| Check | Result |
|---|---|
| `operator-announcements` (server, 11), `operator-announcements-browser` (Chromium, 14) | Pass. Screenshots taken at 390, 768, 1024 and 1440 px; a selection of them looked at |
| All server test files, in 2 parts | 1,457 passed, 2 failed (one check in `billing-lock`, counted with its parent), explained below |
| All browser test files, in 3 parts | 622 passed, 0 failed |
| `erasure-runner` | 7 passed, 2 failed (one check, counted with its parent), explained below |
| `observability` (own port), workspace and architecture with `pool`, `foundation` | Pass (13, 22, 5) |
| After the fixes: `billing-lock`, `erasure-runner`, both announcement files, `operator-features` with `operator-access`, workspace and architecture | Pass (7, 9, 11, 14, 21, 20). The whole suite was not repeated |
| `lint`, `typecheck`, `build`, `architecture:check`, `api:check`, `docs:check`, `audit` (high) | Pass. Audit lists 5 moderate findings |
| `api:diff 0b0073b` | No breaking changes |

**Failures found and fixed.**

| Where | Cause | Fix |
|---|---|---|
| `billing-lock` | Closing a message worked while the workspace is read-only, against BR-BIL-004 | It is refused with 402 and the button is not shown. The test is unchanged |
| `erasure-runner` | The test's filler made an announcement without its author, so a restored backup broke a foreign key | The filler also makes the parents of a parent. Erasure itself was right |
| Announcements list | One long message pushed the other columns out of view | The column has a maximum width; tested |
| Announcement page | "Edit" was offered for a moment after publishing | The page uses the server's answer at once; tested |

**Changed fixtures and expectations.** `operator-access` and `foundation`: the new tables and rights are listed. `operator-features`: the new CRM route is listed as open to every business. `fill-workspace`: above.

**Security.** The database's row policy decides what a workspace sees; the CRM's role cannot read drafts, audiences or authors. Messages are shown as plain text. Reading and changing need separate permissions; each change is in the operator log.

**Manual test.** `pnpm db:migrate`, `pnpm build`, restart API, worker, web and admin site. Platform admin → Announcements → New announcement. Publish an "Information" for one business: its members see the banner after a reload, others do not. Close it and reload: it stays closed. Publish a "Critical" one: it has no close button. Archive it: gone after a reload.

**Not verified.** Staging and production; Swagger's page by eye; screen readers; the owner's local database was not migrated.

**Open.** The API's idle time for connections (see M34-C14) is still proposed as a fix of its own.

**Handoff.** Next proposed: M34-C16, support tickets, after the owner's word.

### 2026-12-29 · M34-C16 · Support tickets and "Contact support" (D228) · REVIEW

Baseline `26717e0`. REQ-OPS-022, BR-OPS-039, AC-OPS-084 to 088. Migration 0098 (two new tables, one wider check). No new dependency.

**Result.** CRM → help menu → Contact support: a member writes to Folio, sees the answers, answers back and says "It's solved". Platform admin → Customer Support: staff see all tickets, reply, write internal notes, and set status, priority and assignee. A reply is emailed to the requester. Tickets are in the search, the overview and the notices. This starts phase 4.

**For the owner to confirm.** Members can write to support while their workspace is read-only. That adds an exception to the approved rule BR-BIL-004 (D228, row 5). The limits of 10 new requests and 60 answers an hour are proposed.

**Files.** `packages/database` (`operator-console.ts`, 0098), `packages/contracts` (`support.ts`, `operator-console.ts`), `apps/api/src/operator-console` (`tickets*`, `member-support`, `cursor`, `mail`, `notices`, `overview`, `log`), `apps/admin/features/support`, `apps/web/features/support`, contract YAML and generated files, tests.

| Check | Result |
|---|---|
| `operator-tickets` (server), `operator-tickets-browser` (Chromium, 390 to 1440 px, keyboard only) | Pass |
| All server test files, in 2 parts | 1,470 passed, 4 failed (two checks, each counted with its parent), 1 skipped; explained below |
| All browser test files, in 3 parts | 628 passed, 8 failed (five checks, counted with their three parents), explained below |
| `erasure-runner`, `observability`, `foundation`, `pool`, workspace and architecture | Pass (9, 13, 5, 2, 20) |
| Rerun of every file that failed | Pass, each. The whole suite was not repeated |
| `lint`, `typecheck`, `build`, `architecture:check`, `api:check`, `docs:check`, `audit` (high) | Pass. Audit lists 5 moderate findings |
| `api:diff 26717e0` | Exit 1: 7 new enum values in answers (`SUPPORT` email category 6 times, `UNASSIGNED_TICKET` notice once). Only the platform admin reads them, and it is released together with the API. Accepted as additive |

**Failures.**

| Where | Cause | Outcome |
|---|---|---|
| `operator-businesses` | The list of routes open to an Owner of a suspended workspace did not know the support routes | The five routes are added to the list, as BR-OPS-014 says. Admins still reach none |
| `operator-overview-browser` | The search's error text no longer lists every kind of record | New text in the test |
| `integrations-browser` (rename) | Older weakness: a refresh that arrives before the save's own answer rebuilds the dialog, which then stays open | Not changed here; passes alone. Proposed as a task of its own |
| `communication-settings-browser` (3 checks, one cause) | Older weakness: saving members and at once mailboxes sends the old version and gets 409 | As above |
| `resilience` | Two events used up their 5 quick attempts while PostgreSQL was cut off on purpose. They stay listed and can be replayed | Not changed here; passes alone |

**Changed fixtures and expectations.** `operator-access` and `foundation`: new tables and rights. `billing-lock`, `operator-features`: the new routes. `operator-overview`: the new item. `operator-system-emails*`: the eleventh email. `workspace-suspended-browser`: Contact support.

**Security.** Row policies decide what a member sees; the CRM's role cannot read priority, assignee, operator IDs or notes. Another workspace's request gives 404. Texts are shown as plain text and never logged. Reading and changing need separate permissions; every change is in the operator log.

**Manual test.** `pnpm db:migrate`, `pnpm build`, restart API, worker, web and admin site. In the CRM: help menu → Contact support, send a request. Platform admin → Customer Support: open it, add a note, reply. The requester gets one email and sees the reply but not the note; the ticket is waiting for the customer and is yours. Answer in the CRM: the ticket is open again.

**Not verified.** Staging and production; delivery by a real email provider; Swagger's page by eye; screen readers; the owner's local database was not migrated.

**Handoff.** Next proposed: M34-C17, support access with the Owner's approval, after the owner's word.

### 2026-12-29 · Check of phase 2 against Stripe (D229) · WAITING FOR THE OWNER'S TEST KEY

`apps/api/tests/stripe-account.mjs` and `pnpm billing:stripe-check`: nine money flows against a real Stripe test account. It covers issues 1, 2, 4 and 7 of the [Stripe note](integrations/providers/stripe.md) and most of 5 and 6.

| Check | Result |
|---|---|
| `node apps/api/tests/stripe-account.mjs --rehearse` | 9 of 9 flows pass against the stand-in. This shows only that the check itself works |
| Without a key; with a live key | Refused before anything is sent |
| `lint`, `docs:check` | Pass |

**Not verified.** Anything about Stripe itself: no key is set. Paying on Stripe's page is a step by hand.

**Handoff.** Once `STRIPE_SECRET_KEY` is in `.env`, run the check, fix what it finds, then ask the owner to approve phase 2.

### 2026-12-29 · Three reliability fixes · REVIEW

Baseline `fa6cb78`. Asked for by the owner. No migration, no contract change, no new dependency.

| Problem | Cause | Fix |
|---|---|---|
| "Rename connection" stayed open after the name was saved | The refreshed connection had a new version, which rebuilt the dialog before it reported success | The dialog is no longer keyed on the version. The field shows the current name until something is typed |
| Choosing an inbox's mailboxes right after its members gave 409 | The list still held the old version | The list takes the server's answer at once |
| A request from the web apps failed now and then | The API closed a connection after 5 idle seconds, just as it was used again (see M34-C14) | 150 seconds, longer than Caddy's 2 minutes. When the API stops, idle and never used connections are closed at once |

| Check | Result |
|---|---|
| New tests for both dialogs | Failed before the fix, pass after it |
| `idle-connections` (3, new) | Pass: reuse after 6.5 idle seconds; stopping with a request running; stopping with a connection that was never used |
| All server test files, in 2 parts | 1,475 passed, 2 failed (one check, counted with its parent), 1 skipped |
| All browser test files, in 3 parts | 633 passed, 3 failed (two checks, counted with their parent) |
| `erasure-runner`, `observability`, `foundation`, `pool`, workspace and architecture | Pass (9, 13, 5, 2, 20) |
| `lint`, `typecheck`, `build`, `architecture:check`, `api:check`, `docs:check`, `audit` (high) | Pass |

**Failures.** `resilience`: Docker could not freeze a container. `shell-browser`: the test read the user menu before "My mailbox" was in it, and the next check followed from that. Both files pass alone (6, 18); neither was changed. An earlier full run found that the longer idle time held up the API's shutdown when a client had opened a connection without using it; fixed and tested as above.

**Manual test.** Settings → Integrations → a connection → Rename: the dialog closes and the new name shows. Settings → Inboxes: choose members, then mailboxes at once; both are saved.

**Not verified.** That the idle connections caused each earlier unexplained failure; behind Caddy on a server.

### 2026-12-29 · Hostinger preflight for M10-C04 · BLOCKED

The owner reports a 1 vCPU, 4 GB VPS with a firewall, Docker and a clone. No VPS connection or deployment yet. Local `dev` at `748f96a` is three commits ahead of the local tracking ref `origin/dev` at `fa6cb78`. Confirm the server revision before building. Only this log changed. No migrations or new dependencies.

- `node --test tests/release-env.test.mjs` passed locally (exit 0, 3/3). The tests use temporary settings and check Compose, including SMTP requirements and preservation of existing secrets.
- `node scripts/check-docs.mjs` and `git -c safe.directory=C:/Users/hp/Documents/Projects/folio-crm diff --check -- docs/review-log.md` passed (exit 0 each). Git warned about Windows line endings.
- Application lint, typecheck, build, API and browser tests were outside this configuration check. Live smoke tests and the restore drill need the target environment.

**Next step.** Confirm the VPS checkout, Docker Compose version, disk, swap, port availability, hostname and environment. Preserve any existing release settings and volumes. Use staging with test data for the rehearsal. Production requires provider email and the two Identity decisions in the [readiness checklist](governance/readiness-checklist.md#4-owner-decisions-in-the-order-they-block).

**Verification after deployment.** Expect valid HTTPS, a 200 readiness response, successful sign-in and creation and archival of a test record. Verify a backup by restoring into an isolated environment. Keep secrets out of this log.

**Uncommitted.** This entry. Existing untracked `.claude/`, `apps/admin/AGENTS.md` and `apps/web/AGENTS.md` left untouched.

### 2026-12-29 · Hostinger staging rehearsal · BLOCKED

The owner chose staging for `crm.jocode.live` with Mailpit and the existing SSH key. The DNS A record matches the known VPS. SSH accepted the public key, but the local SSH agent was disabled and the client could not complete authentication. No server changes, migrations or production release. Only this log changed, still uncommitted with the files above.

- `Resolve-DnsName crm.jocode.live -Type A -DnsOnly` and `node --test tests/release-env.test.mjs` passed (exit 0, 3/3 tests).
- In a temporary directory, `node init-env.mjs --env staging --domain crm.jocode.live` and `docker compose config --format json` passed (exit 0). Checked the origin, staging project, billing off, Mailpit bound to loopback and public ports limited to Caddy. No generated credentials retained.
- The first SSH connection failed before the remote checks ran. `curl.exe --connect-timeout 5 --max-time 10 --silent --show-error --output NUL --write-out "HTTP %{http_code} from %{remote_ip}" http://crm.jocode.live/` timed out (exit 28). This leaves the firewall and listener status unknown.

**Next step.** The owner unlocks the key locally. Check server resources, revision, ports and volumes before staging setup. Run the HTTPS and sign-in checks, verify test mail privately and record backup evidence. No application or contract changes to test.

### 2026-12-29 · M10-C01 follow-up · Hostinger staging · REVIEW

The owner unlocked the SSH key. Deployed the clean VPS checkout `fa6cb78` from `/opt/folio/infrastructure/release` (D230). Local baseline `748f96a` includes three additional commits. No push. The VPS had 1 vCPU, 3.8 GiB usable RAM, 4 GiB swap and no Docker volumes. No existing website was displaced.

**Files and data.** Updated `docs/README.md`, `docs/progress.md`, `docs/decisions.md` and this log. On the VPS, created a private release `.env` (600), staging volumes, two test workspaces and a backup (directory 700). All 99 existing migrations applied to a fresh database. No source, dependency or migration changes.

**Checks.** Each command below exited 0. The first operator invocation consumed the rest of its SSH input, so the smoke command ran separately.

- `docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/w" -w /w node:22-alpine node init-env.mjs --env staging --domain crm.jocode.live`. Set `FOLIO_TAG=fa6cb78` and ran `docker compose config --quiet`.
- `docker compose --parallel 1 --progress plain pull --quiet postgres redis caddy mailpit clamav`, `docker compose --progress plain build api`, `docker compose --progress plain build web`, `docker compose up -d --no-build --wait --wait-timeout 540`. Eight services running. Migration and mail certificate jobs exited 0.
- `docker compose run --rm -T operator create-smoke-account` and `node /s/smoke.mjs https://crm.jocode.live` in a Node 22 container with the staging script mounted read-only and smoke settings supplied via stdin. All 22 checks passed including CSRF rejection, a 404 for an unknown workspace, logout and hidden Swagger.
- `node scripts/check-docs.mjs` and `git diff --check -- docs/README.md docs/decisions.md docs/progress.md docs/review-log.md` passed. Git warned about Windows line endings.
- A one-off Node 22 HTTPS check registered a fictional user, found the matching verification message on loopback Mailpit, verified the token, signed in, opened a workspace, created and archived a company, confirmed it left the default list and signed out. No secrets printed.
- External curl checks returned HTTP 308 to HTTPS and 200 on `/api/v1/health/ready`. Let's Encrypt certificate verified. Headless Chromium via Playwright returned 200 on `/` and `/login` at 1366 px and `/register` at 390 px, with no horizontal overflow or uncaught errors.
- `bash backup.sh` produced `backups/folio-20261229T163918Z.dump`, a blob archive and the erasure ledger. `gzip -t` and `tar -tzf` passed on the archive. `pg_restore --exit-on-error --single-transaction -d folio` in a disposable PostgreSQL container with networking disabled recovered 99 migrations, two workspaces and one archived company. Alpine warned that no system locales were available. Full file recovery and erasure replay remain untested here.
- `docker compose ps -a`, `docker stats --no-stream`, `free -h` and `df -h /` showed about 1.9 GiB available RAM and 37 GB free disk after startup. This was an idle snapshot. Application lint, typecheck, full suites and API diff were not repeated for this operational rehearsal. No code or contract changed.

**Manual check.** Open `https://crm.jocode.live/register` with fictional credentials. With the SSH tunnel open, use `http://127.0.0.1:8026` on the owner's PC to verify the address. Sign in and create a workspace. Only Caddy publishes public ports. Mailpit binds to server loopback port 8025. Billing and the private operator site remain off.

**Next step.** Owner review of staging. Backup is local and unscheduled. Encrypted off-site copies, alerts, production SMTP, Identity decisions and approval remain open before M10-C04. Existing untracked `.claude/`, `apps/admin/AGENTS.md` and `apps/web/AGENTS.md` were left alone.

### 2026-12-31 · M10-C01 follow-up · Platform admin in the release stack (D231) · REVIEW

Baseline `a573328`. Ordered by the owner. No migration, contract change or new dependency. Not pushed; staging unchanged.

**Files.** Created `infrastructure/release/compose.admin.yaml`, `admin.caddy`. Updated `Caddyfile`, `init-env.mjs`, the release README, `infrastructure/docker/Dockerfile` (target `admin`), `tests/release-env.test.mjs`, `README.md`, deployment §4.1 and the living documents.

| Check | Result |
|---|---|
| `release-env` (4, one new) | Pass. Off by default; refuses a missing password, address or allow list; publishes no port; the admin container holds no secret |
| `caddy validate`, with and without the admin site | Valid |
| Images `server`, `web`, `admin` | Built |
| Isolated stack on this computer: CRM only, then admin switched on over the existing database | Healthy. One invitation in Mailpit; password, authenticator and sign-in in Chromium; no browser errors; no overflow at 390 px |
| Routes | Console API: 404 on the CRM's address, 200 on the admin's. CRM API: 404 on the admin's |
| Allow list set to another network | Page and API 403, also with a forged `X-Forwarded-For`; CRM 200 |
| Log | Operator log and sessions hold the connection's address, not a proxy's. Search words are not in Caddy's log |
| Switched off again | First failed: `OPERATOR_BOOTSTRAP_EMAIL` was still set. The README now says to remove it; then healthy |
| `lint`, `architecture:check`, `docs:check` | Pass |
| `workspace.test.mjs`, `architecture.test.mjs` | Architecture passes. Workspace: 4 of 7 pass in this checkout, 7 of 7 with the committed `.env.example`. The owner's uncommitted edit of that file sets `BILLING_ENABLED=true`, and the local database lacks the later migrations. Neither was changed |

**Not run.** Full server and browser suites, `typecheck` (no application code changed; the images ran `pnpm build`). Not verified: a real certificate, and telling two real client addresses apart (Docker Desktop shows one).

**Open.** CI builds and scans the server and web images only; adding `folio-admin` there needs the owner's word. The admin image needs about 50 MiB at rest.

**Manual test.** [Platform admin](../infrastructure/release/README.md#platform-admin).

**Next step.** Staging: a DNS record, the owner's address and the first administrator's email, then the owner's approval to push and deploy.

### 2026-12-31 · M34-C11 follow-up · Stripe test account check (D229, D232) · REVIEW

Baseline `c2c3af5`. The owner put a test key into `.env`. No migration or new dependency. Not pushed.

**Found and fixed.** Pause and resume were always refused by Stripe (wrong shape of `bill_for` and `billing_cycle_anchor`). A planned change was judged by the server's clock instead of Stripe's running phase. The stand-in now demands the real shapes and follows Stripe on resume.

**Changed in the check itself.** It waits until the account collects a renewal invoice (72 hours here), lets a pause outlast the paid period, and has two new flows: paying the invoice of a declined resume, and a pause within the paid period.

**Files.** `apps/api/src/billing/stripe.ts`, `provider.ts`; `apps/admin/features/subscriptions/actions.tsx`; `fake-stripe.mjs`, `stripe-account.mjs`, `operator-subscriptions.test.mjs`, `operator-subscriptions-browser.test.mjs`; operator console `paths.yaml` with the generated bundle and types; the Stripe note and the living documents.

| Check | Result |
|---|---|
| `stripe-account.mjs` against the real test account | First run 7 of 9 flows. Now 11 of 11; everything removed except archived products |
| The same with `--rehearse` | 11 of 11 |
| 11 billing and subscription test files, browser included | 172 of 172 |
| `lint`, `typecheck`, `architecture:check`, `api:check` | Pass |
| `api:diff HEAD` | No breaking changes; one description changed |
| Resume dialog at 390 and 1440 px | Read in screenshots; no overflow at 390, 768, 1024, 1440 |

**Not run.** The full suites. Not covered by the check: paying by hand on Stripe's own page, cancelling inside the portal, a refund that fails later, tax.

**Manual test.** [Try it in test mode](integrations/providers/stripe.md#try-it-in-test-mode), step 7. Then pause and resume the business in the platform admin: it is active again, and no payment is taken while the paid period runs.

**Uncommitted, not from this work.** `.env.example`, `apps/admin/AGENTS.md`, `apps/web/AGENTS.md`.

**Next step.** The owner approves phase 2 and D232. Then disputed payments (D229, row 4).

### 2026-12-31 · M34-C10 follow-up · Disputed payments (D229, D233) · REVIEW

Baseline `f7cb594`. The owner approved phase 2 (M34-C08 to C11) and D232 the same day. Migration 0099. No new dependency. Not pushed.

**Built.** Folio copies disputes from Stripe. An open or lost one is taken off net revenue, marks its payment and blocks refunds; a won one undoes that. The invoice page shows each dispute and until when to answer in Stripe's dashboard.

**Files.** `apps/api/src/billing` (`stripe.ts`, `provider.ts`, `payments.ts`, `money.ts`, `money-actions.ts`, `subscriptions.ts`), `apps/api/src/operator-console` (`billing.ts`, `billing-types.ts`), `apps/admin/features/billing`, `packages/database` (schema, 0099), `packages/contracts`, operator console YAML with generated files, tests, the stand-in, `stripe-account.mjs`, living documents.

| Check | Result |
|---|---|
| `operator-billing`, `operator-access`, `billing-provider`, `billing` tests | 71 of 71 |
| `erasure`, `erasure-runner`, `operator-overview`, `operator-subscriptions`, `operator-coupons`, `billing-notices` | 89 of 89 |
| `operator-billing-browser` | 10 of 10; no overflow at 390, 768, 1024, 1440; billing and invoice pages read in screenshots at 390 and 1440 |
| Database package | 7 of 7. First 1 failed: the test took `OPERATOR_DB_PASSWORD` from the local `.env`. It now switches that off itself; the assertion is unchanged |
| `stripe-account.mjs` against the real test account, and with `--rehearse` | 12 of 12 flows each, with a dispute won and one lost |
| `lint`, `typecheck`, `architecture:check`, `api:check`, `docs:check` | Pass |
| `api:diff HEAD` | Reports 4 breaking changes, all the same: payment status can now be `DISPUTED` or `DISPUTE_LOST`. Intended; the only client is the admin site, changed in the same step. Public API v1 unchanged |

**Security.** `billing_disputes` has row security for the CRM, the erasure and staff; staff cannot read Stripe's ID; the CRM cannot delete. The billing job may now read all payments to find whose dispute it is.

**Limits.** Real inquiries and several disputes on one payment were probed at Stripe but are tested in Folio only with the stand-in. A dispute won after the business was erased stays taken off.

**Not run.** The full suites.

**Manual test.** `pnpm db:migrate`, then pay a test checkout with card `4000 0000 0000 0259`. In the platform admin the payment is "Disputed", offers no refund, and the figures show it under "Disputed".

**Uncommitted, not from this work.** `.env.example`, `apps/admin/AGENTS.md`, `apps/web/AGENTS.md`.

**Next step.** The owner reviews D233 and phase 3.

### 2026-12-31 · M34-C10 follow-up · Notice to staff about a dispute (D234) · REVIEW

Baseline `5fdaede`. The owner accepted D233 and ordered this. Migration 0100 (one more allowed kind). No new dependency. Not pushed.

**Built.** Staff who may see billing get a notice in the bell, and by email unless they switch it off, when a dispute or a bank's question waits for an answer.

**Files.** `apps/api/src/operator-console` (`notices.ts`, `mail.ts`, types), `apps/api/src/billing` (`public.ts`, `notice-mail.ts`: the amount formatter is shared), `apps/admin` (bell, account settings), `packages/contracts`, `packages/database`, operator console YAML with generated files, tests, living documents.

| Check | Result |
|---|---|
| Notices, account, overview, tickets, access, billing notices, billing tests | First run 86 of 90: two tests failed, each counted with its file. After the corrections below, the two files pass, 29 of 29 |
| `operator-overview-browser`, `operator-console-browser` | 22 of 22; bell at 1440 px and account settings at 390 px read in screenshots |
| Database package | 7 of 7 |
| `lint`, `typecheck`, `architecture:check`, `api:check`, `docs:check` | Pass |
| `api:diff HEAD` | 2 breaking changes, both intended: required `disputes` in the email choices, new notice kind. The only client is the admin site, released together. An admin page left open during the release must be reloaded before saving the choices |

**Corrections in tests.** The new notice test left an extra administrator behind. The ticket test failed once and passed on repeat; the likely cause is the worker's own round after 60 seconds on a slow run. It now clears notices before its rounds; the assertions are unchanged.

**Not run.** The full suites; a real email about a real dispute at Stripe.

**Manual test.** `pnpm db:migrate`, start the API and worker, pay a test checkout with `4000 0000 0000 0259`. Within about a minute after the dispute arrives, the bell shows "Disputed payment, answer needed" and Mailpit holds the email.

**Next step.** The owner reviews D234 and phase 3.

### 2026-12-31 · M34-C10 follow-up · Reminder before the last day of a dispute (D235) · REVIEW

Baseline `98fa81f`. The owner accepted D234 and ordered this. Migration 0101 (one more allowed kind). No new dependency. Not pushed.

**Built.** From 48 hours before the last moment, staff who may see billing are told once more, in the bell and by email. Not if the dispute was answered, or if the first notice itself came that late.

**Files.** `apps/api/src/operator-console` (`notices.ts`, `mail.ts`, `overview-types.ts`), `apps/admin` (bell, account settings), `packages/database`, operator console YAML with generated files, tests, living documents.

| Check | Result |
|---|---|
| Notices, tickets, overview, account tests | 53 of 53 |
| `operator-overview-browser`, `operator-console-browser` | 22 of 22; the first again after a last change of the bell's wording; bell read in a screenshot at 1440 px |
| Database package | 7 of 7 |
| `lint`, `typecheck`, `architecture:check`, `api:check`, `docs:check` | Pass |
| `api:diff HEAD` | 1 breaking change, intended: the new notice kind. The only client is the admin site, released together |

**Not run.** The full suites; a reminder about a real dispute at Stripe.

**Manual test.** With an open dispute that was announced: set its `respond_by` to 47 hours from now and the `created_at` of its notices to 5 days ago in the local database. Within a minute the bell shows "Dispute still unanswered" and Mailpit holds "Reminder: …".

**Next step.** The owner reviews D235 and phase 3.

### 2026-12-31 · Approvals by the owner · D235 and M34 phase 3

Approved: D235, and M34-C12 to C15 (D224 to D227). Documents only; no code changed and no tests run beyond `docs:check`.

**Still open from D224.** Whether an Owner is offered an export of a module's data before a plan without it takes effect (readiness item 33).

**Next step.** The owner reviews M34-C16, support tickets (D228).

### 2026-12-31 · Approvals by the owner · M34-C16 and the reliability fixes

Approved: M34-C16, support tickets (D228), with members writing to support while their workspace is read-only and the limits of 10 requests and 60 answers an hour; and the three reliability fixes of 2026-12-29. Documents only; no code changed and no tests run beyond `docs:check`.

**Next step.** The export offer before a smaller plan, the open part of D224, as the owner ordered.

### 2026-12-31 · M24-C03 follow-up · Export before a plan without some modules (D236) · REVIEW

Baseline `e681877`. Ordered by the owner; closes the open part of D224. No migration, no new dependency. Not pushed.

**Built.** When a plan without some modules is planned, Owners get one email, and Settings → Billing names the modules and the day, with an export button for each list that has an export. In the last 7 days a banner leads there. "Choose a plan" shows the same before paying. The staff dialog says what happens to the data.

**Found and fixed.** Exporting a list of a closed module answered 403 "You can't read this list". It is now 402 `MODULE_NOT_INCLUDED`, or 404 for a module nobody has, as BR-OPS-029 says. The contract had no 402 for it.

**Files.** `apps/api/src/billing`, `apps/api/src/data-transfer` (`exports.ts`, `controller.ts`), `apps/web/features` (`billing`, `data-transfer`), `apps/admin/features/subscriptions/change-plan.tsx`, billing and data transfer YAML with generated files, tests, living documents.

| Check | Result |
|---|---|
| `billing-export-offer` (new) | 8 of 8 |
| `billing-page-browser`, with 2 new cases | 11 of 11; read in screenshots at 390, 1024 and 1440 px, no sideways scrolling at 768 |
| `billing`, `billing-lock`, `billing-rules`, `billing-provider`, `billing-notices`, `billing-browser` | 67 of 67 |
| `operator-subscriptions`, `-plans`, `-coupons`, `-billing`, `-features`, `-system-emails` | 122 of 122 |
| `operator-subscriptions-browser`, `operator-system-emails-browser` | 22 of 22 |
| `data-transfer-export`, its browser test, `workspace-suspended-browser`, `feature-access`, `automation-contract` | 31 of 31 |
| `build`, `lint`, `typecheck`, `architecture:check`, `api:check`, `docs:check` | Pass |
| `api:diff HEAD` | No breaking changes |

**Changed in existing tests.** The list and the number of system emails (12 instead of 11, one is new) and the staff dialog's text.

**Not run.** The full suites; the email about a change planned at the real Stripe test account.

**Not covered.** An import of a closed module's records answers 403 where BR-OPS-029 says 402; read in the code, not changed.

**Manual test.** In the platform admin, change a paying business to a plan without Deals. Mailpit holds "Your Folio CRM plan changes on …" for its Owner. Settings → Billing shows the panel; "Export deals" downloads a CSV file.

**Next step.** The owner reviews D236.

### 2026-12-31 · Approval of D236, and the message of an import the plan does not include · REVIEW

Approved by the owner: D236, the export offer before a smaller plan, with the banner in the last 7 days.

Baseline `b3ba659`. Ordered by the owner. No migration, dependency or contract change (402 was already in the contract). Not pushed.

**Fixed.** Uploading, mapping, checking or committing an import of records whose module the plan lacks answered 403 "You do not have permission". It is now 402 `MODULE_NOT_INCLUDED`, or 404 for a module nobody has (BR-OPS-029). Reading and cancelling such an import still work.

**Also found.** The CRM's pages had no sentence for this code and showed "Something went wrong. Try again.", also for the export corrected with D236. They now say "Your plan does not include this. An Owner can change the plan under Settings → Billing."

**Files.** `apps/api/src/data-transfer` (`imports.ts`, `exports.ts`), `apps/web/features/tenancy/api.ts`, tests, living documents.

| Check | Result |
|---|---|
| `data-transfer-import-closed` (new), `billing-export-offer` | 14 of 14 |
| `feature-access-browser`, with a new case | 5 of 5; read in screenshots at 390 and 1440 px |
| `data-transfer-import-browser`, `billing-page-browser` | 22 of 22 |
| `data-transfer-imports`, `-commit`, `-queue`, `billing-lock`, `operator-features` | 52 of 52 |
| `build`, `lint`, `typecheck`, `architecture:check`, `api:check`, `docs:check` | Pass |

**Not run.** The full suites.

**Not covered, read in the code.** The import page still offers "Leads" when the plan lacks them. An import already running when the plan loses leads goes on, though BR-OPS-029 says that it waits: the worker asks only for the module "Import".

**Manual test.** With a plan that has Contacts and Import but not Leads, open `/imports/new?entity=LEAD` in the workspace, choose a CSV file and press "Upload and continue".

**Next step.** The owner reviews this fix and decides on the two points above.

### 2026-12-31 · Imports when the plan lacks the records: the choice and the waiting · REVIEW

Baseline `8c83736`. Ordered by the owner; closes the two points left open above. No migration, dependency or contract change. Not pushed.

**Built.** The import page offers only the records the plan includes; an address that asks for others opens the first one offered. A running check or import waits between batches while the plan lacks its records, instead of going on, and its page says so. It goes on by itself when a plan includes them again: the recovery task queues it, as after a payment.

**Files.** `apps/api/src/data-transfer/process.ts`, `apps/web/features/data-transfer` (`import-wizard.tsx`, `labels.ts`), tests, living documents.

| Check | Result |
|---|---|
| `data-transfer-import-closed`, with a new case: 450 rows, stopped after 200, then completed with no row twice; another import is not held up | 7 of 7 |
| `feature-access-browser`, with a wider case | 5 of 5; read in screenshots at 390 and 1440 px |
| `data-transfer-import-browser` | 11 of 11 |
| `data-transfer-imports`, `-commit`, `-queue`, `billing-lock` | 38 of 38 |
| `build`, `lint`, `typecheck`, `architecture:check`, `docs:check` | Pass |

**Not run.** The full suites; the recovery task taking up a waiting import on its own (the test runs the step by hand).

**Known.** A waiting check or import can't be cancelled, as any that is running (BR-DAT-002).

**Next step.** The owner reviews the import fixes.

### 2026-12-31 · Approval by the owner of everything in review

The owner asked to set all work in review to done. Documents only; no code changed and no tests run beyond `docs:check`.

**Chores set to DONE (22).** M10-C02, M11-C02, M17-C02, M18-C07, M19-C01 to C05, M20-C01 to C04, M21-C01 to C04, M22-C01, M22-C02, M24-C01 to C03. Also the import fixes for plans without leads.

**Decisions accepted.** D18, D19, D21, D215, D216, D219, D221, D222, D230, D231.

**Still open, not changed by this approval.** The alert channel and off-site backups (M10-C02); two missed speed targets (readiness items 31, 32); sample plans; items 25, 26, 28 to 30; privacy policy and terms (item 9a). Decisions marked Proposed keep that status.

**Not started.** M10-C04, M11-C03, M22-C03, M23, M25 to M33, M34-C17 to C20, and the lead ads adapters.

### 2026-12-31 · Staging update to `a51448d`, and the two GitHub checks (D237) · REVIEW

**Staging.** Pushed `dev`, backed up, built the three images on the server, migrated while the old version served, then switched (about 45 seconds).

| Check | Result |
|---|---|
| Migrations | 102 (99 before) |
| `smoke.mjs` against the live address | All checks passed |
| `docker compose run --rm demo` | Workspace made, three teammates joined |
| Email through Gmail | A sign-up answered 201 and its email was accepted on the first attempt; so was the Super Admin's invitation |
| Platform admin | 200 from the owner's network, 403 from the server's own address |
| Failed or waiting events | None |

**Settings corrected on the server.** `ADMIN_ORIGIN` lacked `https://`; the console's database role had no password; the Gmail password held spaces; `BILLING_PLANS_FILE` was `true` instead of a path.

**GitHub checks.**

| Check | Cause | Fix |
|---|---|---|
| Secret scan | 10 findings on 8 lines of two test files, all made-up keys | `.gitleaksignore` with exactly these fingerprints |
| Staging rehearsal | `infrastructure/staging` never got `SECRET_KEYS`, `SECRET_KEY_CURRENT` and `BLOB_DIR`, which production needs since 2026-12-22 | Added to the API and the worker, with a volume for files. A failed start now prints its logs |

Locally: the scan finds no leaks in 620 commits, `rehearse-local.sh` ends with `REHEARSAL PASSED`, the image scan finds nothing in either image, `lint` and `release-env` (4 of 4) pass.

**Not verified.** That the emails reached the inbox; the invitation link and enrolment; Stripe on staging (payments are off); the new backups were not restored.

**Rollback.** Set `FOLIO_TAG=fa6cb78` and run `docker compose up -d --no-build --wait`. That version has no admin image: take `compose.admin.yaml` out of `COMPOSE_FILE` first.

**Next step.** The owner accepts the invitation; then `OPERATOR_BOOTSTRAP_EMAIL` is removed from the server.

### 2026-12-31 · M10-C05 "Try the demo" with a read-only account (D238), and the GitHub test failures · REVIEW

**Built.** `POST /auth/demo`; the read-only rule in request authentication, so every route has it; the set-up command `demo-visitor-command.js`, run by `docker compose run --rm demo`; the button on the home and sign-in pages; a banner in the workspace. No migration, no new dependency.

| Check (local) | Result |
|---|---|
| `demo-visitor.test.mjs` | 14 of 14. It sends every documented change that takes a session and expects 403 `DEMO_READ_ONLY` |
| `demo-visitor-browser.test.mjs` | 8 of 8, twice. Pages looked at in 390 and 1440 px |
| `registration`, `auth-ui-browser`, `members`, `feature-access-browser`, `release-env` | Pass |
| `lint`, `typecheck`, `architecture:check`, `api:check`, `docs:check` | Pass. `api:diff`: no breaking change |

**GitHub test failures.** `.env.example` had billing switched on, and a fresh database has no plans, so the API did not start: commented out again. The user test took a port in use. Four browser tests measured or clicked before the page had settled. The targets page asked for targets the plan leaves out.

**Not explained.** Two failures seen only on GitHub: a message missing in `automation-browser`, and "Access denied" in `operator-tickets-browser`.

**Try it.** Set `DEMO_VISITOR_EMAIL` for the API and the web server, run the command after the demo data, open the home page and choose "Try the demo". The company opens with a banner and no add or edit buttons.

**Staging.** `5cdb114` since 2026-12-31, ordered by the owner. Backed up first (`folio-20261231T151613Z`), no migration. From outside: the button opens the demo at 390 and 1440 px, eight pages load without errors, four attempted changes answer 403 `DEMO_READ_ONLY`, no error in the API and worker logs. Rollback: `FOLIO_TAG=a51448d`; to switch only the demo off, empty `DEMO_VISITOR_EMAIL` and run `docker compose up -d`.

**GitHub, different tests failing on each run: cause found.** Every test file starts its own containers on a Docker network of its own. Adding or removing one changes the machine's addresses, and Chromium then drops each connection it is opening (`ERR_NETWORK_CHANGED`) in the test beside it. Shown in a Linux container by changing the network during a connection. Test stacks now use Docker's default network (`docker-compose.test.yml`) and the test jobs switch IPv6 off for new interfaces, so nothing changes. Also: a made-up key ended in `d9999`, which a random id can contain.

### 2026-12-31 · M10-C05 follow-up, demo dates (D239) · REVIEW

**Built.** `packages/database/src/demo-dates.ts`, run by the `demo` job after the records are loaded. No migration, API change or new dependency.

| Check (local) | Result |
|---|---|
| `demo-dates.test.mjs` | 6 of 6: refusals, deal dates, nothing younger than its deal, history and other workspaces unchanged, second run changes nothing, a win today, and three days later every date looks as before |
| `lint`, `typecheck`, `architecture:check` | Pass |

**Try it.** `docker compose run --rm demo`, then open the dashboard as the demo Owner: the sales cycle is above 0 days and the deals were created on different days.

**Staging.** `2a51f8f` since 2026-12-31, after backup `folio-20261231T161854Z`; no new migration. 17 deals begun on 17 days between 10 November and 12 December, sales cycle 24 days on the dashboard. Dashboard, deals, leads and companies load at 390 and 1440 px without errors. Rollback of the app: `FOLIO_TAG=5cdb114`; of the dates: the backup.

Later the same day `f4d83eb` (backup `folio-20261231T165618Z`), with a daily entry in the server's `crontab` at 00:10 UTC. Run by hand the way the scheduler does, it ended with 0 and "up to date". **Not verified:** the first real move, due on 2027-01-01.

**GitHub.** With the network fix all four test parts passed once (`3d420f7`). Then the secret scan stopped on two made-up Stripe keys, now listed in `.gitleaksignore`. On `2a51f8f` two keyboard tests failed: they pressed a key before the list had reacted. Every such place found now waits for the focus. The scoring test's miss was reproduced (1 of 91) and is gone after the fix (0 of 182): the page moves the focus one frame after an error message.

### 2027-01-01 · M23-C01, M23-C02, M34-C17, M26-C01, M26-C02, M30-C01, M30-C02, M28-C01 (D240 to D245) · built, not ready for review

**How.** Three agents in parallel, as the owner asked, with unit tests only; a second agent reviewed each chore and fixed what it confirmed. Merged on `integrate/wave-1`. Migrations renumbered: 0102 to 0104 sign-in and support access, 0105 and 0106 calendar, 0107 team report, 0108 webhooks, 0109 tickets. `drizzle-kit generate` finds no difference between schema and migrations.

| Check | Result |
|---|---|
| New unit tests | 230 of 230, after the webhook list learned about tickets |
| Migrations on an empty PostgreSQL | Apply |
| `lint`, `typecheck`, `architecture:check`, `api:check`, `docs:check`, all builds | Pass |
| Existing tests | Fixed lists (tables, routes, emails, notices, menus) extended; none removed or loosened. One test of Tab presses allows 60 instead of 40, because the menu is longer |

**Bug found by the merge.** The worker did not load Analytics, so a team report export would never have finished. Fixed.

**Not verified.** No integration test of the new features' own flows, no screen opened in a browser, migrations not run on a database with data. Until then nothing of this goes on staging.

### 2027-01-01 · Wave 1 tested and merged: M23, M26, M28, M30, M34-C17 (D240 to D248) · REVIEW

**Changed.** Integration and browser tests for every feature of the entry above, plus M26-C03, M28-C02 and M28-C03. The webhook event `meeting.booked`. The demo company gets 10 meetings, 8 tickets, business hours and targets, which the daily job moves forward. Migrations 0102 to 0112, no new dependency.

**Bugs the tests found, fixed.**

| Where | Bug |
|---|---|
| Dialogs, whole app | After closing, the keyboard focus was lost or stayed behind the dialog |
| Booking | A page closed meanwhile answered "someone took this time" |
| Custom roles | `booking-pages.manage` was refused because of its hyphen |
| Notifications | The contract did not list tickets as a subject |
| Calendar, tickets | Lost focus after actions and layout faults at narrow widths |

| Check | Result |
|---|---|
| GitHub run 53104356392, `a373104` | Images and all four test jobs pass. `verify` stops at `api:diff` only |
| `api:diff` against `dev` | 44 added response values and 6 pattern warnings, nothing removed. The values are new events, notices and the `ticket` subject; the pattern accepts hyphens as well. Accepted: the only client is our own web app |
| Build, `lint`, `typecheck`, `architecture:check`, `api:check`, `docs:check`, `db:generate` | Pass |
| Migrations 0102 to 0112 on a copy of staging's data | Each under 1 s, row counts unchanged, row security on every new table |
| Screens | Calendar, booking, tickets, workspace setup and tags looked at in pictures |

One local run of `operator-console-browser` failed with `ERR_NETWORK_IO_SUSPENDED`: the laptop went to sleep. Repeated alone it passes.

**Demo dates.** The daily job on staging made its first real move at 00:10 UTC: "moved forward by 1 day".

**Known, not fixed.** Booking pages offer 90 days but linked calendars know 60. A meeting made by hand does not take the booking lock. Every attendee can read a visitor's details in the notes. Linked calendars can lag 30 seconds. Some settings tables show "Rows per page" while they load.

**Not verified.** Real Google and Microsoft calendars, browsers other than Chromium, screen readers.

**Try it.** Open Calendar, then Booking pages, make a page and book a time in a private window. Open Tickets, raise one and change its priority: the target time changes. Open the Security page of your own account and turn on two-step sign-in.

### 2027-01-01 · Wave 1 on staging, and what it showed · REVIEW

**Staging.** `b5b0945`, after backup `folio-20270101T082650Z`. Migrations 0102 to 0112 applied, 10 meetings and 8 tickets added to the demo company. Seen from outside as the demo visitor at 1440 and 390 px: home, calendar, tickets, deals, reports and leads load without errors. Payments are off and there are no plans there, so every workspace has the calendar and support.

**Found and fixed.**

| Found by | Problem | Now |
|---|---|---|
| GitHub, `calendar-settings-browser` | After a refusal by the server the focus did not always reach the field: it was still disabled. Seven forms had this | `useFocusRefused` in `apps/web/lib/focus.ts` moves the focus in the step that enables the field |
| Looking at staging | The demo opened on an empty calendar and 2 of 8 tickets | A demo visitor starts with a colleague's calendar and all open tickets. Other members: unchanged |
| Looking at staging | "You are a Custom role", "GMT+0" | "You have a custom role", "GMT" |
| GitHub, `operator-features` | The rollout test used random business IDs and misses its limit once in 650 runs by chance (measured over 20,000) | Fixed IDs, same limit |

| Check (local) | Result |
|---|---|
| Browser tests of the changed pages: calendar 13, its settings 10, booking 9, demo visitor 9, scoring 14, web forms 11, automation 19, routing 13 | Pass |
| `operator-features`, `ticket-queue-report` | 30 of 30 |
| Build, `lint`, `typecheck` | Pass |

### 2027-01-02 · Wave 2: platform settings, consent, segments and the faults of wave 1 · REVIEW

M34-C18 (D249), M25-C01 (D250), M27-C01 (D251) and the known faults of wave 1 (D252). Three agents built them side by side; each part was reviewed by an agent that had not written it, then tested against a real database and in Chromium at 390 and 1440 px. Migrations 0113 to 0115. Merged in `integrate/wave-2`.

**Found by review and tests, and fixed.**

| Where | Bug |
|---|---|
| Consent | An unsubscribe made while the lead was converted could be lost; a converted lead still showed "Subscribed" |
| Merge of contacts | Ended as failed when the surviving contact answered for the first time meanwhile |
| Segments | One member's very large segments made every count answer 503; a refused save on a phone showed its reason out of sight |
| Platform settings | The log cut long lists, so a blocked domain could be added unseen; the demo and old verification links led to a closed registration |
| Calendar | Linked calendars knew 60 of the 90 days a page offers; a meeting made by hand could land on a visitor's booking |
| Whole app | Tabs wrapped on a phone; focus lost after a failed confirmation |

**Found after the merge, and fixed.** With the platform's name in the settings, every change of page waited for it, so the new page stood there without a title. Only a whole page load asks for it now. The loading view for tables had changed its shape, which the new segments page did not know. Three tests did not know the new operations or did not wait for the focus.

| Check | Result |
|---|---|
| GitHub run 53174988428, `b6b339b` | `verify` and images pass. Each of the four test jobs had one failing file: `audit-browser`, `ticket-parts-browser`, `security`, `demo-visitor`. All pass after the fixes |
| Local, merged version: 20 test files of the changed parts, then 11 files again after the fixes | Pass |
| GitHub run 53178858920, `90b67bc` | Images and three test jobs pass. `data-transfer-export` failed: the test expected the UTC date in a file name that rightly carries the workspace's own date, so it fails between 18:00 and 24:00 UTC; corrected. `verify` stops at `api:diff` only: 6 times the new value `CONSENTS` in the answers about a merge. Accepted: the only client is our own web app |
| GitHub run 53181092480 | `verify` passes. `board-browser` failed once: it clicked within the 50 ms in which the drag library ignores clicks after a drop; the test now waits for that |
| Build, `lint`, `typecheck`, `architecture:check`, `api:check`, `docs:check`, `db:generate` | Pass |
| Migrations 0113 to 0115 on a copy of staging's data | Each under 1 s, row counts unchanged, row security on every new table |

**Not verified.** A real mail server with a changed sender, real Google and Microsoft calendars over 91 days, browsers other than Chromium, screen readers, a campaign's recipients (AC-MKT-002, with M27-C02).

**Known, not fixed.** The customer forms show the server's field errors without moving the focus. Plans that exist do not gain segments by themselves. Marketing pages and email texts keep the word "Folio" when the platform has another name. A very slow Outlook calendar can outlast its 10-minute lock.

**Try it.** Admin: Platform Settings, change the platform name, reload the CRM. CRM: open a contact, Consent, Change. Open Segments, make one and watch the count while you add conditions.

### 2027-01-02 · Wave 2 on staging, and segments in the demo · REVIEW

**Staging.** `90b67bc`, after backup `folio-20270101T181439Z`. Migrations 0113 to 0115 applied. Seen from outside as the demo visitor at 1440 and 390 px: home, calendar, tickets, deals, reports, leads, contacts, a contact and a ticket load without errors; no errors in the logs.

**Added.** The demo could only say that its role cannot see segments. `segments.read` (D253) shows them without a way to change them. The demo loader adds three segments and ten answers about consent, also to a demo that exists.

| Check | Result |
|---|---|
| `segments` 16, `segment-rules` 10, `tenancy-permissions` 11, `tenancy-roles` 10, `demo-data` 4, `demo-visitor` 15 | Pass |
| Browser: segments 14, demo visitor 10, shell 18, consent 13, roles 5 | Pass |
| Build, `lint`, `architecture:check`, `api:check`, `docs:check` | Pass |

**Two faults GitHub found (run 53182865030), fixed.**

| Where | Bug | Proof |
|---|---|---|
| Deleting a webhook | The message that it was deleted was lost when the list was read again before the log. Deleting a team and revoking an invitation had the same weakness | The test now holds the log back: it fails on the old build and passes on the new one |
| Email composer | After a template was chosen, the closing list could take the focus back from the message. All selects leave the focus where the choice took it now | Not reproduced locally, also not with a slowed processor; the cause comes from reading the code. The test passes on GitHub since |

| Check | Result |
|---|---|
| 16 browser test files of the changed parts and of selects in windows, build, `lint`, `typecheck` | Pass |
| GitHub run 53186716325, `8026f5c` | All six jobs pass |
| Staging `8026f5c`, after backup `folio-20270101T191849Z` | Healthy, no errors in the logs. Demo visitor at 1440 and 390 px: three segments with their counts and no way to change them, a contact's consent, and the main pages load without errors |

### 2027-01-02 · Repository README · REVIEW

The owner requested a project overview for recruiters and engineers. The [README](../README.md) now starts with the public demo and a short tour. It follows a deal change through the API, database and worker, explains the mail adapters and links to the original M22-C02 measurements. Existing setup anchors remain available to the deployment guides. Baseline `b9023f5`.

Updated `README.md` and this log. Added `docs/images/deals-board.png` and `docs/images/dashboard.png`. The screenshots show only fictional records from the read-only demo. No application, migration, dependency, requirement or release status changed.

| Check | Result |
| --- | --- |
| `pnpm.cmd docs:check` | Exit 0. Checked 112 documents, 303 requirements, 759 criteria and 230 test cases. |
| `node --test tests/release-env.test.mjs` | Exit 0. All four environment and Compose configuration tests passed. |
| `git -c safe.directory=C:/Users/hp/Documents/Projects/folio-crm diff --check` | Exit 0. Git reported working-copy line ending warnings. |
| `node -` with Playwright in Chromium | Opened Try the demo, Dashboard, Deals, Board and Reports. Verified the fictional workspace, board at 1690 × 890 and dashboard at 1440 × 900. The first board capture showed loading placeholders. The final capture waited for deal cards. |
| `node -` with local assertions | Exit 0. Confirmed the screenshot files match the captures, checked package commands and verified seven balanced disclosure sections. The first check misread a hyphenated script name and passed after correcting the check. |

For review, preview the README in GitHub, expand the dashboard, follow the demo tour and check the setup links. Local stack startup, benchmarks, application lint, build, full test suite and API checks were outside this documentation change. GitHub rendering remains unverified. No implementation blockers or new design decisions.

Uncommitted work includes the README, this log and both screenshots. The pre-existing local résumé files and tool settings are unrelated. Next step is owner review of the README.

### 2027-01-02 · M02 public website follow-up · REVIEW plan

At `aeb9092` the owner asked to refresh the landing page and show illustrative monthly prices of $0, $15 and $29 per seat in USD. This revises D219's exclusion of example prices only. D221, BR-BIL-001 and the owner decision on real prices still apply. R01 and M10-C05 (BR-IDN-012, AC-IDN-019–026) retain their access and entry rules.

- Implementation — Keep the existing artwork, navigation and account routes. Add a sales example and share a pricing comparison between the landing and pricing pages. Use the existing controls and sample plan limits.
- Security — Use only public fictional examples and local state. No authenticated plan access, checkout, billing writes, new external calls, storage, migrations or dependencies.
- QA — Test sample prices, seat boundaries, keyboard use, links, the optional demo action, zoom, reduced motion and widths from 320 to 1440 px. Inspect the rendered pages and run static checks and the web build.

### 2027-01-02 · M02 public website follow-up · REVIEW

**Result.** The homepage now pairs Folio’s paper-flight illustration with four fictional deals and a weighted forecast. Pricing in the main navigation jumps to the comparison on the homepage. The pricing route uses the same calculator and links to the existing contact form. See D255. The calculator starts at five seats and suggests the least expensive example that fits. No checkout, public billing API or data collection was added.

**Files.** Updated `apps/web/app/(marketing)/page.tsx`, `pricing/page.tsx` in that route group, `apps/web/features/marketing/home.module.css` and `navigation.tsx`. Added `pipeline-preview.tsx`, `plan-comparison.tsx` and their CSS modules in the marketing feature. Extended `tests/workspace.test.mjs` and updated `docs/decisions.md`, `docs/progress.md` and this log.

| Check | Result |
| --- | --- |
| `pnpm.cmd lint` | Exit 0 after changing the forecast control group to a fieldset and ordering the hover selectors. First run exited 1. |
| `pnpm.cmd --filter @folio/web typecheck` | Exit 0 |
| `pnpm.cmd --filter @folio/web build` | Exit 0 |
| `node --test --test-name-pattern 'web serves' tests/workspace.test.mjs` | Exit 0, both tests passed. First run exited 1 because the replay control was below the fold on phones and a header selector matched the plan headers. The test now scrolls the artwork into view and measures the site banner. |
| `node --test --test-concurrency=1 apps/api/tests/demo-visitor-browser.test.mjs apps/api/tests/registration.test.mjs` | Exit 0, 14 passed against disposable Docker services, including the demo on and off, registration, verification, sessions and password recovery |
| `pnpm.cmd architecture:check` | Exit 0, all seven tests passed |
| `node -` with the built web app and Playwright | Exit 0. Checked the mobile pricing link and menu dismissal, keyboard selection, billing anchor, pipeline and forecast, and 20 picker open/close cycles. At 200% text, no clipped controls. Inspected desktop and mobile captures in the local ignored `.turbo/folio-landing/` directory. |
| `pnpm.cmd docs:check` | Exit 0, 112 documents, 303 requirements, 759 criteria and 230 test cases |
| `git -c safe.directory=C:/Users/hp/Documents/Projects/folio-crm diff --check` | Exit 0, with Windows line ending warnings |

**Manual review.** At 320, 375, 768, 1024 and 1440 px, open `/` and switch between Pipeline (£28,600) and Forecast (£10,855). Follow Pricing. At three seats Starter is $0, at five Growth is $75 per month, and at eleven Business is $319 per month. Verify that 50 seats gives $1,450, that smaller plans explain their limits, and that the details link opens the billing questions. With reduced motion the artwork stays still. Get started still links to registration.

**Scope.** Public marketing UI only. No migrations, dependencies, authenticated module calls, new events or changes to tenant access. The public browser tests check for unexpected API and third-party requests. OpenAPI generation, permission tests for new endpoints, breaking changes and Swagger checks are inapplicable. No full repository test run, production performance measurement or assistive technology session. No deployment. The owner requested a local commit of the landing-page changes. Separate billing edits are excluded.

### 2027-01-02 · Waves 1 and 2 approved, plan prices (D254) · DONE

The owner approved waves 1 and 2 (D240 to D253) and set the plan prices: 0, 15 and 29 USD. Changed: the plan file, two sentences on the billing page that said pricing is undecided, the tests of the plan file and of the plan list, and the documents. No migration, no API change, no dependency.

| Check | Result |
|---|---|
| `node --test --test-concurrency=3` on the billing, `operator-plans`, `operator-plans-browser` and `operator-access` tests | First run: 105 of 128 pass. The admin site was not built, and `operator-plans` expected the old price of 0 in two places. After the build and with the new prices in that test, the two failed files pass: 21 of 21 and 14 of 14 |
| Builds of API, worker and web; web type check; `pnpm docs:check` | Pass |
| The other four test files that use the plan file (booking, import, feature access, suspended workspace) | 26 of 26 pass |
| `pnpm lint` | Pass |

Not done: the full suite, staging, the local database (it lacks recent migrations), a look at the two sentences in a browser, a real Stripe account. Open: plan limits, and how the free plan starts after a trial (D254).

### 2027-01-02 · Plan prices on staging (D254)

**Staging.** `fecffd0`, after backup `folio-20270102T134123Z`. No new migration. The three plans were loaded with the plan file: 0, 15 and 29 USD, still marked as samples. Billing stays off there, with no subscriptions.

**Two faults in tests that stopped GitHub, fixed.**

| Where | Bug | Proof |
|---|---|---|
| `tenancy-roles`, `tenancy-shares` | They asked for a dashboard from 2026-01-01 until today, more than 366 days since today | 21 of 21 pass with the last 365 days |
| `workspace.test.mjs` | The web server was stopped before the browser was closed, and waited for its connections: the job ran into its limit | Reproduced on Linux under load, after every step had passed. The browser closes first now |

| Check | Result |
|---|---|
| GitHub run 53303654707, `39a6da8` (differs from `fecffd0` in one test file) | All six jobs pass |
| Smoke test, public part | Pass. The signed-in part was not run |
| Chromium at 1440 and 390 px: home, pricing, and as the demo visitor home, deals, calendar, tickets, segments, reports | No errors, no overflow; the pricing page shows the three prices |

Not checked: the plans in the platform admin, which needs a staff sign-in.

## 2027-01-02 - Platform admin proxy access (D256, REVIEW)

Baseline 45d83d8. Changed infrastructure/release/{admin.caddy,compose.admin.yaml,init-env.mjs,README.md}, tests/release-env.test.mjs and the decision, progress and review records. No deployment or changes to the API, data, authentication, permissions or application network settings.

- node --test tests/release-env.test.mjs exited 0 (4 passed).
- caddy validate --config /etc/caddy/admin.caddy --adapter caddyfile exited 0 in the pinned Caddy container with an isolated network and a test domain.
- No API schema, migration or UI change. Live sign-in remains unverified pending approval. Review the deployment section 4.1 conflict and account lockout risk in D256.
- After approved rollout open /login from a previously excluded network. Expect the sign-in page. Confirm anonymous users cannot view staff data, and any configured application network policy still applies.
