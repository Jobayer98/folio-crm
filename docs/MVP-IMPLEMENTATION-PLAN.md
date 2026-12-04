# MVP roadmap

Status: Proposed plan, used for execution. Milestone M01 approved. Live status is in [progress.md](progress.md).

## Goal

Ship a multi-tenant CRM for small businesses that runs real sales workflows end to end: capture a lead, qualify it, convert it into a customer and a deal, move the deal through a pipeline, follow up with tasks and reminders, and report on results. Each milestone delivers a working, tested vertical slice. This plan covers the MVP only. Later features are designed to charter depth by the [design program](planning/design-program.md) (D15), and each milestone starts only after its own module specifications are approved (D16).

## Scope

The MVP is capabilities CAP-001–CAP-023 in the [product scope](product/scope.md#mvp-confirmed): multi-tenancy, roles and teams, lead capture and conversion, contacts and companies, custom pipelines and a Kanban board, the activity timeline, tasks and reminders, filters and search, sales analytics and the audit log. Build-later features (custom fields, mailbox sync, workflow builder, marketing, invoicing and payments, AI scoring, customer support, mobile app, third-party integrations, subscription billing) are classified by release in the same document (D24).

Sign-in, testing, deployment and operational safeguards support the MVP. Manually logged email activities and transactional notification emails (verification, invitations, reminders) are in scope. Mailbox sync is not.

## Milestones at a glance

Size is in focused development days. These are estimates, not commitments. Requirement IDs refer to [requirements.md](requirements.md).

| # | Milestone | Requirements | Size | Status | Main risk |
|---|---|---|---|---|---|
| M01 | Foundation | R15 (CI) | 1–2 d | ✅ Done | — |
| M02 | Authentication | R01 | 2–3 d | 🟡 In review | Session or token flaws let an attacker take over accounts |
| M03 | Tenancy, roles & teams | R02, R03, R14 (audit infrastructure) | 2–3 d | Not started | One workspace's data leaking into another. Every later milestone depends on this isolation |
| M04 | Leads, contacts & companies | R04, R05, R12 (basic filters) | 2–3 d | Not started | Duplicate contacts, or records visible to the wrong role |
| M05 | Conversion, pipelines & Kanban | R06, R07, R08 | 3–4 d | Not started | Concurrent edits causing double conversion or lost deal history. The most complex milestone |
| M06 | Activities & tasks | R09, R10, R11 (scheduling) | 1–2 d | Not started | Timeline showing activity on records the user should not see |
| M07 | Reminders & background jobs | R11 (delivery), R01/R02 (real email) | 2–3 d | Not started | Lost or duplicated reminders when a worker or Redis fails |
| M08 | Filters, search & analytics | R12, R13 | 3–4 d | Not started | Wrong report numbers, or filters bypassing permissions |
| M09 | Production hardening | R14 (audit list), R15 (monitoring) | 2–3 d | Not started | Performance targets missed under realistic load |
| M10 | Deployment & release | R15 | 1–2 d | Not started | First real deployment happens last. See risk note below |

**Total:** 19–29 focused days, roughly 4–6 full-time weeks, plus unplanned learning and debugging.

**Risk note (architect's view):** there is no staging environment until M10-C02. Hosting, HTTPS, backups and the deploy pipeline (R15) are therefore exercised for the first time at the end. Deploying a skeleton to staging earlier would surface these problems sooner. This needs an owner decision, and hosting, domain and email provider are still unselected. See [decisions](decisions.md). **Decided (D38):** deploy the M03 skeleton to staging as soon as hosting is chosen; this plan is revised in design program Phase 7.

## Milestone details

### M01 — Project foundation ✅

- [x] Monorepo with web, API and worker applications
- [x] Local PostgreSQL and Redis via Docker Compose
- [x] Drizzle, connection pooling, migrations and environment validation
- [x] Lint, type checks, tests, CI and health endpoints
- [x] Local setup documentation and seed command

Foundation also owns the OpenAPI tooling. D13 adds modular YAML contracts, bundling, generated types and baseline comparison. Its application cutover needs owner review.

**Exit gate:** a fresh clone starts locally and CI passes. Met on 2026-12-01: owner approved all three chores and [hosted CI passed](https://github.com/Jobayer98/folio-crm/actions/runs/46677311556).

### M02 — Authentication 🟡

**Tables:** `users`, `auth_sessions`, `password_reset_tokens`, `email_verification_tokens`

- [x] Registration, Argon2id password hashing, login and logout
- [x] Short-lived access tokens, refresh rotation, revocation and secure cookies
- [x] Email verification and password reset with expiring, hashed, single-use tokens
- [x] Rate limits and authentication guards
- [x] Authentication pages; local mail catcher until production email (M07)
- [x] Tests for expired tokens, replay, revocation and invalid credentials

**Exit gate:** a user can securely register, verify, sign in, refresh and sign out. The technical scenario passed. M02-C04 awaits owner approval.

### M03 — Multi-tenancy, roles & teams

**Tables:** `workspaces`, `workspace_memberships`, `teams`, `team_members`, `invitations`, `audit_logs`

- [ ] Create a workspace with its owner atomically; switch between workspaces
- [ ] Fixed roles and action/resource policies
- [ ] Invitations, membership deactivation, teams and explicit manager assignments
- [ ] Enforce active membership on every request; protect the last owner
- [ ] Tenant-scoped data access, row-level security and composite foreign keys
- [ ] Workspace switcher and team/settings screens
- [ ] Audit infrastructure, logging membership and role changes from the start
- [ ] Tests for cross-tenant reads/writes, role restrictions and inactive memberships

**Exit gate:** two seeded workspaces cannot access or link to each other's data.

### M04 — Leads, contacts & companies

**Tables:** `leads`, `contacts`, `companies`

- [ ] Company and contact create/edit/archive with ownership
- [ ] Manual lead capture, assignment and qualification
- [ ] Lead states NEW → CONTACTED → QUALIFIED; disqualify from an open state with a reason
- [ ] Duplicate suggestions within a workspace; never silently merge or overwrite
- [ ] Unique email per active contact within a workspace
- [ ] Basic list filters, pagination, detail forms and audit entries
- [ ] Tests for state transitions, ownership and tenant-safe relationships

**Exit gate:** a rep can capture and qualify a lead; authorized users can manage customer records.

### M05 — Lead conversion, custom pipelines & Kanban

**Tables:** `pipelines`, `pipeline_stages`, `deals`, `deal_contacts`, `deal_stage_history`, `idempotency_keys`, `outbox_events`

- [ ] Configurable pipelines with OPEN, WON and LOST stages; at least one active stage of each
- [ ] Deal create/edit, contact associations and one optional primary contact
- [ ] Convert a qualified lead in one transaction: lock the lead, find or create contact and optional company, optionally create a deal and its history, mark converted, write audit and event
- [ ] Safe retries: an identical retry returns the original result; a conflicting request is rejected
- [ ] Move deals with version checks, stage validation, history, audit and events
- [ ] Won/lost/reopen; loss reason required; closing values preserved
- [ ] Kanban ordering with safe concurrent reordering
- [ ] Conversion dialog, pipeline settings, deal details and drag-and-drop board
- [ ] Tests for concurrent conversion, rollback, stale updates, invalid moves and stage archival

**Exit gate:** lead → contact/company → deal → won/lost works end to end, with no duplicate conversion or missing history.

### M06 — Activity timeline & tasks

**Tables:** `activities`, `tasks`, `reminders`

- [ ] Log calls, meetings, emails and notes against exactly one CRM record
- [ ] Related customer timeline, including converted lead history, with permission checks and no duplicates
- [ ] Tasks with assignee, due date, priority, completion and cancellation; overdue is calculated
- [ ] Assignees must be active and allowed to see the target record
- [ ] Reminder schedules with reschedule and cancel
- [ ] Timeline and My Tasks pages

**Exit gate:** a rep can log interactions, schedule follow-ups and complete tasks. Reminder delivery follows in M07.

### M07 — Task reminders & reliable background jobs

**Tables:** reuses `reminders`, `outbox_events`; adds `processed_events`

- [ ] Outbox relay with bounded batches, leases and retry recovery
- [ ] Workers and due-reminder scheduling; recheck task, reminder version and recipient access before sending
- [ ] Transactional email for invitations, verification, password recovery and reminders
- [ ] One fixed automation: an onboarding task when a deal is won, at most once per deal
- [ ] Exponential backoff, bounded attempts, failed-job inspection and replay
- [ ] Idempotent database effects. Email is at-least-once, never promised exactly-once
- [ ] Durable queues and recovery of lost or stalled jobs
- [ ] Tests for duplicate deliveries, worker crashes, Redis outages and cancelled reminders

**Exit gate:** pending reminders and business events recover after temporary failures without duplicate database effects.

### M08 — Dynamic filters & sales analytics

- [ ] Safe nested AND/OR filters with limits and stable sorting
- [ ] Cursor pagination; permissions applied before any user filter
- [ ] Global search across entities, respecting permissions
- [ ] Open pipeline value, won value, win rate, lead conversion, average deal size and sales cycle
- [ ] Weighted forecast and stage-duration reports
- [ ] Dashboard, reports and reusable filter UI
- [ ] Benchmark representative queries; add indexes based on evidence
- [ ] Tests for metric definitions, date boundaries, reopened deals and visibility

**Exit gate:** managers can search and report on authorized data, with results verified against known fixtures. Metric definitions are in [requirements](requirements.md#report-definitions).

### M09 — Production hardening

- [ ] Review authorization, row-level security, CSRF, XSS, mass assignment, secrets and log redaction
- [ ] Verify audit coverage and restrict audit access
- [ ] Structured logs, request correlation, metrics and traces
- [ ] Redis-backed rate limits with defined failure behavior
- [ ] Integration, concurrency, end-to-end and failure-recovery suites
- [ ] Load-test search, deal and analytics workloads; record results
- [ ] Caching only if measurements justify it, scoped by tenant and visibility

**Exit gate:** critical tests pass; known security and reliability defects are resolved or documented.

### M10 — Deployment & MVP release

- [ ] Production Docker images behind an HTTPS reverse proxy
- [ ] Private PostgreSQL and Redis; health checks, persistent volumes and resource limits
- [ ] Migrations in a dedicated deployment step; documented rollback strategy
- [ ] Encrypted daily off-site backups, 30-day retention, restore verification
- [ ] Monitoring and alerts for errors, latency, database pool, queue age and backup failures
- [ ] Fictional demo data for two workspaces and all four roles
- [ ] README, architecture diagrams, ERD, OpenAPI, trade-offs and demo walkthrough

**Exit gate:** the deployed CRM passes smoke tests and a documented backup restore test.

## Release checklist

- [ ] All Build-now features work in the deployed application
- [ ] Cross-tenant reads, writes and links are rejected
- [ ] Own/team/workspace permissions apply to detail, list, search and analytics
- [ ] Concurrent lead conversion produces one result; a failed conversion rolls back
- [ ] Stale deal updates return conflicts; every stage change has history
- [ ] Reminder reschedule/cancel and duplicate jobs are tested
- [ ] Critical business changes are audited
- [ ] CI, smoke tests, backup restore and deployment documentation are complete
- [ ] No Build-later feature was introduced as an MVP dependency

## How each milestone is built

Confirm business rules → write migrations → implement domain and API → test with real dependencies → build UI → run acceptance checks → update docs → owner review. Tables are added only in the milestone that needs them. Security and audit tests land with each feature, not only during hardening. Agent execution rules are in [AGENTS.md](../AGENTS.md).

## Assumptions still to confirm

- Stack, timeline and single-server hosting are proposed defaults (D01, D08). A single server is not highly available.
- Once-per-deal onboarding task, explicit stage probabilities and current-state closing metrics (D05, D06) must be confirmed before they are implemented.
- One active contact per email address simplifies duplicates but blocks contacts who share an address (D03).
- Performance targets are unverified until M09 load tests.
- After M10, review the MVP before discussing any Build-later feature.
