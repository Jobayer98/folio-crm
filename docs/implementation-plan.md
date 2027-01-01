# Implementation plan

Status: Living plan, the only one. Every milestone is approved: M01 to M13 by D41, D117, D119 and D121; M14 to M33 by D150, which accepted D129 to D149. All are pre-approved for autonomous delivery (D84, D150). Live status is in [progress.md](progress.md); decisions in [decisions.md](decisions.md); open owner questions in the [readiness checklist](governance/readiness-checklist.md).

## Scope

The MVP is capabilities CAP-001 to CAP-023 in the [product scope](product/scope.md#mvp-confirmed). Everything after it is grouped in waves in the same document. Each milestone is a working, tested slice. Milestone IDs are stable names, not the order: **build in the order below**. Current target (D151): M12, M13, then M14 to M20; M11-C02 and M24 follow M20.

## Build order

| # | Wave | Milestone | Specification |
|---|---|---|---|
| 1 | MVP | [M01 Foundation](#m01--foundation) | Approved |
| 2 | MVP | [M02 Authentication](#m02--authentication) | Approved |
| 3 | MVP | [M03 Tenancy, roles, teams, audit, platform base](#m03--tenancy-roles-teams-audit-and-platform-base) | Approved |
| 4 | MVP | [M04 Companies, contacts, leads](#m04--companies-contacts-and-leads) | Approved |
| 5 | MVP | [M05 Pipelines, deals, board, conversion](#m05--pipelines-deals-board-and-lead-conversion) | Approved |
| 6 | MVP | [M06 Activities, timelines, tasks](#m06--activities-timelines-tasks-and-reminder-scheduling) | Approved |
| 7 | MVP | [M07 Background jobs, reminders, email, purges](#m07--background-processing-reminders-email-and-purges) | Approved |
| 8 | MVP | [M08 Filters, search, dashboard, reports](#m08--filters-search-dashboard-and-reports) | Approved |
| 9 | MVP | [M09 Hardening](#m09--hardening) | Approved |
| 10 | MVP | [M10 Production release](#m10--production-release) | Approved |
| 11 | MVP | [M11 Customer readiness (erasure)](#m11--customer-readiness) | Approved |
| 12 | Foundation and billing | [M12 Post-MVP platform pieces](#m12--post-mvp-foundation) | Approved (D117) |
| 13 | Foundation and billing | [M24 Billing and plan limits](#m24--billing) | Accepted (D140, D149, D150) |
| 14 | Lead capture | [M13 Integrations and lead capture](#m13--lead-capture) | Approved (D119, D121) |
| 15 | W1 Data and organization | [M14 Customization](#m14--customization) | Accepted (D129, D150) |
| 16 | W1 Data and organization | [M15 Import and export](#m15--data-transfer) | Accepted (D130, D150) |
| 17 | W1 Data and organization | [M16 Merge, reassignment, roles, sharing](#m16--merge-reassignment-and-organization) | Accepted (D131, D150) |
| 18 | W2 Communication | [M17 Files and notifications](#m17--files-and-notifications) | Accepted (D132, D150) |
| 19 | W2 Communication | [M18 Email conversations](#m18--conversations) | Accepted (D133, D150) |
| 20 | W3 Acquisition | [M19 Forms, public API, scoring](#m19--forms-public-api-and-scoring) | Accepted (D134, D150) |
| 21 | W4 Automation and selling | [M20 Automation and routing](#m20--automation-and-routing) | Accepted (D135, D150) |
| 22 | W4 Automation and selling | [M21 Products, quotes, targets](#m21--sales-operations) | Accepted (D136, D150) |
| 23 | W4 Automation and selling | [M22 Release readiness](#m22--release-readiness) | Accepted (D137, D150) |
| 24 | E1 Sign-in and messaging | [M23 Two-step sign-in (MFA)](#m23--multi-factor-authentication) | Accepted (D139, D150) |
| 25 | E1 Sign-in and messaging | [M25 WhatsApp and templates](#m25--whatsapp) | Accepted (D141, D150) |
| 26 | E2 Meetings and marketing | [M26 Calendar and booking](#m26--calendar) | Accepted (D142, D150) |
| 27 | E2 Meetings and marketing | [M27 Marketing campaigns](#m27--marketing) | Accepted (D143, D150) |
| 28 | E3 Service and growth | [M28 Support tickets](#m28--support) | Accepted (D144, D150) |
| 29 | E3 Service and growth | [M29 Invoices and payments](#m29--invoices) | Accepted (D145, D150) |
| 30 | E3 Service and growth | [M30 Team report and webhooks](#m30--team-report-and-webhooks) | Accepted (D146, D150) |
| 31 | E3 Service and growth | [M31 AI assistant](#m31--ai-assistant) | Accepted (D147, D150) |
| 32 | E3 Service and growth | [M32 Website builder](#m32--website-builder) | Accepted (D148, D150) |
| 33 | E3 Service and growth | [M33 Expansion release readiness](#m33--expansion-release-readiness) | Accepted (D138, D150) |
| 34 | Operator console | [M34 Operator console](#m34--operator-console) | Phase 1 done (2026-12-26). Phase 2: C08 (D217), C09 (D218), C10 (D220) and C11 (D223) done (2026-12-31); disputed payments (D233) and the notices about them (D234, D235) done. Phase 3: C12 (D224), C13 (D225), C14 (D226) and C15 (D227) done (2026-12-31). Phase 4: C16 (D228) done (2026-12-31) |

Release to real customers needs M10, M11 and M24 (billing), plus the legal answers (W10). Releasing after each wave or only after W4 is the owner's choice at each wave's end (D137).

## How to run a chore

Copy the standard prompt and one chore line. One chore per turn; under the standing approval (D84, [autonomous delivery](governance/autonomous-delivery.md)) the agent may continue to the next chore after recording evidence.

**Standard prompt.** Read AGENTS.md, CLAUDE.md, [docs/README.md](README.md) and [progress.md](progress.md), then the specification sections, workflows, decisions and [threat model](architecture/threat-model.md) section the chore cites, and the [standards index](standards/README.md). Confirm the prerequisites and the specification's readiness (section N); stop and say which box is unchecked if one is. Before editing, state the owning module, tables, public calls, events, transaction boundaries, operation IDs and criteria. For API work, write and lint the module YAML first ([API chore checklist](openapi/README.md)), then regenerate the bundle and client types. Build server and client together, with migrations, real-dependency tests and every UI state. Run lint, typecheck, architecture check, tests and build; report exact commands and results. Set the chore to REVIEW in progress.md, append evidence and manual steps to [review-log.md](review-log.md), and stop. Never deploy or commit without permission.

### How to read the chore lines

Each line gives the chore, what to build, the specification sections that define it, the acceptance criteria that must pass, and prerequisites beyond the previous chore. Each criterion is owned by exactly one chore: the first in which everything it tests exists. "Also" lists parts of a later chore's criterion this chore must already test. The specification is the source of truth; this plan never restates it. Name each test after its test-case ID ([testing](testing.md#traceability)). The [traceability matrix](planning/traceability-matrix.md) maps every requirement to its chore.

**Milestone gate.** All chores approved, the milestone's "Done when" holds, and the results are recorded before the next milestone starts.

## Start now (no specification needed)

| # | Task | Who |
|---|---|---|
| P1 | Meta business app, App Review and Business Verification for lead ads and WhatsApp ([note](integrations/providers/meta-lead-ads.md)) | Owner |
| P2 | Google Cloud OAuth app (Gmail, Calendar) and Google Ads developer access | Owner |
| P3 | Microsoft app registration (Outlook mail and calendar) | Owner |
| P4 | Provider verification notes: Gmail, Microsoft, WhatsApp, Google and Microsoft calendars | Agent, before each adapter chore |
| P5 | TikTok For Business developer app with the lead scopes ([note](integrations/providers/tiktok-lead-generation.md)) | Owner |
| P6 | Pricing: plans, prices, limits, trial and grace; payment provider (blocks M24) | Owner |

## MVP

### M01 — Foundation

**Done when.** A fresh clone starts locally and CI passes. Met on 2026-12-01: owner approved all three chores and [hosted CI passed](https://github.com/Jobayer98/folio-crm/actions/runs/46677311556).

### M02 — Authentication

**Done when.** A user can securely register, verify, sign in, refresh and sign out. M02-C01 to C04 approved (C04 on 2026-12-05, D44). Behaviour is documented in the [Identity specification](modules/identity/specification.md).

### M03 — Tenancy, roles, teams, audit and platform base

**Goal.** Private workspaces with fixed roles and teams, enforced in every request and in the database, plus the shared platform every later module uses.
**Not in it.** Erasure (M11), bulk reassignment (CAP-043), departments and custom roles (CAP-042), real email (M07).
**Done when.** Two seeded workspaces cannot read, write or link each other's data through any path; every M03 criterion passes; staging (C05) deployed if hosting exists.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M03-C01 | Workspaces and memberships, settings (with phone region), idempotency, rate limiter, context-keyed bootstrap policies, onboarding, switcher, general settings, app shell on shadcn/ui, Radix, Lucide, Tailwind | [Tenancy](modules/tenancy/specification.md) REQ-TEN-001–003, §F, §G (workspace operations), §J; [Platform](modules/platform/specification.md) §2, §4, §5 | AC-TEN-001–013, 052; AC-PLT-005, 007–012 | M02 approved; D01, D02, D14 accepted; owned-workspace cap set |
| M03-C02 | Shared pool and unit of work; tenant context; RLS on Tenancy tables; Identity and Health on the shared pool | Platform §1, §2; Tenancy §F | AC-PLT-001–004; AC-TEN-020–024 | D22 accepted |
| M03-C03 | Request pipeline and request IDs; role-to-permission table; visibility scope; member list and role changes; audit storage and append | Tenancy REQ-TEN-008, 011–014, §H, §I; [Audit](modules/audit/specification.md) §B–§F, §H; Platform §3; Identity REQ-IDN-011 | AC-TEN-014–019, 025–030, 048, 050, 057; AC-AUD-001–008; AC-PLT-013, 014 | — |
| M03-C04 | Teams, invitations with local delivery (D26) and the invitation-lookup policy, deactivation, last-Owner protection, members, invitations, teams and acceptance UI | Tenancy REQ-TEN-005–007, 009, 010; Identity REQ-IDN-012; [WF-02, WF-16](workflows/workspace-lifecycle.md) | AC-TEN-031–047, 049, 051; AC-PLT-006 | — |
| M03-C05 | Staging skeleton: images, Caddy, migration job, deploy and smoke tests | [Deployment](architecture/deployment.md) §1–§4 | Smoke tests pass on staging | D08 decided; D23 accepted |

### M04 — Companies, contacts and leads

**Goal.** Teams capture leads and keep clean customer records within their visibility.
**Not in it.** Merge (CAP-034), import and export (CAP-030, CAP-031), custom fields, nested filters (M08).
**Done when.** A Rep captures and qualifies a lead; authorized members manage customer records; every M04 criterion passes.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M04-C01 | Companies, archive and restore, list and detail; phone input with `libphonenumber-js` (D53) | [Customers](modules/customers/specification.md) REQ-CUS-001, 004, 005, 007, 008 | AC-CUS-001, 002, 006, 007, 015, 017, 028, 029, 032 (also the company operations of AC-CUS-031) | D03 accepted |
| M04-C02 | Contacts, email uniqueness, company link, phone input (from C01) | Customers REQ-CUS-002, 003 | AC-CUS-003–005, 008–014, 016, 018, 020, 021, 024, 025, 027, 030, 031 | — |
| M04-C03 | Leads, assignment, transitions, archive, list and detail | [Leads](modules/leads/specification.md) REQ-LEA-001–005, 007, 009 | AC-LEA-001–003, 005–014, 017, 018, 031–033 (also the read, edit, transition and assign parts of AC-LEA-015; also the lead operations of AC-LEA-034) | — |
| M04-C04 | Duplicate hints, basic filters, permission regression | Customers REQ-CUS-006; Leads REQ-LEA-006 | AC-CUS-019, 022, 023, 026; AC-LEA-004, 016 | — |

### M05 — Pipelines, deals, board and lead conversion

**Goal.** Deals move through each business's own pipeline, and qualified leads convert in one safe step.
**Not in it.** Relay and consumers (M07), products and quotes, automation.
**Done when.** Lead → contact and company → deal → won or lost works end to end with no duplicate conversion or missing history.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M05-C01 | Pipelines, stages, settings with the template | [Sales](modules/sales/specification.md) REQ-SAL-001–003 | AC-SAL-001–005, 008, 009, 041, 045 (also the `LAST_STAGE_OF_CATEGORY` part of AC-SAL-006; the no-delete-operation, no-delete-grant and category parts of AC-SAL-046; the pipeline operations of AC-SAL-042) | D05 accepted (D64) |
| M05-C02 | Deals, deal contacts, first history entry, currency lock, detail and list | Sales REQ-SAL-004, 005, 008, 011; Tenancy REQ-TEN-004 | AC-SAL-006, 010–019, 039, 046, 047 (also the open-deal part of AC-SAL-007; the `CREATED` and `AMOUNT_CHANGED` parts of AC-SAL-048 and AC-SAL-049; the `createDeal` part of AC-SAL-051; the read part of AC-SAL-035; the deal operations of AC-SAL-042) | — |
| M05-C03 | Lead conversion, idempotency, conversion dialog | Leads REQ-LEA-008; Customers REQ-CUS-009; Sales REQ-SAL-010; [WF-10](workflows/lead-lifecycle.md#wf-10--lead-conversion) | AC-LEA-015, 019–030, 034, 035; AC-SAL-032, 033, 051 | — |
| M05-C04 | Move, close, reopen, history snapshots, `deal-won` outbox write | Sales REQ-SAL-006, 007, 009; Platform §7 (producer) | AC-SAL-007, 020, 021, 025, 026, 028–031, 043, 044, 048, 049; AC-PLT-015 (also the move, close and reopen operations of AC-SAL-042) | — |
| M05-C05 | Board, reorder and rebalance, keyboard board, concurrency tests | Sales REQ-SAL-006, 012 | AC-SAL-022–024, 027, 034–038, 040, 042, 050 | — |

### M06 — Activities, timelines, tasks and reminder scheduling

**Goal.** Teams record what happened and plan what happens next.
**Not in it.** Reminder delivery (M07), in-app notifications.
**Done when.** A Rep logs interactions, schedules follow-ups and completes tasks; timelines show only visible history.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M06-C01 | Activities and quick log | [Engagement](modules/engagement/specification.md) REQ-ENG-001, 002 | AC-ENG-001–007, 037 (also the activity part of AC-ENG-036; also the activity operations of AC-ENG-038) | — |
| M06-C02 | Timelines with W11 composition | Engagement REQ-ENG-003; Leads REQ-LEA-010; TA-2 capabilities | AC-ENG-008–013 | — |
| M06-C03 | Tasks, assignee policy, My Tasks | Engagement REQ-ENG-004–006 | AC-ENG-014–022 (also the task part of AC-ENG-036; also the task operations of AC-ENG-038) | — |
| M06-C04 | Reminders, generations, limits | Engagement REQ-ENG-007 | AC-ENG-023, 038 | — |

### M07 — Background processing, reminders, email and purges

**Goal.** Work that happens later is never lost, never doubled in the database, and real email is sent.
**Not in it.** Notifications, bounce handling, automation.
**Done when.** Pending reminders and events recover after worker and Redis failures without duplicate database effects.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M07-C01 | Relay, consumers, failure records, reconciliation, relay role | Platform §7 | AC-PLT-016–023 | D07 accepted |
| M07-C02 | Reminder delivery with `deliveryAddress` | Engagement REQ-ENG-008; Tenancy §H | AC-ENG-024–031, 036 | — |
| M07-C03 | Email provider adapter; event-based verification, reset and invitation mail; production registration enabled | Platform §8; Identity REQ-IDN-013 | AC-PLT-024, 025; existing Identity criteria still pass | D11 decided |
| M07-C04 | Onboarding task handler; failed-event replay CLI | Engagement REQ-ENG-009; Platform §7 | AC-ENG-032–035 | D06 accepted |
| M07-C05 | Daily purges; Identity `purgeExpired` | Platform §9 | AC-PLT-026 | — |

### M08 — Filters, search, dashboard and reports

**Goal.** Members find records and see honest numbers within their scope.
**Not in it.** Saved views, exports, custom-field filters.
**Done when.** Managers search and report on their data; fixture totals match exactly.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M08-C01 | Query compiler, owner descriptors, query operations, filter builder | Platform §11; [Analytics](modules/analytics/specification.md) REQ-ANL-001, 002, 007 | AC-ANL-001–013 (also the query operations of AC-ANL-035) | D05 confirmed |
| M08-C02 | Owner search; global search | Analytics REQ-ANL-003 | AC-ANL-014–017, 034, 035 | — |
| M08-C03 | Report aggregates; dashboard | Analytics REQ-ANL-004 | AC-ANL-018–025, 032, 033 (also the dashboard parts of AC-ANL-029, 030) | — |
| M08-C04 | Funnel, stage duration, EXPLAIN benchmarks | Analytics REQ-ANL-005, 006 | AC-ANL-026–031 | — |

### M09 — Hardening

**Goal.** Prove security, reliability and performance before production.
**Not in it.** New features.
**Done when.** Critical tests pass; known security and reliability issues resolved or recorded.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M09-C01 | Security review; audit list UI | Audit REQ-AUD-004; [threat model](architecture/threat-model.md); [security gate](security.md#security-gate-for-every-chore) | AC-AUD-009–012; every threat's criteria re-run | — |
| M09-C02 | Logs, metrics, traces, alerts | [Observability](standards/observability.md) | Observability §7 checks | — |
| M09-C03 | Concurrency, failure-recovery, end-to-end and memory-profile suites | Every specification's concurrency and recovery criteria; [UI/UX](ui-ux.md#performance-and-memory-acceptance) | All criteria in categories C and R | — |
| M09-C04 | Load test and evidence-based tuning | [Non-functional targets](requirements.md#non-functional-targets) | Recorded p50, p95, p99 against targets | — |

### M10 — Production release

**Goal.** A deployed, demonstrable MVP with tested backups.
**Not in it.** Real customer onboarding (M11).
**Done when.** Deployed MVP passes smoke tests and a documented restore drill.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M10-C01 | Production images and pipeline | [Deployment](architecture/deployment.md) §2–§4 | Image scans clean; deploy rehearsed on staging | D08 decided; D23 accepted |
| M10-C02 | Backups, restore drill, alerts, runbooks | Deployment §6, §7, §10 | Restore within the RTO, recorded | — |
| M10-C03 | Fictional demo data, README and documentation | Release checklist | Demo walkthrough works | — |
| M10-C04 | Owner-approved production deployment | Deployment §4 | Live smoke and restore evidence | Owner approval; Identity I-1 and I-2 decided |
| M10-C05 | "Try the demo" with a read-only account | Identity BR-IDN-012, D238 | AC-IDN-019–026 | M10-C03 |

### M11 — Customer readiness

**Goal.** Everything required before real customers' data is stored.
**Not in it.** Suspension and operator console (CAP-037).
**Done when.** A workspace is fully erased, survives no restore, and the Owner can cancel until the run starts.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M11-C01 | Erasure request and cancel; completion callback; confirmation email | Tenancy REQ-TEN-015; [WF-17](workflows/workspace-lifecycle.md#wf-17--workspace-suspension-and-erasure) | AC-TEN-053–056 | Erasure waiting period set (W10) |
| M11-C02 | Erasure runner, ledger and external copy, module purgers, restore re-application | Platform §10 | AC-PLT-027–034 | Backup location (D08) |
| M11-C03 | Workspace export, only if legal review requires it | CAP-032 ([MOD-DAT charter](modules/post-mvp-charters.md#mod-dat-data-transfer)); a specification is written first | To be written with that specification | Legal review |

## Foundation and billing

### M12 — Post-MVP foundation

Platform sections 12–19 (D116, D117). Each chore runs just before its first consumer (BR-PLT-014); the order follows the owner's choice to build lead capture first (D117).

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M12-C01 | Principal kinds: Tenancy `Principal`, delegable permissions, resolver kind; Audit kinds and columns; outbox envelope columns | Platform §12; Tenancy §H, §I; Audit §F | AC-PLT-035–037 | M11 done; S5 accepted (first consumer) |
| M12-C02 | Participant registry; purges and erasure purgers moved onto it | Platform §13 | AC-PLT-038 | M12-C01 |
| M12-C03 | Public endpoint guard and inbound ledger | Platform §17, §18 | AC-PLT-046–050 | M12-C02; inbound payload retention (W10) for the expiry step |
| M12-C04 | Secret vault and rotation job | Platform §16 | AC-PLT-044, 045 | M12-C02; `SECRET_KEYS` in the deployment secrets |
| M12-C05 | Safe HTTP client and the architecture-check rule | Platform §15 | AC-PLT-041–043 | — |
| M12-C06 | Blob store, local-disk adapter, erasure participant | Platform §14 | AC-PLT-039, 040 | M12-C02; before the first large export (S3) |
| M12-C07 | Condition engine | Platform §19 | AC-PLT-051 | Before saved views (S2) |

Milestone gate: each chore approved; `pnpm architecture:check` covers the new outbound-HTTP rule.

### M24 — Billing

[Billing specification](modules/billing/specification.md) (D140). **Built right after M12** (D149). Needs M12 done.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M24-C01 | Plans, subscriptions, trial, entitlements port, meters, lock | Billing BR-BIL-001–006, 011–012 | AC-BIL-001–002, 007–010, 015–018 | M12 done; sample plans (D190) |
| M24-C02 | Provider adapter: checkout, portal, webhooks, invoices | Billing BR-BIL-007–008 | AC-BIL-003–006, 011 | M24-C01; Stripe (D192) |
| M24-C03 | Billing page, banners, notices, permissions | Billing BR-BIL-009–010, 015 | AC-BIL-012–014, 019–021 | M24-C02 |

## Lead capture

### M13 — Lead capture

Integrations ([specification](modules/integrations/specification.md), D118, D119), then Acquisition ([specification](modules/acquisition/specification.md), D120, D121). Needs M12-C01 to C05 and M24 (billing, D149).

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M13-C01 | Integrations schema, provider registry with the custom-webhook descriptor, permissions, list and detail operations, Settings → Integrations pages (read-only) | Integrations §A–§G, §J | AC-INT-001, 003, 021 | M12-C01, C02 |
| M13-C02 | Custom webhook: create, signing secret, rotation, per-connection intake, hand-off and consumer registration | Integrations §G, §12 | AC-INT-002, 007, 009, 010, 017 | M12-C03, C04 |
| M13-C03 | OAuth framework, credentials and refresh, reauthorize, disconnect and revocation, per-provider intake and account routes | Integrations §11, §12 | AC-INT-004–006, 008, 011–014, 016 | M12-C05; the first OAuth provider's verification note |
| M13-C04 | Health, deliveries list, replay, sync-run records, erasure | Integrations §12, §F | AC-INT-015, 018–020 | M13-C02 |
| M13-C05 | Leads `createFromIntegration` and `duplicateLeadIds`; Customers `duplicateContactIds` | Leads §H, BR-LEA-016; Customers §H | — (also AC-ACQ-006, 010) | M12-C01 |
| M13-C06 | Capture sources, mappings, grammar, test operation; Lead capture section and dialogs | Acquisition §E–§G, §11, §J | AC-ACQ-001–005, 013, 015 | M13-C01 |
| M13-C07 | Delivery processing, submissions, default owner and duplicates, the lead's capture history panel, erasure; custom webhook end to end | Acquisition §H, §F | AC-ACQ-006–012, 014 | M13-C02, C05, C06 |

## W1 Data and organization

### M14 — Customization

[Customization specification](modules/customization/specification.md) (D129). Needs M13 done.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M14-C01 | Option sets with seeds; lead source as an option set; lifecycle stage on contacts and companies | Customization §E, §F; Leads BR-LEA-012 change | AC-CFG-001–003, 016–017 | M13 done |
| M14-C02 | Custom field definitions; Settings → Customization | Customization §E–§G, §J | AC-CFG-004–005, 018 | M14-C01 |
| M14-C03 | Custom values on leads, contacts, companies and deals; forms and record pages | Customization §E, §H; owners' §G | AC-CFG-006–008 | M14-C02 |
| M14-C04 | Custom descriptors in filters, sorts and columns; indexes | Customization §F, Platform §11 | AC-CFG-009, 020 | M14-C03; spike S-A passed |
| M14-C05 | Tags | Customization BR-CFG-009 | AC-CFG-010 | M14-C03 |
| M14-C06 | Saved views, default views, views bar; erasure participant | Customization BR-CFG-010–012 | AC-CFG-011–015, 019, 021 | M14-C04, M12-C07 |

### M15 — Data transfer

[Data transfer specification](modules/data-transfer/specification.md) (D130). Needs M14 done.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M15-C01 | Import participants in Customers and Leads; upload, parsing, staging, mapping; wizard steps 1–2 | Data transfer §E, §F, §H | AC-DAT-001–004, 017 | M14 done |
| M15-C02 | Dry run, commit process manager, issues file, purge; wizard steps 3–4 and imports list | Data transfer BR-DAT-007–010 | AC-DAT-005–011, 018 | M15-C01 |
| M15-C03 | Export participants, streaming and job exports, download, expiry; export dialog; erasure | Data transfer BR-DAT-011–014 | AC-DAT-012–016, 019–020 | M14 done, M12-C06; export limits set |

### M16 — Merge, reassignment and organization

[Tenancy W1 extensions](modules/tenancy/specification.md#post-mvp-w1-extensions-proposed-d131-session-s4) and [Customers W1 extensions](modules/customers/specification.md#post-mvp-w1-extensions-proposed-d131-session-s4) (D131). Needs M15 done. C03 to C05 (CAP-042) also need the independent security review.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M16-C01 | Bulk reassignment with participants in Customers, Leads, Sales and Engagement | Tenancy BR-TEN-031–033 | AC-TEN-058–062, 071 | M15 done |
| M16-C02 | Merge of contacts and companies with participants; undo | Customers BR-CUS-022–027 | AC-CUS-033–039 | M16-C01; undo window set |
| M16-C03 | Departments; `recordScope`, `memberScope` and the one compiler in every module; no role-name branches | Tenancy BR-TEN-034, 038 | AC-TEN-074, 075 | M16-C02; independent security review of CAP-042 (done, D167) |
| M16-C04 | Custom roles with team and department scopes | Tenancy BR-TEN-034–036, 038 | AC-TEN-063–065, 069, 072, 073 | M16-C03 |
| M16-C05 | Record sharing | Tenancy BR-TEN-037 | AC-TEN-066–068, 070 | M16-C04; share semantics confirmed |

## W2 Communication

### M17 — Files and notifications

[Files](modules/files/specification.md), [Notifications](modules/notifications/specification.md) and [Platform §20](modules/platform/specification.md#20-signal-stream-b9-req-plt-028-proposed-d132) (D132). Needs M16 done.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M17-C01 | Signal stream (SSE) and publishing | Platform §20 | AC-PLT-052–054 | M16 done |
| M17-C02 | Files: upload, detection, limits, scanner port and adapter, download, rename, delete, register, merge and erasure; Files panel | Files §E–§J | AC-FIL-001–010 | M16 done, M12-C06; spike S-E passed; limits set |
| M17-C03 | Events promoted for notifications; notifications, preferences, bell and page | Notifications §E–§J | AC-NTF-001–008 | M17-C01 |

### M18 — Conversations

[Conversations specification](modules/conversations/specification.md) (D133). Needs M17 done. C05 and C06 each need their provider's verification note and app registration.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M18-C01 | Accounts, inboxes, members, channels; personal connections in Integrations; Settings → Inboxes | Conversations BR-COM-001–002; Integrations BR-INT-018 | AC-COM-001–002, 020; AC-INT-027 | M17 done |
| M18-C02 | Inbound pipeline with a fake adapter: resolution, threading, links, unmatched list, sync state | Conversations BR-COM-003–005, 014 | AC-COM-003–007, 019, 033, 034 | M18-C01 |
| M18-C03 | Conversation scope, inbox UI, assignment, status, notes, lead from conversation, events and signals | Conversations BR-COM-006–007, 009, 011 | AC-COM-008–010, 012–013, 021 | M18-C02 |
| M18-C04 | Sending, templates, composer | Conversations BR-COM-008, 010 | AC-COM-011, 014–015 | M18-C03 |
| M18-C05 | Gmail adapter | Conversations §H; its verification note | AC-COM-016 | M18-C04; Gmail verification note approved |
| M18-C06 | Microsoft 365 adapter | Conversations §H; its verification note | AC-COM-017 | M18-C04; Microsoft verification note approved |
| M18-C07 | Sanitized rendering, attachments, record Emails tab and timeline, search, merge and erasure | Conversations BR-COM-012, 015 | AC-COM-018, 022 | M18-C03, M17-C02 |

## W3 Acquisition

### M19 — Forms, public API and scoring

[Integrations S8b](modules/integrations/specification.md#s8b-extensions-proposed-d134), [Acquisition S8b](modules/acquisition/specification.md#s8b-extensions-proposed-d134) and [Leads S8b](modules/leads/specification.md#s8b-extensions-proposed-d134) (D134). Needs M18 done.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M19-C01 | API keys, principal resolution, API keys page | Integrations REQ-INT-010, BR-INT-013–015 | AC-INT-022–024 | M18 done |
| M19-C02 | Public API v1 bundle and endpoints | Integrations BR-INT-016–017 | AC-INT-025–026 | M19-C01 |
| M19-C03 | Web forms as capture sources, builder, hosted page, public endpoints, spam defences, consent | Acquisition BR-ACQ-013–018 | AC-ACQ-016–021 | M18 done |
| M19-C04 | Lead sources report | Acquisition BR-ACQ-019 | AC-ACQ-022 | M19-C03 |
| M19-C05 | Lead scoring | Leads BR-LEA-022–026 | AC-LEA-036–040 | M19-C03, M12-C07 |

## W4 Automation and selling

### M20 — Automation and routing

[Automation specification](modules/automation/specification.md) (D135, with D111). Needs M19 done.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M20-C01 | Events promoted; rules, versions, catalogue, dispatcher, conditions, runs, authority, runaway control; erasure | Automation BR-AUT-001–002, 004–009 | AC-AUT-001–009, 011, 017 | M19 done, M12-C07 |
| M20-C02 | Schedule triggers | Automation BR-AUT-003 | AC-AUT-012 | M20-C01 |
| M20-C03 | Rule builder, dry run, run history | Automation BR-AUT-010–011, §J | AC-AUT-010, 016 | M20-C01 |
| M20-C04 | Lead routing; Leads `assignment-policy`; "Routing rules" owner setting; public API `route` | Automation BR-AUT-012–013 | AC-AUT-013–015, 018 | M20-C01 |

### M21 — Sales operations

[Sales operations specification](modules/sales-operations/specification.md) (D136). Needs M20 done.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M21-C01 | Product catalog and page | Sales operations BR-SOP-001 | AC-SOP-001–002, 014 | M20 done |
| M21-C02 | Quotes: lines, money, states, revisions, numbering, expiry, acceptance; deal panel and quote page | Sales operations BR-SOP-002–006, 009 | AC-SOP-003–007, 015 | M21-C01 |
| M21-C03 | PDF rendering, share links, email attachment source | Sales operations BR-SOP-007–008 | AC-SOP-008–010 | M21-C02, M17-C02; spike S-B passed |
| M21-C04 | Targets and attainment; merge and erasure participants | Sales operations BR-SOP-011–012 | AC-SOP-011–013, 016 | M21-C02 |

### M22 — Release readiness

[Consistency review and release plan](planning/post-mvp-consistency-review.md) (D137). Owns no criteria: hardening chores traced to R15 like M09.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M22-C01 | Independent security review of every post-MVP boundary; fixes | Threat model §3f–§3o | — | M21 done |
| M22-C02 | Load and soak tests with W1–W4 data volumes; budgets confirmed | Module §K tables | — | M22-C01 |
| M22-C03 | Release to real customers, by the release plan | Release plan | — | M22-C02; M10, M11 done; owner approval |

## E1 Sign-in and messaging

### M23 — Multi-factor authentication

[Identity, MFA](modules/identity/specification.md#expansion-multi-factor-authentication-proposed-d139) (D139). Expansion wave E1. Needs M22 done.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M23-C01 | TOTP setup, challenge, recovery codes, disable; screens | Identity BR-IDN-007–010 | AC-IDN-011–016 | M22 done |
| M23-C02 | Workspace MFA policy and setup prompt | Identity BR-IDN-011 | AC-IDN-017–018 | M23-C01 |

### M25 — WhatsApp

[Conversations, WhatsApp](modules/conversations/specification.md#expansion-whatsapp-channel-and-templates-proposed-d141) (D141). Needs M23 done.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M25-C01 | Consent records, history and panel | Conversations BR-COM-022 | AC-COM-029 | M24 done |
| M25-C02 | WhatsApp adapter: connect, inbound, matching, media, receipts, window, replies | Conversations BR-COM-018–020, 023 | AC-COM-023–028 | M25-C01; verification note |
| M25-C03 | WhatsApp templates, template sends, STOP keyword; screens | Conversations BR-COM-021, 024 | AC-COM-030–032 | M25-C02 |

## E2 Meetings and marketing

### M26 — Calendar

[Calendar specification](modules/calendar/specification.md) (D142). Expansion wave E2. Needs M25 done.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M26-C01 | Meetings, views, reminders, outcomes, working hours | Calendar BR-CAL-001–004 | AC-CAL-001–005, 013 | M25 done |
| M26-C02 | Google and Microsoft calendar adapters | Calendar BR-CAL-005 | AC-CAL-006, 014 | M26-C01; verification notes |
| M26-C03 | Booking pages, public booking, visitor links | Calendar BR-CAL-006–010 | AC-CAL-007–012 | M26-C02 |

### M27 — Marketing

[Marketing specification](modules/marketing/specification.md) (D143). Needs M26 done.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M27-C01 | Segments and live counts | Marketing BR-MKT-001 | AC-MKT-001–002 | M26 done |
| M27-C02 | Email campaigns: editor, test, send, schedule, limits, provider | Marketing BR-MKT-002–006, 009 | AC-MKT-003–007 | M27-C01; provider; jurisdiction answer |
| M27-C03 | Unsubscribe, suppression, click tracking, statistics | Marketing BR-MKT-007–008 | AC-MKT-008–011 | M27-C02 |
| M27-C04 | WhatsApp campaigns; screens | Marketing BR-MKT-010 | AC-MKT-012–014 | M27-C03 |

## E3 Service and growth

### M28 — Support

[Support specification](modules/support/specification.md) (D144). Expansion wave E3. Needs M27 done.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M28-C01 | Tickets, states, history, visibility, from conversations and inboxes | Support BR-SUP-001–002, 005–009 | AC-SUP-001–004, 008 | M27 done |
| M28-C02 | Business hours, SLA policies, clocks, warnings | Support BR-SUP-003–004 | AC-SUP-005–007 | M28-C01 |
| M28-C03 | Queue and detail screens, support report | Support §J | AC-SUP-009–012 | M28-C02 |

### M29 — Invoices

[Sales operations, invoices](modules/sales-operations/specification.md#expansion-invoices-and-payments-proposed-d145) (D145). Needs M28 done.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M29-C01 | Invoices, numbering, issue, void, PDF, manual payments; screens | Sales operations BR-SOP-014–017, 019 | AC-SOP-017–020, 024 | M28 done; jurisdiction answer |
| M29-C02 | Payment connection, payment links, webhooks | Sales operations BR-SOP-018 | AC-SOP-021–023 | M29-C01; provider chosen |

### M30 — Team report and webhooks

[Analytics, team report](modules/analytics/specification.md#expansion-staff-performance-report-proposed-d146), [Integrations, webhooks](modules/integrations/specification.md#expansion-outbound-webhooks-proposed-d146) (D146). Needs M29 done.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M30-C01 | Team report | Analytics BR-ANL-015–016 | AC-ANL-036–039 | M29 done |
| M30-C02 | Outbound webhooks | Integrations BR-INT-019–022 | AC-INT-028–033 | M30-C01 |

### M31 — AI assistant

[Assistant specification](modules/assistant/specification.md) (D147). Needs M30 done.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M31-C01 | Model port, opt-in, credits, rate limit, request log | Assistant BR-AIA-004–007, 009 | AC-AIA-001, 008–011 | M30 done; provider terms signed |
| M31-C02 | Summaries and reply drafts | Assistant BR-AIA-001, 003, 008 | AC-AIA-002–004 | M31-C01 |
| M31-C03 | Next steps and confirmed actions; panel | Assistant BR-AIA-002 | AC-AIA-005–007, 012 | M31-C02 |

### M32 — Website builder

[Sites specification](modules/sites/specification.md) (D148). Needs M31 done.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M32-C01 | Sites, pages, blocks, theme, assets, editor | Sites BR-SIT-001–002, 004 | AC-SIT-001–003, 011 | M31 done |
| M32-C02 | Publishing, renderer origin, versions, embeds | Sites BR-SIT-003, 008–009 | AC-SIT-004–007, 012 | M32-C01; pages domain (D08) |
| M32-C03 | Custom domains with TLS | Sites BR-SIT-005 | AC-SIT-008 | M32-C02; hosting decided |
| M32-C04 | Visits and funnels | Sites BR-SIT-006–007 | AC-SIT-009–010 | M32-C02 |

### M33 — Expansion release readiness

[Consistency review §7](planning/post-mvp-consistency-review.md#7-expansion-batch-d138) (D138). Owns no criteria.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M33-C01 | Independent security review of expansion boundaries (payments, public pages, AI, messaging) | Threat model §3q–§3x | — | M32 done |
| M33-C02 | Load tests for campaigns, webhooks and public pages | Module §K and limits | — | M33-C01 |
| M33-C03 | Release, by wave | Release plan | — | M33-C02; owner approval |

### M34 — Operator console

**Design accepted (D205). The owner ordered phase 1, C01 to C07, on 2026-12-24, and approved it and started phase 2, C08 to C11, on 2026-12-26. The owner started C12 to C16 on 2026-12-29. C17 and C18 were built under the owner's instruction of 2026-12-31 to take product ownership; C19 waits for W10.** [Specification](modules/operator-console/specification.md), [screens](modules/operator-console/screens.md). Five phases; each can be released alone. First version, before real customers: C01 to C07 and the review in C20.

| Chore | Build | Specification | Criteria | Prerequisites |
|---|---|---|---|---|
| M34-C01 | Operator identity: accounts, password and code, sessions, server commands; `folio_operator` database role; permissions on every operation; operator log | Operator console BR-OPS-001–010, §F | AC-OPS-001–012 | M22-C01 and C02 done |
| M34-C02 | `apps/admin`: sign-in pages, shell, search, table with filters and CSV, confirmation dialog, all screen states, My account | Operator console BR-OPS-009–010, [screens](modules/operator-console/screens.md#shell) | AC-OPS-013–018 | M34-C01 |
| M34-C03 | Administrators, roles and permission matrix, administrator sessions, audit log | Operator console BR-OPS-007, 011–012 | AC-OPS-019–024 | M34-C02; email provider (D11) for real invitations |
| M34-C04 | Businesses with all tabs, daily statistics, suspend and reactivate, suspended page in the CRM | Operator console BR-OPS-013–016 | AC-OPS-025–031 | M34-C03; O8, drawings (O10) |
| M34-C05 | Users with all tabs, disable, unlock, end sessions, security events | Operator console BR-OPS-017–018 | AC-OPS-032–035 | M34-C04 |
| M34-C06 | System health, incidents, background jobs, webhook logs | Operator console BR-OPS-035–038 | AC-OPS-036–041 | M34-C03 |
| M34-C07 | Overview, operator notifications | Operator console BR-OPS-028, 044 | AC-OPS-042–044 | M34-C04 to C06 |
| M34-C08 | Plans: versions, editor with checks, compare, publish, archive; move of today's plans | Operator console BR-OPS-019–022 | AC-OPS-045–051 | M34-C03; O3, O4; prices |
| M34-C09 | Coupons and add-ons | Operator console BR-OPS-026–027 | AC-OPS-052–055 | M34-C08 |
| M34-C10 | Invoices, payments, revenue, retry, refund; money saved per coupon | Operator console BR-OPS-022, 025, 028 | AC-OPS-056–060 | M34-C09 |
| M34-C11 | Subscriptions and their actions, pause | Operator console BR-OPS-023–024 | AC-OPS-061–066 | M34-C10 |
| M34-C12 | Modules, feature flags, the one access decision | Operator console BR-OPS-029–031 | AC-OPS-067–072 | M34-C04; plan step after M34-C08 |
| M34-C13 | Integration providers | Operator console BR-OPS-032 | AC-OPS-073–076 | M34-C06; O5 |
| M34-C14 | System email templates | Operator console BR-OPS-033 | AC-OPS-077–080 | M34-C03 |
| M34-C15 | Announcements and their banner in the CRM | Operator console BR-OPS-034 | AC-OPS-081–083 | M34-C04 |
| M34-C16 | Support tickets, Contact support in the CRM | Operator console BR-OPS-039 | AC-OPS-084–088 | M34-C05; drawings (O10) |
| M34-C17 | Support access with the Owner's approval | Operator console BR-OPS-040–041 | AC-OPS-089–095 | M34-C16 |
| M34-C18 | Settings: general, branding, security, registration, email, defaults, notices | Operator console BR-OPS-042, 044 | AC-OPS-096–102, 107–110 | M34-C05, C08, C14 |
| M34-C19 | Data retention and maintenance mode | Operator console BR-OPS-042–043 | AC-OPS-103–106 | M34-C18; W10 (O9) |
| M34-C20 | Independent security review, load test, release | Threat model §3y, §K | — | Before each phase's release |

Phases: 1 safe base C01–C07; 2 money C08–C11; 3 product control C12–C15; 4 support C16–C17; 5 settings and release C18–C20.

**Done when** (each phase): its criteria pass, the role test covers every new operation, the database role test shows no way into customer records, and the review of C20 has no open High finding.

## Release checklist (MVP)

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

Confirm business rules → write migrations → implement domain and API → test with real dependencies → build UI → run acceptance checks → update docs → owner review. Tables are added only in the milestone that needs them. Security and audit tests land with each feature. Agent rules are in [AGENTS.md](../AGENTS.md).

## Assumptions still to confirm

- Single-server hosting is a proposed default (D01, D08) and is not highly available.
- One active contact per email address simplifies duplicates but blocks contacts who share an address (D03).
- MVP estimates were 25 to 35 focused days; post-MVP milestones carry no estimates yet.
