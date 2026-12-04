# Progress

Status: Living document. Last updated 2026-12-04.

## At a glance

| | |
|---|---|
| **Current milestone** | M02 Authentication: built and tested, last chore awaiting owner approval |
| **Waiting on the owner** | Approve M02-C04 (password recovery). Review decisions D13 and D14 ([decisions](decisions.md)) |
| **Next chore after approval** | M03-C01: workspace and membership schema, bootstrap and switcher. Under D16 it also waits for the approved Tenancy and Audit specifications |
| **Overall** | 2 of 10 milestones complete or in final review. 6 of 40 chores DONE, 1 in REVIEW |
| **Deployed anywhere?** | No. Everything runs locally and in CI. First deployment is planned for M10 ([roadmap](MVP-IMPLEMENTATION-PLAN.md)) |

What a user can do today, locally: register, verify their email, sign in, stay signed in across tabs, sign out, and reset a forgotten password. There are no workspaces or CRM records yet.

## Milestones

| Milestone | Delivers | Status |
|---|---|---|
| M01 Foundation | Repo, local database/Redis, CI, health checks | ✅ Done (approved 2026-12-01, hosted CI passed) |
| M02 Authentication | Register, verify, sign in/out, password reset | 🟡 In review: C01–C03 approved, C04 pending |
| M03 Tenancy & roles | Workspaces, members, teams, roles, audit | Not started |
| M04 Customers & leads | Companies, contacts, leads | Not started |
| M05 Sales | Pipelines, deals, Kanban, lead conversion | Not started |
| M06 Engagement | Activity timeline, tasks, reminders | Not started |
| M07 Background jobs | Reliable reminders and emails | Not started |
| M08 Search & analytics | Filters, search, dashboard, reports | Not started |
| M09 Hardening | Security review, monitoring, load test | Not started |
| M10 Release | Deployment, backups, demo data | Not started |

## Status rules

`NOT_STARTED` → `IN_PROGRESS` → `REVIEW` → `DONE`. `BLOCKED` can occur at any point. `DONE` requires the owner's approval. An agent may only set `REVIEW`. Only one chore is active at a time. Full evidence for every review is in the [review log](review-log.md).

## Chores

| Chore | Description | Status | Approval / evidence |
|---|---|---|---|
| M01-C01 | Initialize pnpm/Turbo web/api/worker and shared packages; pin versions | DONE | Owner approved 2026-12-01 |
| M01-C02 | Docker Postgres/Redis, env validation, Drizzle pool/migration and seed tooling | DONE | Owner approved 2026-12-01 |
| M01-C03 | Health endpoints, lint/typecheck/test/build CI and fresh-clone README | DONE | Owner approved 2026-12-01. [Hosted CI run](https://github.com/Jobayer98/folio-crm/actions/runs/46677311556) passed for `60bdac2` |
| M02-C01 | Users/session/token migrations and password hashing | DONE | Owner approved 2026-12-01 |
| M02-C02 | Register/verify and local mail adapter plus client pages | DONE | Owner approval recorded in the M02-C03 review (2026-12-03) |
| M02-C03 | Login/refresh/logout, cookies/CSRF and client session handling, plus auth UI Phases 1–2 | DONE | Owner approval recorded in the M02-C04 review (2026-12-03) |
| M02-C04 | Forgot/reset UI/API, replay and rate-limit tests | REVIEW | 14 tests passed; M02 exit scenario passed. Owner review pending |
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

Non-chore work also under review: D13 (contract-first OpenAPI) and D14 (module boundaries). See [decisions](decisions.md) and their [review log entries](review-log.md).

Design program: Phase 0 (repository assessment) was approved on 2026-12-04, with D15–D17 accepted. It adds no chore and changes no code. Under D16, M03-C01 starts only after the Tenancy and Audit specifications are approved. Phase 1 (product definition) was approved on 2026-12-04 (D24). Phase 2 (global architecture) was approved on 2026-12-04 with D25–D28 accepted. Phase 3 (business workflows) was approved on 2026-12-04 (D29). Phase 4 (module specifications) is in progress: every specification M03 needs is approved (D30, D32). M03-C01 can start once D01, D02, D14 and D22 are accepted and the owned-workspace cap is set. Phase 4 is complete (D30–D37): every MVP module and workspace erasure are specified, and Post-MVP charters exist. Phase 5 (cross-cutting standards) is complete (D38, D39). Phase 6 (consistency review) is complete (D40). Phase 7 (implementation planning) is next. Phase status lives in the [design program tracker](planning/design-program.md#phase-tracker).

## Known limitations today

- Email is delivered only to the local mail catcher (Mailpit). Real email delivery arrives in M07 (decision D11).
- Performance targets have not been measured. Load testing is in M09.
- Browser testing covers Chromium only. Screen readers and other browsers have not been tested.
- `pnpm audit` reports five moderate advisories and no high or critical ones.

## Release gate

The MVP ships only when all of these hold: every item on the [release checklist](MVP-IMPLEMENTATION-PLAN.md#release-checklist) is approved, no deferred feature has been introduced, and deployment and backup-restore evidence is recorded.
