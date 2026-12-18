# Folio CRM — start here

Status: Living overview for the product owner. Last updated 2026-12-05.

## What we are building

**Folio** (provisional name) is a CRM for small businesses: agencies, retailers and small B2B teams. A sales team uses it to:

1. **Capture leads** and qualify them.
2. **Convert** a qualified lead into a contact, company and deal in one step.
3. **Move deals** through a customizable pipeline on a Kanban board until won or lost.
4. **Follow up** by logging calls, emails and meetings, and assigning tasks with email reminders.
5. **See results** on a dashboard: pipeline value, win rate, forecast and sales cycle.

Each customer business gets its own private **workspace**. Inside it, four fixed roles (Owner, Admin, Manager, Rep) decide who sees and edits what. Out of scope for the MVP: custom fields, mailbox sync, invoicing, marketing, integrations and mobile apps. See [requirements](requirements.md).

## Where we are

| | |
|---|---|
| **Done** | M01 Foundation (approved 2026-12-01), M02 Authentication (approved 2026-12-05), M03 Tenancy & platform base (approved 2026-12-05): workspaces, members and roles, audit log, teams and invitations, staging stack rehearsed locally (D49); M04 Customers & leads (approved 2026-12-07): companies, contacts, leads and duplicate hints; M05 Sales (M05-C05 approved 2026-12-11): pipelines, deals, lead conversion and the board; M06 Activities & tasks; M07 Reminders & email; M08 Search & reports; M09 Hardening (M06 to M09 approved in advance, D84); M10-C01 Docker release stack with backup and restore (D102); M10-C03 fictional demo workspace (D103) |
| **Users can today (locally)** | Register, verify email, sign in and out, reset a password, create workspaces, switch between them and change workspace settings (M03-C01); invite members by email, accept invitations, change roles, deactivate members, and organize teams with managers (M03-C04); create, find, edit, reassign, archive and restore companies (M04-C01); the same for contacts, linked to a company (M04-C02); capture, assign, qualify, disqualify and archive leads (M04-C03); see possible duplicate contacts, companies and leads while filling in a form (M04-C04); set up sales pipelines with their stages and win probabilities, and see each pipeline's stage columns on the Deals page (M05-C01); create, find, edit, reassign, archive and restore deals with their contacts, and read each deal's history (M05-C02); convert a qualified lead into a contact, an optional company and an optional deal in one step (M05-C03); move a deal to another stage, close it as won or lost and reopen it, from the deal page (M05-C04); work the Deals board with deal cards, drag and keyboard moves and reordering, closes by dropping on Won or Lost, and the last 30 days of closed deals (M05-C05); log calls, emails, meetings and notes on any lead, contact, company or deal with a quick form, see them newest first on that record in the workspace time zone, edit your own and, as Owner or Admin, archive any (M06-C01); see one timeline per record composed from related records: a contact with its converted lead's history ("From lead"), a deal with its lead's, a company with its contacts' and deals', only what the viewer may see and from at most 500 related records (M06-C02); add tasks on any visible record with a due time, priority and an allowed assignee, complete, cancel, reopen and edit them from the record's Tasks panel, and see your own on My Tasks, grouped Overdue, Today and Upcoming in the workspace time zone (M06-C03, in review); log activities, plan tasks and get email reminders; filter every list, use global search, and read the dashboard, reports and audit log (M06 to M09) |
| **Not yet** | Deployment: the owner deploys the Docker release stack ([runbook](../infrastructure/release/README.md), D102) and chooses an email provider (D11). Data export and erasure (M11) |
| **Next** | Standing approval in advance for the remaining chores ([autonomous delivery](governance/autonomous-delivery.md), D84): M10, then M11. The owner reviews the whole product at the end. Owner review of D81 (shadcn controls, mockup loading skeletons, drag-and-drop library) (REVIEW). Owner review of D79 (sign-in goes straight into a workspace; QA and slow-network fixes) (REVIEW), and of the implementation of D80 (activity times and expected close dates start on 1 January 2000). Owner review of D78 (the built UI moved to the approved mockups: cool gray, deep blue, IBM Plex Sans, record rail, pipeline-ledger board; logo unchanged) (REVIEW). Owner review of D68 and its session-loading finding R-1, and of D70 (loading-state architecture: route skeletons, refresh failures that keep data, pending buttons) (REVIEW). Owner review of D71 (motion scale and overlay motion; also fixes square corners and lost dialog focus), step 1 of the shell refinement, and of D72 (grouped sidebar, remembered collapse, tooltips, switcher redesign), step 2, of D73 (breadcrumbs, user menu), step 3, and of D74 (home getting-started steps from real data), step 4 (REVIEW). Owner review of D60 (input-field tables). First Azure staging deploy when the owner chooses (D49) |
| **Progress** | 40 of 45 chores done, 1 in review. [Details](progress.md) |
| **Design program** | Full-product design started 2026-12-04. Complete (D42): every MVP module is specified, standards are set, the documents were checked against each other (D40, D42), the roadmap and traceability matrix match the specifications (D41), and design readiness is accepted. M03 is unblocked: D01, D02, D14 and D22 accepted and the workspace cap set to 10 (D44, D45). [Plan and tracker](planning/design-program.md) |

```mermaid
flowchart LR
  M01[M01 Foundation ✅] --> M02[M02 Auth ✅] --> M03[M03 Tenancy 🟡] --> M04[M04 Customers & leads] --> M05[M05 Sales pipeline]
  M05 --> M06[M06 Activities & tasks] --> M07[M07 Reminders & email] --> M08[M08 Search & reports] --> M09[M09 Hardening] --> M10[M10 Release] --> M11[M11 Customer readiness]
```

Estimated 25–35 focused development days in total. M11 (workspace erasure) must be done before real customers. See the [roadmap](MVP-IMPLEMENTATION-PLAN.md).

## Waiting on you

1. **Choose hosting, domain and budget (D08) and accept D23** (trusted proxies). Needed for staging (M03-C05) and production (M10).
2. **Accept D05, D06 and D07, and choose the email provider (D11)** before M05 and M07 (D03 accepted 2026-12-05, D52).
3. **Answer the legal questions** (jurisdiction, retention, account deletion) and set the erasure waiting period (W10) before real customers; decide Identity gaps I-1 and I-2 before production.

The full list, in the order each decision blocks work, is in the [readiness checklist](governance/readiness-checklist.md#4-owner-decisions-in-the-order-they-block).

## How the system works

```mermaid
flowchart LR
  Browser --> Proxy[HTTPS proxy] --> Web[Web app] & API[API]
  API --> DB[(PostgreSQL)]
  API --> Q[(Redis queues)] --> Worker[Worker: reminders & email]
```

- One web app, one API and one background worker, on **one server** with one database. Simple and affordable, but with no high-availability guarantee.
- **Workspaces are isolated twice:** the API checks membership and role on every request, and the database itself refuses to return another workspace's rows.
- **Nothing important is lost on a crash:** emails and reminders are queued in the database in the same step as the change that triggers them.
- **The API is designed before it is built**, and CI checks the web app and API still agree.

More: [architecture](architecture.md).

## Biggest risks

| Risk | Mitigation | Status |
|---|---|---|
| A workspace sees another's data | Database row-level security plus cross-workspace tests on every feature | Built in M03 |
| Deployment problems found late | Staging from M03 once hosting is chosen (D38) | Waiting on hosting choice |
| Double-processing (duplicate conversion, duplicate reminders) | Idempotency keys, version checks, deduplicated jobs | M03, M05, M07 |
| Performance targets unproven | Load test in M09 | Met on a laptop for 100 people at once (D100). To be repeated on the real server |
| Single server outage | Daily encrypted off-site backups, tested restore (lose ≤ 24 h, recover in ≤ 2 h) | M10 |

## Document map

**For the product owner**

| Document | Answers |
|---|---|
| [progress.md](progress.md) | Where are we? What is waiting? |
| [governance/readiness-checklist.md](governance/readiness-checklist.md) | Is the design complete, and which of my decisions blocks what? |
| [MVP-IMPLEMENTATION-PLAN.md](MVP-IMPLEMENTATION-PLAN.md) | What ships in each milestone, and its risks? |
| [requirements.md](requirements.md) | What must the product do? Business rules, report definitions, targets |
| [decisions.md](decisions.md) | What has been decided, and what needs your call? |
| [planning/design-program.md](planning/design-program.md) | How is the full product being designed, and where does that stand? |
| [planning/current-state.md](planning/current-state.md) | What exists today, and where do code and documents disagree? |
| [planning/design-validation-report.md](planning/design-validation-report.md) | Do the documents agree with each other, and does the design hold up from each reviewer's point of view? |
| [planning/traceability-matrix.md](planning/traceability-matrix.md) | Why does each feature exist, which chore builds it and which test proves it? |
| [product/vision.md](product/vision.md) | Why Folio exists, for whom, and how success is judged |
| [product/scope.md](product/scope.md) | Everything Folio might do, and in which release |
| [product/glossary.md](product/glossary.md) | What each term and each ID (D43, R01, AC-TEN-001 …) means |
| [architecture/domain-model.md](architecture/domain-model.md) | What the business objects are, how they relate, and which rules always hold |
| [architecture/module-registry.md](architecture/module-registry.md) | Which module owns what, and how modules may depend on each other |
| [architecture/event-catalog.md](architecture/event-catalog.md) | Which background events exist and how they are delivered |
| [workflows/README.md](workflows/README.md) | What happens end to end when someone signs up, invites staff, converts a lead or closes a deal |
| [modules/README.md](modules/README.md) | Exactly what each module must do, and whether it is ready to build |

**Design** (each opens with a plain-language summary)

| Document | Answers |
|---|---|
| [architecture.md](architecture.md) | How is the system built? |
| [database-design.md](database-design.md) | What data is stored, and who owns it? |
| [api-contracts.md](api-contracts.md) | What does the API offer? |
| [security.md](security.md) | How are data and accounts protected? |
| [testing.md](testing.md) | How do we know it works? |
| [ui-design.md](ui-design.md) | What will the screens look like? |
| [validation-standards.md](validation-standards.md) | What input is accepted? |
| [metadata-driven-design.md](metadata-driven-design.md) | What can each workspace configure? |

**For engineers and agents** (instructions, not meant for owner reading)

| Document | Purpose |
|---|---|
| [review-log.md](review-log.md) | Detailed evidence behind every approval |
| [engineering-standards.md](engineering-standards.md) | Code, module and UI component rules |
| [ui-ux.md](ui-ux.md) | Design-system and frontend workflow |
| [openapi/README.md](openapi/README.md) | API contract authoring workflow |
| [prompt.md](prompt.md) | Per-chore agent prompts |
| [governance/session-handoff.md](governance/session-handoff.md) | How a session starts, what it reads and what it leaves behind |
| [governance/change-management.md](governance/change-management.md) | Who owns each kind of information, which document wins in a conflict, how approved documents change |
| [../AGENTS.md](../AGENTS.md), [../CLAUDE.md](../CLAUDE.md) | Agent execution rules and commands |
