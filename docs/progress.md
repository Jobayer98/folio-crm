# Progress tracker
Initial state: NOT_STARTED; no repository implementation verified. Statuses: NOT_STARTED, IN_PROGRESS, BLOCKED, REVIEW, DONE (human approved). Only one active chore.
| Chore | Description | Status | Evidence / approval |
|---|---|---|---|
| M01-C01 | Initialize pnpm/Turbo web/api/worker and shared packages; pin versions | REVIEW | Frozen install, 3 app type checks, 3 builds and 3 runtime smoke tests passed. Awaiting owner review. |
| M01-C02 | Docker Postgres/Redis, env validation, Drizzle pool/migration and seed tooling | NOT_STARTED | — |
| M01-C03 | Health endpoints, lint/typecheck/test/build CI and fresh-clone README | NOT_STARTED | — |
| M02-C01 | Users/session/token migrations and password hashing | NOT_STARTED | — |
| M02-C02 | Register/verify and local mail adapter plus client pages | NOT_STARTED | — |
| M02-C03 | Login/refresh/logout, cookies/CSRF and client session handling | NOT_STARTED | — |
| M02-C04 | Forgot/reset UI/API, replay and rate-limit tests | NOT_STARTED | — |
| M03-C01 | Workspace/membership schema, bootstrap and switcher | NOT_STARTED | — |
| M03-C02 | Tenant transaction context/RLS/composite FK tests | NOT_STARTED | — |
| M03-C03 | Role/action/resource policies and audit infrastructure | NOT_STARTED | — |
| M03-C04 | Invitation acceptance, deactivation, last-owner protection and team settings | NOT_STARTED | — |
| M04-C01 | Companies CRUD/archive and client list/detail | NOT_STARTED | — |
| M04-C02 | Contacts CRUD, company link, normalized email uniqueness and UI | NOT_STARTED | — |
| M04-C03 | Lead capture/assignment/state machine and UI | NOT_STARTED | — |
| M04-C04 | Duplicate suggestions, basic filters and permission regression | NOT_STARTED | — |
| M05-C01 | Pipeline/stage configuration and settings UI | NOT_STARTED | — |
| M05-C02 | Deal schema, contact associations, CRUD/detail UI and initial history | NOT_STARTED | — |
| M05-C03 | Atomic lead conversion, idempotency, outbox and conversion dialog | NOT_STARTED | — |
| M05-C04 | Move/close/reopen commands, version/history and conflict UI | NOT_STARTED | — |
| M05-C05 | Kanban reorder/locking/rebalance, keyboard board and concurrency tests | NOT_STARTED | — |
| M06-C01 | Activity schema/API and logging UI | NOT_STARTED | — |
| M06-C02 | Authorized related timeline with converted history | NOT_STARTED | — |
| M06-C03 | Tasks/assignee policy, state transitions and My Tasks UI | NOT_STARTED | — |
| M06-C04 | Reminder schedule/generation/cancel UI and tests | NOT_STARTED | — |
| M07-C01 | Outbox relay leases, queue persistence and reconciliation | NOT_STARTED | — |
| M07-C02 | Reminder scheduler/worker, generation checks and retry | NOT_STARTED | — |
| M07-C03 | Transactional email adapter for auth/invite/reminders; local catcher tests | NOT_STARTED | — |
| M07-C04 | Once-per-deal onboarding task, dedupe and failed-job replay tests | NOT_STARTED | — |
| M08-C01 | Allowlisted nested query builder/cursors and filter UI | NOT_STARTED | — |
| M08-C02 | Global search FTS/trigram and scoped UI | NOT_STARTED | — |
| M08-C03 | Dashboard metrics with fixture tests and charts | NOT_STARTED | — |
| M08-C04 | Forecast/funnel/stage duration SQL, report UI and EXPLAIN benchmarks | NOT_STARTED | — |
| M09-C01 | Security review and audit list UI; rate limits/failure behavior | NOT_STARTED | — |
| M09-C02 | Structured logs/traces/metrics and health checks | NOT_STARTED | — |
| M09-C03 | Concurrency, failure recovery, E2E and browser leak profiling | NOT_STARTED | — |
| M09-C04 | k6 load test, evidence-based optimization and regression review | NOT_STARTED | — |
| M10-C01 | Production images, Caddy, private network and migration pipeline | NOT_STARTED | — |
| M10-C02 | Backup/restore procedure, alerts and staging smoke tests | NOT_STARTED | — |
| M10-C03 | Demo seed, README/ERD/OpenAPI and release checklist | NOT_STARTED | — |
| M10-C04 | Owner-approved deployment and live smoke/restore evidence | NOT_STARTED | — |
## Review log template
Date / chore / status / files / migration / commands and results / manual steps and expected outcomes / known issues / decision IDs / human approval / next chore.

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

Repository lint and CI belong to M01-C03. Runtime checks cover startup only. Performance targets remain unmeasured. Human approval is pending under D10. Next proposed chore after approval is M01-C02.
## Release gate
All original MVP checklist items approved; no deferred scope; deployment and restore evidence recorded.
