# Chore prompts — execute one chore per turn

Status: Approved 2026-12-05 (D41); title corrected by D43. Copy the global prompt plus one chore line below. Never run a whole milestone unattended. Each prompt inherits AGENTS.md and all docs. Human approval is required before advancing.

## Global prompt

You are the full-stack engineer for this CRM. Read AGENTS.md, CLAUDE.md, [docs/README.md](README.md) and [progress.md](progress.md), then the module specification sections named for the chore, the workflows and decisions they cite, the [threat model](architecture/threat-model.md) section for the milestone and the [standards index](standards/README.md). Inspect the repository. Confirm the chore's prerequisites and the specification's readiness checklist (section N); if any box the chore depends on is unchecked, stop and say which. Execute ONLY the selected chore. Before edits state plan, contract, schema and acceptance tests. Implement server and client together where applicable, with migrations, real dependency tests and UI states. Run relevant checks, update progress.md to REVIEW and append evidence and manual steps to review-log.md. Do not implement later chores or deferred features. Stop for my review. If a blocking ambiguity remains, ask one specific question; otherwise follow documented defaults. Do not deploy or commit without permission.

Every numbered prompt below inherits the [API chore checklist](openapi/README.md). For any API change, name the affected YAML files and operation IDs up front, edit and lint the contract before implementation, regenerate the bundle and client types, and report runtime, authorization, drift and breaking-change evidence plus a manual Swagger example. Keep the existing one-chore review boundary.

Every chore also inherits D14. Before editing, name the owning context, tables, public calls, event versions and transaction boundaries that apply. Report the architecture gate and any remaining coupling. M03 keeps membership policy with tenancy and audit append with audit. M04–M05 keep customer, lead and sales writes with their owners even during atomic conversion. M06–M07 verify tenant context, replay, idempotency and generation checks. M08 uses scoped owner reads or reviewed projections. M09–M10 verify isolation and compatibility without splitting the deployment. M11 keeps each module's purger with its owner, the runner and ledger in Platform, and the completion email in Tenancy (V-07).

## How to read the chore lines

Each line names: the chore, what to build, the specification sections that define it (requirements, data, operations, contracts, UI), the acceptance criteria that must pass, and prerequisites beyond the previous chore. Each criterion is owned by exactly one chore: the first one in which everything it tests exists. "Also" lists the parts of a later chore's criterion that this chore must already test for what it builds; the owning chore runs the whole criterion. The specification is the source of truth; this file never restates it. Name each automated test after its test-case ID and list the criteria it covers ([testing](testing.md#traceability)). The [traceability matrix](planning/traceability-matrix.md) shows every requirement's chore.

**Standard chore prompt.** Implement chore `<ID>` exactly as defined below and in the cited specification sections. Before editing, state the owning module, tables, public calls, events, transaction boundaries, operation IDs and the criteria you will satisfy. For API work, write and lint the module YAML first (section G is the source). Implement server and client together, with migrations, real-dependency tests and every UI state. Run lint, typecheck, architecture check, tests and build; report exact commands and results. Set the chore to REVIEW in progress.md, append evidence to review-log.md, and stop.

## M01 — Foundation (done)

M01-C01 to M01-C03 approved 2026-12-01. No further prompts.

## M02 — Authentication

M02-C01 to C04 approved (C04 on 2026-12-05, D44). Behaviour is documented in the [Identity specification](modules/identity/specification.md).

## M03 — Tenancy, roles, teams, audit and platform base

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M03-C01 | Workspaces and memberships, settings (with phone region), idempotency, rate limiter, context-keyed bootstrap policies, onboarding, switcher, general settings, app shell on shadcn/ui, Radix, Lucide, Tailwind | [Tenancy](modules/tenancy/specification.md) REQ-TEN-001–003, §F, §G (workspace operations), §J; [Platform](modules/platform/specification.md) §2, §4, §5 | AC-TEN-001–013, 052; AC-PLT-005, 007–012 | M02 approved; D01, D02, D14 accepted; owned-workspace cap set |
| M03-C02 | Shared pool and unit of work; tenant context; RLS on Tenancy tables; Identity and Health on the shared pool | Platform §1, §2; Tenancy §F | AC-PLT-001–004; AC-TEN-020–024 | D22 accepted |
| M03-C03 | Request pipeline and request IDs; role-to-permission table; visibility scope; member list and role changes; audit storage and append | Tenancy REQ-TEN-008, 011–014, §H, §I; [Audit](modules/audit/specification.md) §B–§F, §H; Platform §3; Identity REQ-IDN-011 | AC-TEN-014–019, 025–030, 048, 050, 057; AC-AUD-001–008; AC-PLT-013, 014 | — |
| M03-C04 | Teams, invitations with local delivery (D26) and the invitation-lookup policy, deactivation, last-Owner protection, members, invitations, teams and acceptance UI | Tenancy REQ-TEN-005–007, 009, 010; Identity REQ-IDN-012; [WF-02, WF-16](workflows/workspace-lifecycle.md) | AC-TEN-031–047, 049, 051; AC-PLT-006 | — |
| M03-C05 | Staging skeleton: images, Caddy, migration job, deploy and smoke tests | [Deployment](architecture/deployment.md) §1–§4 | Smoke tests pass on staging | D08 decided; D23 accepted |

## M04 — Companies, contacts and leads

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M04-C01 | Companies, archive and restore, list and detail; phone input with `libphonenumber-js` (D53) | [Customers](modules/customers/specification.md) REQ-CUS-001, 004, 005, 007, 008 | AC-CUS-001, 002, 006, 007, 015, 017, 028, 029, 032 (also the company operations of AC-CUS-031) | D03 accepted |
| M04-C02 | Contacts, email uniqueness, company link, phone input (from C01) | Customers REQ-CUS-002, 003 | AC-CUS-003–005, 008–014, 016, 018, 020, 021, 024, 025, 027, 030, 031 | — |
| M04-C03 | Leads, assignment, transitions, archive, list and detail | [Leads](modules/leads/specification.md) REQ-LEA-001–005, 007, 009 | AC-LEA-001–003, 005–014, 017, 018, 031–033 (also the read, edit, transition and assign parts of AC-LEA-015; also the lead operations of AC-LEA-034) | — |
| M04-C04 | Duplicate hints, basic filters, permission regression | Customers REQ-CUS-006; Leads REQ-LEA-006 | AC-CUS-019, 022, 023, 026; AC-LEA-004, 016 | — |

## M05 — Pipelines, deals, board and lead conversion

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M05-C01 | Pipelines, stages, settings with the template | [Sales](modules/sales/specification.md) REQ-SAL-001–003 | AC-SAL-001–005, 008, 009, 041, 045 (also the `LAST_STAGE_OF_CATEGORY` part of AC-SAL-006; the no-delete-operation, no-delete-grant and category parts of AC-SAL-046; the pipeline operations of AC-SAL-042) | D05 accepted (D64) |
| M05-C02 | Deals, deal contacts, first history entry, currency lock, detail and list | Sales REQ-SAL-004, 005, 008, 011; Tenancy REQ-TEN-004 | AC-SAL-006, 010–019, 039, 046, 047 (also the open-deal part of AC-SAL-007; the `CREATED` and `AMOUNT_CHANGED` parts of AC-SAL-048 and AC-SAL-049; the `createDeal` part of AC-SAL-051; the read part of AC-SAL-035; the deal operations of AC-SAL-042) | — |
| M05-C03 | Lead conversion, idempotency, conversion dialog | Leads REQ-LEA-008; Customers REQ-CUS-009; Sales REQ-SAL-010; [WF-10](workflows/lead-lifecycle.md#wf-10--lead-conversion) | AC-LEA-015, 019–030, 034, 035; AC-SAL-032, 033, 051 | — |
| M05-C04 | Move, close, reopen, history snapshots, `deal-won` outbox write | Sales REQ-SAL-006, 007, 009; Platform §7 (producer) | AC-SAL-007, 020, 021, 025, 026, 028–031, 043, 044, 048, 049; AC-PLT-015 (also the move, close and reopen operations of AC-SAL-042) | — |
| M05-C05 | Board, reorder and rebalance, keyboard board, concurrency tests | Sales REQ-SAL-006, 012 | AC-SAL-022–024, 027, 034–038, 040, 042, 050 | — |

## M06 — Activities, timelines, tasks and reminder scheduling

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M06-C01 | Activities and quick log | [Engagement](modules/engagement/specification.md) REQ-ENG-001, 002 | AC-ENG-001–007, 037 (also the activity part of AC-ENG-036; also the activity operations of AC-ENG-038) | — |
| M06-C02 | Timelines with W11 composition | Engagement REQ-ENG-003; Leads REQ-LEA-010; TA-2 capabilities | AC-ENG-008–013 | — |
| M06-C03 | Tasks, assignee policy, My Tasks | Engagement REQ-ENG-004–006 | AC-ENG-014–022 (also the task part of AC-ENG-036; also the task operations of AC-ENG-038) | — |
| M06-C04 | Reminders, generations, limits | Engagement REQ-ENG-007 | AC-ENG-023, 038 | — |

## M07 — Background processing, reminders, email and purges

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M07-C01 | Relay, consumers, failure records, reconciliation, relay role | Platform §7 | AC-PLT-016–023 | D07 accepted |
| M07-C02 | Reminder delivery with `deliveryAddress` | Engagement REQ-ENG-008; Tenancy §H | AC-ENG-024–031, 036 | — |
| M07-C03 | Email provider adapter; event-based verification, reset and invitation mail; production registration enabled | Platform §8; Identity REQ-IDN-013 | AC-PLT-024, 025; existing Identity criteria still pass | D11 decided |
| M07-C04 | Onboarding task handler; failed-event replay CLI | Engagement REQ-ENG-009; Platform §7 | AC-ENG-032–035 | D06 accepted |
| M07-C05 | Daily purges; Identity `purgeExpired` | Platform §9 | AC-PLT-026 | — |

## M08 — Filters, search, dashboard and reports

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M08-C01 | Query compiler, owner descriptors, query operations, filter builder | Platform §11; [Analytics](modules/analytics/specification.md) REQ-ANL-001, 002, 007 | AC-ANL-001–013 (also the query operations of AC-ANL-035) | D05 confirmed |
| M08-C02 | Owner search; global search | Analytics REQ-ANL-003 | AC-ANL-014–017, 034, 035 | — |
| M08-C03 | Report aggregates; dashboard | Analytics REQ-ANL-004 | AC-ANL-018–025, 032, 033 (also the dashboard parts of AC-ANL-029, 030) | — |
| M08-C04 | Funnel, stage duration, EXPLAIN benchmarks | Analytics REQ-ANL-005, 006 | AC-ANL-026–031 | — |

## M09 — Hardening

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M09-C01 | Security review; audit list UI | Audit REQ-AUD-004; [threat model](architecture/threat-model.md); [security gate](security.md#security-gate-for-every-chore) | AC-AUD-009–012; every threat's criteria re-run | — |
| M09-C02 | Logs, metrics, traces, alerts | [Observability](standards/observability.md) | Observability §7 checks | — |
| M09-C03 | Concurrency, failure-recovery, end-to-end and memory-profile suites | Every specification's concurrency and recovery criteria; [UI/UX](ui-ux.md#performance-and-memory-acceptance) | All criteria in categories C and R | — |
| M09-C04 | Load test and evidence-based tuning | [Non-functional targets](requirements.md#non-functional-targets) | Recorded p50, p95, p99 against targets | — |

## M10 — Production release

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M10-C01 | Production images and pipeline | [Deployment](architecture/deployment.md) §2–§4 | Image scans clean; deploy rehearsed on staging | D08 decided; D23 accepted |
| M10-C02 | Backups, restore drill, alerts, runbooks | Deployment §6, §7, §10 | Restore within the RTO, recorded | — |
| M10-C03 | Fictional demo data, README and documentation | Release checklist | Demo walkthrough works | — |
| M10-C04 | Owner-approved production deployment | Deployment §4 | Live smoke and restore evidence | Owner approval; Identity I-1 and I-2 decided |

## M11 — Customer readiness

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M11-C01 | Erasure request and cancel; completion callback; confirmation email | Tenancy REQ-TEN-015; [WF-17](workflows/workspace-lifecycle.md#wf-17--workspace-suspension-and-erasure) | AC-TEN-053–056 | Erasure waiting period set (W10) |
| M11-C02 | Erasure runner, ledger and external copy, module purgers, restore re-application | Platform §10 | AC-PLT-027–034 | Backup location (D08) |
| M11-C03 | Workspace export, only if legal review requires it | CAP-032 ([MOD-DAT charter](modules/post-mvp-charters.md#mod-dat-data-transfer)); a specification is written first | To be written with that specification | Legal review |

Milestone gate: all chores approved; run the milestone's exit gate in [MVP-IMPLEMENTATION-PLAN.md](MVP-IMPLEMENTATION-PLAN.md) and record results before starting the next milestone.
