# Codex prompts — execute one chore per turn

Copy the global prompt plus one chore prompt below. Never run a whole milestone unattended. Each prompt inherits AGENTS.md and all docs. Human approval is required before advancing.

## Global prompt

You are the full-stack engineer for this CRM. Read AGENTS.md and all docs, inspect the repository and progress. Execute ONLY the selected chore. Before edits state plan, contract, schema and acceptance tests. Implement server and client together where applicable, with migrations, real dependency tests and UI states. Run relevant checks, update progress.md to REVIEW and append evidence and manual steps to review-log.md. Do not implement later chores or deferred features. Stop for my review. If a blocking ambiguity remains, ask one specific question; otherwise follow documented defaults. Do not deploy or commit without permission.

Every numbered prompt below inherits the [API chore checklist](openapi/README.md). For any API change, name the affected YAML files and operation IDs up front, edit and lint the contract before implementation, regenerate the bundle and client types, and report runtime, authorization, drift and breaking-change evidence plus a manual Swagger example. Keep the existing one-chore review boundary.

Every chore also inherits D14. Before editing, name the owning context, tables, public calls, event versions and transaction boundaries that apply. Report the architecture gate and any remaining coupling. M03 keeps membership policy with tenancy and audit append with audit. M04–M05 keep customer, lead and sales writes with their owners even during atomic conversion. M06–M07 verify tenant context, replay, idempotency and generation checks. M08 uses scoped owner reads or reviewed projections. M09–M10 verify isolation and compatibility without splitting the deployment.

## M01 — Foundation

### M01-C01

Implement Initialize pnpm/Turbo web/api/worker and shared packages; pin versions. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M01-C01 only and stop.

### M01-C02

Implement Docker Postgres/Redis, env validation, Drizzle pool/migration and seed tooling. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M01-C02 only and stop.

### M01-C03

Implement Health endpoints, lint/typecheck/test/build CI and fresh-clone README. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M01-C03 only and stop.

Milestone gate: all chores approved; run the exit gate in MVP-IMPLEMENTATION-PLAN.md and record results before starting the next milestone.

## M02 — Authentication

### M02-C01

Implement Users/session/token migrations and password hashing. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M02-C01 only and stop.

### M02-C02

Implement Register/verify and local mail adapter plus client pages. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M02-C02 only and stop.

### M02-C03

Implement Login/refresh/logout, cookies/CSRF and client session handling. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M02-C03 only and stop.

### M02-C04

Implement Forgot/reset UI/API, replay and rate-limit tests. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M02-C04 only and stop.

Milestone gate: all chores approved; run the exit gate in MVP-IMPLEMENTATION-PLAN.md and record results before starting the next milestone.

## M03 — Tenancy and RBAC

### M03-C01

Implement Workspace/membership schema, bootstrap and switcher. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M03-C01 only and stop.

### M03-C02

Implement Tenant transaction context/RLS/composite FK tests. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M03-C02 only and stop.

### M03-C03

Implement Role/action/resource policies and audit infrastructure. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M03-C03 only and stop.

### M03-C04

Implement Invitation acceptance, deactivation, last-owner protection and team settings. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M03-C04 only and stop.

Milestone gate: all chores approved; run the exit gate in MVP-IMPLEMENTATION-PLAN.md and record results before starting the next milestone.

## M04 — Customer management

### M04-C01

Implement Companies CRUD/archive and client list/detail. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M04-C01 only and stop.

### M04-C02

Implement Contacts CRUD, company link, normalized email uniqueness and UI. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M04-C02 only and stop.

### M04-C03

Implement Lead capture/assignment/state machine and UI. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M04-C03 only and stop.

### M04-C04

Implement Duplicate suggestions, basic filters and permission regression. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M04-C04 only and stop.

Milestone gate: all chores approved; run the exit gate in MVP-IMPLEMENTATION-PLAN.md and record results before starting the next milestone.

## M05 — Sales management

### M05-C01

Implement Pipeline/stage configuration and settings UI. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M05-C01 only and stop.

### M05-C02

Implement Deal schema, contact associations, CRUD/detail UI and initial history. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M05-C02 only and stop.

### M05-C03

Implement Atomic lead conversion, idempotency, outbox and conversion dialog. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M05-C03 only and stop.

### M05-C04

Implement Move/close/reopen commands, version/history and conflict UI. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M05-C04 only and stop.

### M05-C05

Implement Kanban reorder/locking/rebalance, keyboard board and concurrency tests. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M05-C05 only and stop.

Milestone gate: all chores approved; run the exit gate in MVP-IMPLEMENTATION-PLAN.md and record results before starting the next milestone.

## M06 — Engagement

### M06-C01

Implement Activity schema/API and logging UI. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M06-C01 only and stop.

### M06-C02

Implement Authorized related timeline with converted history. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M06-C02 only and stop.

### M06-C03

Implement Tasks/assignee policy, state transitions and My Tasks UI. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M06-C03 only and stop.

### M06-C04

Implement Reminder schedule/generation/cancel UI and tests. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M06-C04 only and stop.

Milestone gate: all chores approved; run the exit gate in MVP-IMPLEMENTATION-PLAN.md and record results before starting the next milestone.

## M07 — Background jobs

### M07-C01

Implement Outbox relay leases, queue persistence and reconciliation. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M07-C01 only and stop.

### M07-C02

Implement Reminder scheduler/worker, generation checks and retry. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M07-C02 only and stop.

### M07-C03

Implement Transactional email adapter for auth/invite/reminders; local catcher tests. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M07-C03 only and stop.

### M07-C04

Implement Once-per-deal onboarding task, dedupe and failed-job replay tests. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M07-C04 only and stop.

Milestone gate: all chores approved; run the exit gate in MVP-IMPLEMENTATION-PLAN.md and record results before starting the next milestone.

## M08 — Search and analytics

### M08-C01

Implement Allowlisted nested query builder/cursors and filter UI. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M08-C01 only and stop.

### M08-C02

Implement Global search FTS/trigram and scoped UI. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M08-C02 only and stop.

### M08-C03

Implement Dashboard metrics with fixture tests and charts. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M08-C03 only and stop.

### M08-C04

Implement Forecast/funnel/stage duration SQL, report UI and EXPLAIN benchmarks. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M08-C04 only and stop.

Milestone gate: all chores approved; run the exit gate in MVP-IMPLEMENTATION-PLAN.md and record results before starting the next milestone.

## M09 — Hardening

### M09-C01

Implement Security review and audit list UI; rate limits/failure behavior. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M09-C01 only and stop.

### M09-C02

Implement Structured logs/traces/metrics and health checks. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M09-C02 only and stop.

### M09-C03

Implement Concurrency, failure recovery, E2E and browser leak profiling. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M09-C03 only and stop.

### M09-C04

Implement k6 load test, evidence-based optimization and regression review. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M09-C04 only and stop.

Milestone gate: all chores approved; run the exit gate in MVP-IMPLEMENTATION-PLAN.md and record results before starting the next milestone.

## M10 — Release

### M10-C01

Implement Production images, Caddy, private network and migration pipeline. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M10-C01 only and stop.

### M10-C02

Implement Backup/restore procedure, alerts and staging smoke tests. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M10-C02 only and stop.

### M10-C03

Implement Demo seed, README/ERD/OpenAPI and release checklist. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M10-C03 only and stop.

### M10-C04

Implement Owner-approved deployment and live smoke/restore evidence. Use the matching requirements, API/database contracts and UI/testing rules. Inspect prior approved dependencies; if missing, stop. Acceptance: the named behavior works, unauthorized/invalid inputs fail, relevant persistence invariants hold, applicable UI loading/empty/error/success states work, and tests demonstrate the behavior. Provide reproducible manual steps with expected results and changed files. Update progress for M10-C04 only and stop.

Milestone gate: all chores approved; run the exit gate in MVP-IMPLEMENTATION-PLAN.md and record results before starting the next milestone.


## Cross-cutting standards update
All chore prompts inherit security.md, validation-standards.md, engineering-standards.md and metadata-driven-design.md. Report security/validation tests, generated OpenAPI changes and reusable UI decisions before REVIEW. M04 standard descriptors, M05 dynamic stages, M08 metadata endpoint/compiler; no custom fields.
