# CRM MVP — Incremental Implementation Plan

## 1. Objective

Build a multi-tenant CRM for small businesses that demonstrates real sales workflows and strong backend engineering. Deliver a working vertical slice in each milestone. This document covers only the MVP; later features require a separate design discussion.

## 2. Scope

| Build now | Build later (not designed here) |
|---|---|
| Multi-tenancy | Custom fields |
| RBAC & teams | Email synchronization |
| Lead conversion | Workflow builder |
| Contacts & companies | Marketing campaigns |
| Custom pipelines | Invoicing |
| Kanban board | Payment integration |
| Activity timeline | AI lead scoring |
| Task reminders | Customer support |
| Dynamic filters | Mobile application |
| Sales analytics | Third-party integrations |
| Audit logs | Subscription billing |

Authentication, testing, deployment and operational safeguards are supporting MVP requirements. Manual email activity logging and transactional notification emails are included; mailbox synchronization is not.

## 3. Architecture baseline

- Frontend: Next.js, TypeScript, Tailwind CSS, shadcn/ui, TanStack Query.
- Backend: NestJS modular monolith, REST API, OpenAPI.
- Data: PostgreSQL, Drizzle ORM, Redis, BullMQ.
- Tooling: pnpm workspaces, Turborepo, Docker Compose, GitHub Actions.
- Testing: Vitest, Supertest, Testcontainers, Playwright, k6.
- Operations: Pino, OpenTelemetry, monitoring, Caddy, encrypted off-site backups.

```mermaid
flowchart LR
    Web[Next.js] --> API[NestJS API]
    API --> PG[(PostgreSQL)]
    API --> Redis[(Redis)]
    PG --> Relay[Outbox relay]
    Relay --> Redis
    Redis --> Worker[BullMQ worker]
    Worker --> PG
    Worker --> Email[Email provider]
```

```text
crm/
  apps/{web,api,worker}/
  packages/{database,contracts,config,events}/
  infrastructure/
  docs/{architecture,erd,decisions}/
  .github/workflows/
  docker-compose.yml
```

Keep modules independent through explicit service interfaces. Use repositories for persistence and domain policies for business rules; avoid generic abstractions without a concrete need.

## 4. Non-negotiable engineering rules

- Global user identity; workspace membership owns roles and record assignments.
- Owner/Admin: workspace scope; Manager: managed teams plus own records; Sales Rep: own assigned records. Unassigned records are visible to Owner/Admin only. Enforce action permissions separately from visibility.
- Every tenant-owned table has `workspace_id`; use composite foreign keys, tenant-scoped queries and PostgreSQL RLS. Set tenant context transaction-locally on the same connection; use a restricted database role. Apply scope to search, analytics, related records and jobs.
- UUID identifiers, `TIMESTAMPTZ`, `NUMERIC(18,2)` for money, one currency per workspace, selective archival.
- Critical changes write audit entries in the same transaction. Events requiring asynchronous processing also write an outbox record in that transaction.
- Use row locks for lead conversion and optimistic versions for deal edits. Use consistent lock ordering for stage configuration and Kanban moves.
- Never rely on frontend authorization, unvalidated filters, or arbitrary client-supplied update fields.

## 5. Incremental milestones

Estimates are focused development days, not commitments. Each milestone includes migrations, backend, frontend and tests where applicable.

### M01 — Project foundation (1–2 days)

- [x] Initialize monorepo, web, API and worker applications.
- [x] Configure local PostgreSQL and Redis with Docker Compose.
- [x] Set up Drizzle, connection pooling, migrations and environment validation.
- [x] Add lint, type checks, test commands, CI and health endpoints.
- [x] Document local setup and add seed command infrastructure.

Foundation owns the OpenAPI tooling. The original generator and health contract shipped in M01. D13 introduces modular YAML, deterministic bundling, generated types and baseline comparison. Each subsequent API chore maintains its module and records runtime contract and Swagger checks. The separate D13 application cutover requires owner review.

**Exit gate:** A fresh clone starts locally and CI passes.

The owner approved all three M01 chores on 2026-12-01. A fresh local clone with the pending changes applied started successfully and all seven tests passed. The exit gate remains open pending a successful hosted GitHub Actions run for the approved revision. [Verification record](progress.md#2026-12-01--m01-c03--done)

### M02 — Authentication (2–3 days)

**Tables:** `users`, `auth_sessions`, `password_reset_tokens`, `email_verification_tokens`.

- [ ] Implement registration, Argon2id password hashing, login and logout.
- [ ] Implement short-lived access tokens, refresh rotation, revocation and secure cookie handling.
- [ ] Add verification and password reset with expiring, hashed, single-use tokens.
- [ ] Add rate limits and authentication guards.
- [ ] Build authentication pages; use a local mail catcher for development until production delivery is wired.
- [ ] Test expired tokens, replay, revocation and invalid credentials.

**Exit gate:** A user can securely register, verify, sign in, refresh and sign out.

### M03 — Multi-tenancy, RBAC & teams (2–3 days)

**Tables:** `workspaces`, `workspace_memberships`, `teams`, `team_members`, `invitations`, `audit_logs`.

- [ ] Create workspace and owner membership atomically; support workspace switching.
- [ ] Implement fixed roles and action/resource policies.
- [ ] Implement invitations, membership deactivation, teams and explicit manager assignments.
- [ ] Enforce active membership on each authorized request; protect the last owner.
- [ ] Establish tenant-scoped repository conventions, RLS and composite FK patterns.
- [ ] Build workspace switcher and team/settings screens.
- [ ] Add audit infrastructure and log membership/role changes now, not at the end.
- [ ] Test cross-tenant reads/writes, role restrictions and inactive memberships.

**Exit gate:** Two seeded workspaces cannot access or link each other's data.

### M04 — Leads, contacts & companies (2–3 days)

**Tables:** `leads`, `contacts`, `companies`.

- [ ] Implement company/contact CRUD, ownership and archival.
- [ ] Implement manual lead capture, assignment and qualification.
- [ ] Enforce NEW → CONTACTED → QUALIFIED; allow disqualification from open states with a reason.
- [ ] Add tenant-scoped duplicate suggestions; do not silently merge or overwrite existing records.
- [ ] Enforce unique non-null normalized email for active contacts within a workspace (MVP assumption).
- [ ] Add basic list filters, pagination, detail forms and audit entries.
- [ ] Test state transitions, ownership and tenant-safe relationships.

**Exit gate:** A rep can capture and qualify a lead; authorized users can manage customer records.

### M05 — Lead conversion, custom pipelines & Kanban (3–4 days)

**Tables:** `pipelines`, `pipeline_stages`, `deals`, `deal_contacts`, `deal_stage_history`, `idempotency_keys`, `outbox_events`.

- [ ] Create configurable pipelines with OPEN, WON and LOST stage categories; require at least one active stage of each category.
- [ ] Implement deal CRUD, contact associations and one optional primary contact.
- [ ] Convert qualified leads in one transaction: lock lead, resolve/create contact and optional company, optionally create deal and initial history, mark converted, audit and persist event.
- [ ] Store idempotency key and request fingerprint; identical retry returns prior result, conflicting request is rejected.
- [ ] Implement deal movement with expected version, valid stage checks, history and audit/outbox writes.
- [ ] Implement won/lost/reopen commands; require loss reason and preserve closing snapshots.
- [ ] Implement Kanban ordering with integer gaps and transactional rebalance; serialize conflicting stage operations.
- [ ] Build conversion dialog, pipeline settings, deal details and drag-and-drop board.
- [ ] Test concurrent conversion, rollback, stale updates, invalid stage moves and stage archival.

**Exit gate:** Lead → contact/company → deal → won/lost works end to end, with no duplicate conversion or missing history.

### M06 — Activity timeline & tasks (1–2 days)

**Tables:** `activities`, `tasks`, `reminders`.

- [ ] Log calls, meetings, emails and notes against exactly one primary CRM record using explicit foreign keys.
- [ ] Build a related customer timeline, including converted lead history, with authorization and deduplication.
- [ ] Implement task assignment, due dates, priorities, completion and cancellation; derive overdue status from time and task state.
- [ ] Require active assignees with access to the target record.
- [ ] Persist reminder schedules and handle rescheduling/cancellation.
- [ ] Build timeline and My Tasks pages.

**Exit gate:** A rep can log interactions, schedule follow-ups and complete tasks. Actual reminder delivery follows in M07.

### M07 — Task reminders & reliable background jobs (2–3 days)

**Tables:** reuse `reminders`, `outbox_events`; add `processed_events` for consumer deduplication.

- [ ] Implement outbox relay with bounded batches, claims/leases and retry recovery.
- [ ] Implement BullMQ workers and due-reminder scheduling; revalidate task state, reminder version and recipient access before delivery.
- [ ] Wire transactional emails for invitations, verification, password recovery and reminders.
- [ ] Implement one fixed automation: create an onboarding task when a deal is won, at most once per deal.
- [ ] Add exponential backoff, jitter, bounded attempts, failed-job inspection and replay.
- [ ] Use idempotent database effects; use provider idempotency where available for external email. Do not promise exactly-once email delivery.
- [ ] Configure queue durability and reconciliation for lost or stalled jobs.
- [ ] Test duplicate deliveries, worker crashes, Redis outages and cancelled reminders.

**Exit gate:** Pending reminders and business events recover after temporary failures without duplicate database effects.

### M08 — Dynamic filters & sales analytics (3–4 days)

- [ ] Build an allowlisted, parameterized query builder with nested AND/OR, bounded complexity and stable sorting.
- [ ] Add cursor pagination with a unique tie-breaker; apply mandatory tenant and visibility predicates outside user filters.
- [ ] Add PostgreSQL full-text/trigram global search with authorization per entity.
- [ ] Implement open pipeline value, won value, win rate, lead conversion rate, average deal size and sales cycle.
- [ ] Implement weighted forecast and stage-duration reporting using aggregates, CTEs and window functions.
- [ ] Build dashboard, reports and reusable filter UI.
- [ ] Benchmark representative queries with EXPLAIN (ANALYZE, BUFFERS); add indexes based on evidence.
- [ ] Test metric definitions, date boundaries, reopened deals and visibility scope.

**Exit gate:** Managers can search and report on authorized data, with results verified against known fixtures.

### M09 — Production hardening (2–3 days)

- [ ] Review authorization, RLS, CSRF, XSS, mass assignment, secrets and log redaction.
- [ ] Verify audit coverage and restrict audit access; avoid logging secrets.
- [ ] Add structured logs, request correlation, metrics and traces.
- [ ] Add Redis-backed rate limits and define failure behavior for security-sensitive endpoints.
- [ ] Run integration, concurrency, E2E and failure-recovery suites.
- [ ] Load-test representative search, deal and analytics workloads; record measured results.
- [ ] Add caching only if measurements justify it; include tenant and visibility scope in cache design.

**Exit gate:** Critical tests pass; known security and reliability defects are resolved or explicitly documented.

### M10 — Deployment & MVP release (1–2 days)

- [ ] Build production Docker images and deploy behind HTTPS reverse proxy.
- [ ] Keep PostgreSQL and Redis private; configure health checks, persistent volumes and resource limits.
- [ ] Run migrations through a dedicated deployment step; document compatible rollback strategy.
- [ ] Configure encrypted daily off-site backups, 30-day retention and restore verification.
- [ ] Configure monitoring and alerts for errors, latency, database pool, queue age and backup failures.
- [ ] Seed fictional demo data for two workspaces and all four roles.
- [ ] Publish README, architecture diagrams, ERD, OpenAPI, trade-offs and demo walkthrough.

**Exit gate:** The deployed CRM passes smoke tests and a documented backup restore test.

## 6. API baseline

Tenant routes use `/api/v1/workspaces/:workspaceId` as their prefix. The following are representative routes, not a complete OpenAPI contract.

| Module | Operations |
|---|---|
| Auth | register, login, refresh, logout, verify, reset |
| Workspace | create, list, invite, accept invitation, manage memberships/teams |
| Leads | CRUD, `POST /leads/:id/assign`, `/transition`, `/convert` |
| Contacts & companies | CRUD, archive, list/search |
| Pipelines | CRUD, stage configuration and ordering |
| Deals | CRUD, `POST /deals/:id/move`, `/reorder`, `/reopen`, `GET /deals/:id/history` |
| Activities & tasks | log, timeline, assign, complete, cancel, schedule reminder |
| Reports | search, filter, dashboard, funnel, stage duration |
| Audit | authorized paginated audit listing |

Use 401 for unauthenticated requests, 403 for denied actions, 404 for missing tenant-scoped resources, 409 for concurrency/idempotency conflicts and 429 for rate limits. Document validation errors consistently.

## 7. Reporting decisions to finalize before M08

| Metric | Proposed MVP definition |
|---|---|
| Open pipeline | Sum of current open deal amounts |
| Won value | Sum of currently won deals closed in selected period; booked value, not cash collected |
| Win rate | Won / (won + lost) for currently closed deals in period |
| Lead conversion | Converted leads / leads created in selected cohort, as of report time |
| Average deal size | Won value / won count |
| Sales cycle | Average time from deal creation to current winning close |
| Weighted forecast | Sum of open amount × stage probability; require explicit probability for open stages |
| Stage duration | Time between stage-history entries, including repeated visits |

Use workspace timezone for reporting boundaries and define zero-denominator results explicitly. Current-state reports can change after reopening; immutable historical closing-event reporting is a separate metric, not silently mixed into these totals.

## 8. Release acceptance checklist

- [ ] All eleven Build now features work in the deployed application.
- [ ] Cross-tenant reads, writes and foreign-key links are rejected.
- [ ] Own/team/workspace permissions apply to detail, list, search and analytics endpoints.
- [ ] Concurrent lead conversion produces one result; failed conversion rolls back.
- [ ] Stale deal updates return conflicts; every stage transition has history.
- [ ] Reminder rescheduling/cancellation and duplicate jobs are tested.
- [ ] Critical business changes are auditable.
- [ ] CI, smoke tests, backup restore and deployment documentation are complete.
- [ ] No Build later feature has been introduced as an MVP dependency.

## 9. Execution rules

For each milestone: confirm business rules → write migrations → implement domain/API → test with real dependencies → build UI → run acceptance checks → update docs → commit. Do not build every table upfront. Add security and audit tests as each feature lands, not only during hardening.

Estimated total: 19–29 focused development days (approximately 4–6 full-time working weeks), excluding unexpected learning/debugging time. Initial targets from the design: 100 workspaces, 50 employees per workspace, 100k CRM records per workspace, 100 concurrent system users, standard API p95 under 300 ms. These are unverified targets, not capacity guarantees. Initial recovery objectives: RPO 24 hours, RTO 2 hours, subject to restore testing.

## 10. Assumptions and deferred decisions

- The stack, timeline and single-VPS topology are proposed defaults from the design; single VPS is not highly available.
- The 19 core tables are supplemented by authentication and reliability tables. Exact columns, constraints and API contracts are finalized per milestone.
- This plan proposes once-per-deal onboarding automation, explicit open-stage probabilities and current-state closing metrics to resolve earlier design ambiguities; confirm before implementing those rules.
- Unique active contact email simplifies duplicate handling but limits shared-email contacts.
- No implementation, deployment or performance validation has been performed by creating this plan.
- After M10, review the MVP and discuss the Build later features individually. Do not design or implement them until their requirements and priority are agreed.

**Next action:** Record the passing hosted CI run for M01 before starting M02.
