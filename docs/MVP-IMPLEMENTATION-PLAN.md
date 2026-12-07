# MVP roadmap

Status: Approved 2026-12-05 (D41). Revised in design program Phase 7 to match the approved module specifications. Status markers removed by D43. Live status is in [progress.md](progress.md), the only status source.

## Goal

Ship a multi-tenant CRM for small businesses that runs real sales workflows end to end: capture a lead, qualify it, convert it into a customer and a deal, move the deal through a pipeline, follow up with tasks and reminders, and report on results. Each milestone delivers a working, tested vertical slice. This plan covers the MVP only. Later features are designed to charter depth by the [design program](planning/design-program.md) (D15), and each milestone starts only after its own module specifications are approved (D16).

## Scope

The MVP is capabilities CAP-001–CAP-023 in the [product scope](product/scope.md#mvp-confirmed): multi-tenancy, roles and teams, lead capture and conversion, contacts and companies, custom pipelines and a Kanban board, the activity timeline, tasks and reminders, filters and search, sales analytics and the audit log. Build-later features (custom fields, mailbox sync, workflow builder, marketing, invoicing and payments, AI scoring, customer support, mobile app, third-party integrations, subscription billing) are classified by release in the same document (D24).

Sign-in, testing, deployment and operational safeguards support the MVP. Manually logged email activities and transactional notification emails (verification, invitations, reminders) are in scope. Mailbox sync is not.

## Milestones at a glance

Size is in focused development days: estimates, not commitments. Requirement IDs refer to [requirements.md](requirements.md); every module requirement's chore is in the [traceability matrix](planning/traceability-matrix.md). Status lives only in [progress.md](progress.md).

| # | Milestone | Requirements | Size | Main risk |
|---|---|---|---|---|
| M01 | Foundation | R15 (CI) | 1–2 d | — |
| M02 | Authentication | R01 | 2–3 d | Account takeover through session or token flaws |
| M03 | Tenancy, roles, teams, audit, platform base, staging | R02, R03, R14, R15 | 4–5 d | A workspace seeing another's data; every later milestone depends on this |
| M04 | Companies, contacts, leads | R04, R05, R12 (basic) | 2–3 d | Records visible to the wrong role; duplicate contacts |
| M05 | Pipelines, deals, board, lead conversion | R06, R07, R08 | 3–4 d | Concurrency: double conversion, corrupted board or history |
| M06 | Activities, timelines, tasks, reminder scheduling | R09, R10, R11 | 2 d | Timelines leaking hidden records |
| M07 | Background processing, reminders, email, purges | R11, R01–R02 (real email) | 3–4 d | Lost or duplicated work when the worker or Redis fails |
| M08 | Filters, search, dashboard, reports | R12, R13 | 3–4 d | Wrong numbers, or filters escaping visibility |
| M09 | Hardening | R14 (audit list), R15 (monitoring) | 2–3 d | Targets missed under realistic load |
| M10 | Production release | R15 | 1–2 d | First production deploy and restore |
| M11 | Customer readiness | CAP-032, D24 G3, D25 | 2–3 d | Erasure that misses data, or brings it back after a restore |

**Total:** 25–35 focused days (was 19–29). The increase comes from scope the specifications made explicit: idempotency and the request pipeline in M03, the staging skeleton (D38), background-job purges, and the new M11. Unplanned learning and debugging come on top.

**Before real customers.** M10 delivers a deployed, demonstrable MVP in production with fictional data only. Onboarding real customers additionally requires M11 and the open legal items (jurisdiction, retention). Identity I-1 and I-2 are decided before the production deploy (D42).

## Milestone details

### M01 — Project foundation

- Monorepo with web, API and worker applications
- Local PostgreSQL and Redis via Docker Compose
- Drizzle, connection pooling, migrations and environment validation
- Lint, type checks, tests, CI and health endpoints
- Local setup documentation and seed command

Foundation also owns the OpenAPI tooling. D13 adds modular YAML contracts, bundling, generated types and baseline comparison. Its application cutover needs owner review.

**Exit gate:** a fresh clone starts locally and CI passes. Met on 2026-12-01: owner approved all three chores and [hosted CI passed](https://github.com/Jobayer98/folio-crm/actions/runs/46677311556).

### M02 — Authentication

**Tables:** `users`, `auth_sessions`, `password_reset_tokens`, `email_verification_tokens`

- Registration, Argon2id password hashing, login and logout
- Short-lived access tokens, refresh rotation, revocation and secure cookies
- Email verification and password reset with expiring, hashed, single-use tokens
- Rate limits and authentication guards
- Authentication pages; local mail catcher until production email (M07)
- Tests for expired tokens, replay, revocation and invalid credentials

**Exit gate:** a user can securely register, verify, sign in, refresh and sign out. The technical scenario passed. M02-C04 approved 2026-12-05 (D44).

### M03 — Tenancy, roles, teams, audit and platform base

| | |
|---|---|
| Objective | Private workspaces with fixed roles and teams, enforced in every request and in the database, plus the shared platform every later module uses |
| Chores | **C01** workspaces and memberships, idempotency, rate limiter, context-keyed bootstrap policies, onboarding, switcher, general settings, app shell on shadcn/ui (D38). **C02** shared pool and unit of work, tenant context, RLS on Tenancy tables, Identity and Health moved onto the pool. **C03** request pipeline and request IDs, permission table, visibility scope, member list and role changes, audit storage and append. **C04** teams, invitations (local delivery, D26), deactivation, last-Owner protection, members and teams UI. **C05** staging skeleton: images, Caddy, migration job, staging deploy and smoke tests (blocked on D08) |
| Out of scope | Erasure (M11), bulk reassignment (CAP-043), departments and custom roles (CAP-042), real email (M07) |
| Depends on | M02 approved; D01, D02, D14, D22 accepted; owned-workspace cap set (W3); D08 and D23 for C05 only (V-25, D42) |
| Requirements | REQ-TEN-001–014 (REQ-TEN-004: Tenancy's `lockCurrency` only; Sales calls it in M05); REQ-AUD-001–003, 005; REQ-PLT-001–006; REQ-IDN-011, 012 |
| Database | `workspaces`, `workspace_memberships`, `teams`, `team_members`, `invitations`, `audit_logs`, `idempotency_keys`; RLS and context-keyed policies ([Tenancy §F](modules/tenancy/specification.md#f-database-design), [Audit §F](modules/audit/specification.md#f-database-design), [Platform §2, §4](modules/platform/specification.md)) |
| API | [Tenancy §G](modules/tenancy/specification.md#g-api-design) except erasure operations |
| UI | Onboarding, workspace switcher, settings (general, members, invitations, teams), invitation acceptance, app shell |
| Security | Threat model §3; AC-TEN-050 (CSRF), AC-TEN-051 (stored XSS); RLS with the restricted app role; pool-reuse tests |
| Tests | TC-TEN-001–010, TC-AUD-001–003, TC-PLT-001–006; criteria AC-TEN-001–052, 057, AC-AUD-001–008, AC-PLT-001–014 |
| Exit gate | Two seeded workspaces cannot read, write or link each other's data through any path; every M03 criterion passes; staging (C05) deployed if hosting exists |
| Risks | RLS mistakes; bootstrap policies too broad; pipeline step skipped by a controller |
| Rollback | Additive migrations; forward fixes only; staging can be rebuilt from images |

### M04 — Companies, contacts and leads

| | |
|---|---|
| Objective | Teams capture leads and keep clean customer records within their visibility |
| Chores | **C01** companies. **C02** contacts, email uniqueness, company link, `libphonenumber-js` and phone input (D33). **C03** leads, assignment, transitions, archive. **C04** duplicate hints, basic filters, permission regression across Customers and Leads |
| Out of scope | Merge (CAP-034), import and export (CAP-030, CAP-031), custom fields, nested filters (M08) |
| Depends on | M03 complete; D03 accepted |
| Requirements | REQ-CUS-001–008; REQ-LEA-001–007, 009 |
| Database | `companies`, `contacts`, `leads` ([Customers §F](modules/customers/specification.md#f-database-design), [Leads §F](modules/leads/specification.md#f-database-design)) |
| API | [Customers §G](modules/customers/specification.md#g-api-design); [Leads §G](modules/leads/specification.md#g-api-design) except `convertLead` |
| UI | Company, contact and lead lists and details, create and edit dialogs, duplicate-hint panel, lead status control |
| Security | Threat model §3a; no total counts; escaped search text |
| Tests | TC-CUS-001–008, TC-LEA-001–005, 007, 008 |
| Exit gate | A Rep captures and qualifies a lead; authorized members manage customer records; every M04 criterion passes |
| Risks | Phone parsing edge cases; scope leaks through hints or filters |
| Rollback | Additive migrations; forward fixes only |

### M05 — Pipelines, deals, board and lead conversion

| | |
|---|---|
| Objective | Deals move through each business's own pipeline, and qualified leads convert in one safe step |
| Chores | **C01** pipelines, stages, settings with the template. **C02** deals, contacts, first history entry, currency lock, detail and list. **C03** lead conversion with idempotency and the dialog. **C04** move, close, reopen, history snapshots, `deal-won` outbox write (outbox table and `outbox.add`). **C05** board, reorder and rebalance, keyboard board, concurrency tests |
| Out of scope | Relay and consumers (M07), products and quotes, automation |
| Depends on | M04 complete; D05 accepted for stage probabilities |
| Requirements | REQ-SAL-001–013; REQ-LEA-008; REQ-CUS-009; REQ-TEN-004; REQ-PLT-010 (producer side) |
| Database | `pipelines`, `pipeline_stages`, `deals`, `deal_contacts`, `deal_history` (append-only, D64), `outbox_events`; lead converted-record FKs |
| API | [Sales §G](modules/sales/specification.md#g-api-design); `convertLead` |
| UI | Pipeline settings, deal detail, close dialog, board with list view, conversion dialog |
| Security | Threat model §3b; lock order and version checks; idempotency scope |
| Tests | TC-SAL-001–008, TC-LEA-004, 006, 007, TC-PLT-007 (producer) |
| Exit gate | Lead → contact and company → deal → won or lost works end to end with no duplicate conversion or missing history |
| Risks | Deadlocks under contention; rebalance bugs |
| Rollback | Additive migrations; forward fixes only |

### M06 — Activities, timelines, tasks and reminder scheduling

| | |
|---|---|
| Objective | Teams record what happened and plan what happens next |
| Chores | **C01** activities and quick log. **C02** timelines (W11 composition, TA-2 capabilities, `convertedLeadsFor`). **C03** tasks, assignee policy, My Tasks. **C04** reminders, generations, limits |
| Out of scope | Reminder delivery (M07), in-app notifications |
| Depends on | M05 complete |
| Requirements | REQ-ENG-001–007, 010; REQ-LEA-010 |
| Database | `activities`, `tasks`, `reminders` |
| API | [Engagement §G](modules/engagement/specification.md#g-api-design) |
| UI | Timeline, tasks panel, My Tasks, task dialog |
| Security | Threat model §3c (timeline and assignment threats) |
| Tests | TC-ENG-001–005, 007; activity and task parts of TC-ENG-008 |
| Exit gate | A Rep logs interactions, schedules follow-ups and completes tasks; timelines show only visible history |
| Risks | Timeline query cost for large companies |
| Rollback | Additive migrations; forward fixes only |

### M07 — Background processing, reminders, email and purges

| | |
|---|---|
| Objective | Work that happens later is never lost, never doubled in the database, and real email is sent |
| Chores | **C01** relay, consumers, failure records, reconciliation, relay role, worker readiness. **C02** reminder delivery with `deliveryAddress`. **C03** email provider adapter; event-based verification, reset and invitation email (D26); production registration and recovery enabled (blocked on D11). **C04** onboarding task handler and failed-event replay CLI. **C05** daily purges and Identity `purgeExpired` |
| Out of scope | Notifications, bounce handling, automation |
| Depends on | M06 complete; D06, D07, D11 accepted |
| Requirements | REQ-PLT-010–012; REQ-ENG-008, 009; REQ-IDN-013 |
| Database | `processed_events`, `event_handler_failures`; `source` columns on tasks |
| API | No new public operations |
| UI | Unassigned onboarding tasks tab; nothing else |
| Security | Threat model §3c; tenant context from persisted events |
| Tests | TC-PLT-007–010, TC-ENG-005, 006, 008 |
| Exit gate | Pending reminders and events recover after worker and Redis failures without duplicate database effects |
| Risks | Provider deliverability; duplicate emails (accepted, D07) |
| Rollback | Disable the worker to stop sending; events stay in the outbox |

### M08 — Filters, search, dashboard and reports

| | |
|---|---|
| Objective | Members find records and see honest numbers within their scope |
| Chores | **C01** query compiler (Platform §11), owner descriptors, query operations, filter builder. **C02** owner search, global search. **C03** report aggregates, dashboard. **C04** funnel, stage duration, EXPLAIN benchmarks |
| Out of scope | Saved views, exports, custom-field filters |
| Depends on | M07 complete; D05 confirmed |
| Requirements | REQ-ANL-001–007; REQ-PLT-014 |
| Database | Search indexes only from measured plans |
| API | [Analytics §G](modules/analytics/specification.md#g-api-design) |
| UI | Filter builder, header search, dashboard, reports |
| Security | Threat model §3d |
| Tests | TC-ANL-001–008, TC-PLT-011. TC-ANL-006 (EXPLAIN plans) runs in C04 and again in M09-C04 (D41) |
| Exit gate | Managers search and report on their data; fixture totals match exactly |
| Risks | Query performance at 100,000 records |
| Rollback | No schema changes beyond indexes |

### M09 — Hardening

| | |
|---|---|
| Objective | Prove security, reliability and performance before production |
| Chores | **C01** security review and audit list UI. **C02** observability per the standard. **C03** concurrency, failure-recovery, end-to-end and memory-profile suites. **C04** load test and evidence-based tuning |
| Out of scope | New features |
| Depends on | M08 complete |
| Requirements | REQ-AUD-004; R15 monitoring; non-functional targets |
| Database | Indexes from load-test evidence only |
| API | `listAuditEntries` |
| UI | Audit log |
| Security | Full threat-model review; release security gate ([security](security.md#security-gate-for-every-chore)) |
| Tests | TC-AUD-004; all suites; k6 |
| Exit gate | Critical tests pass; known security and reliability issues resolved or recorded |
| Risks | Targets missed under load |
| Rollback | Revert tuning changes |

### M10 — Production release

| | |
|---|---|
| Objective | A deployed, demonstrable MVP with tested backups |
| Chores | **C01** production images and pipeline (building on the M03 staging work). **C02** backups, restore drill, alerts, runbooks. **C03** fictional demo data, README and documentation. **C04** owner-approved deployment with live smoke and restore evidence |
| Out of scope | Real customer onboarding (M11) |
| Depends on | M09 complete; D08, D11 decided; D23 accepted; Identity I-1 and I-2 decided before C04 (V-26, D42) |
| Requirements | R15 |
| Database | None |
| API | None |
| UI | None |
| Security | Secrets, private network, headers, image scans ([deployment](architecture/deployment.md)) |
| Tests | Smoke tests; restore drill |
| Exit gate | Deployed MVP passes smoke tests and a documented restore drill |
| Risks | First production deploy |
| Rollback | Redeploy previous images; restore from backup |

### M11 — Customer readiness

| | |
|---|---|
| Objective | Everything required before real customers' data is stored |
| Chores | **C01** erasure request and cancel, Tenancy completion callback, confirmation email. **C02** erasure runner, ledger with external copy, module purgers, restore re-application. **C03** workspace export, only if legal review requires it (D24 G3) |
| Out of scope | Suspension and operator console (CAP-037) |
| Depends on | M10 complete; erasure waiting period (W10); backup location (D08); legal review of jurisdiction and retention |
| Requirements | REQ-TEN-015; REQ-PLT-013; CAP-032 |
| Database | `erasure_ledger`; `workspaces.erasure_started_at` |
| API | `requestErasure`, `cancelErasure`; export operations if required |
| UI | Erase-workspace settings page; cancel page |
| Security | Threat model §3e |
| Tests | TC-PLT-012; AC-TEN-053–056; AC-PLT-027–034 |
| Exit gate | A workspace is fully erased, survives no restore, and the Owner can cancel until the run starts |
| Risks | Missed rows; restore resurrection |
| Rollback | Erasure is irreversible by design; test on staging first |

## Release checklist

- [ ] All Build-now features work in the deployed application
- [ ] Cross-tenant reads, writes and links are rejected
- [ ] Own/team/workspace permissions apply to detail, list, search and analytics
- [ ] Concurrent lead conversion produces one result; a failed conversion rolls back
- [ ] Stale deal updates return conflicts; every creation, amount change, stage change, close and reopen has an append-only history entry (D64)
- [ ] Reminder reschedule/cancel and duplicate jobs are tested
- [ ] Critical business changes are audited
- [ ] CI, smoke tests, backup restore and deployment documentation are complete
- [ ] No Build-later feature was introduced as an MVP dependency
- [ ] Before the production deploy: D23 accepted, Identity I-1 and I-2 decided

## How each milestone is built

Confirm business rules → write migrations → implement domain and API → test with real dependencies → build UI → run acceptance checks → update docs → owner review. Tables are added only in the milestone that needs them. Security and audit tests land with each feature, not only during hardening. Agent execution rules are in [AGENTS.md](../AGENTS.md).

## Assumptions still to confirm

- Stack, timeline and single-server hosting are proposed defaults (D01, D08). A single server is not highly available.
- Once-per-deal onboarding task, explicit stage probabilities and current-state closing metrics (D05, D06) must be confirmed before they are implemented.
- One active contact per email address simplifies duplicates but blocks contacts who share an address (D03).
- Performance targets are unverified until M09 load tests.
- After M10, review the MVP before discussing any Build-later feature.
- Estimates rose from 19–29 to 25–35 focused days because the specifications made scope explicit (Phase 7). They remain estimates.
