# Folio CRM — start here

Status: Living overview for the product owner. Last updated 2026-12-04.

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
| **Done** | M01 Foundation. M02 Authentication is built and tested, with its last chore awaiting your approval |
| **Users can today (locally)** | Register, verify email, sign in and out, and reset a password |
| **Not yet** | Workspaces, CRM records, reports, deployment |
| **Next** | M03: workspaces, roles and teams. The isolation everything else depends on |
| **Progress** | 6 of 40 chores done, 1 in review. [Details](progress.md) |
| **Design program** | Full-product design started 2026-12-04. Phases 0–3 approved. Phase 4 (module specifications) in progress: all M03 specifications approved; M04's Customers and Leads specifications drafted for your review. M03 waits only on D01, D02, D14, D22 and the workspace cap. M03 waits for its own specifications (D16). [Plan and tracker](planning/design-program.md) |

```mermaid
flowchart LR
  M01[M01 Foundation ✅] --> M02[M02 Auth 🟡] --> M03[M03 Tenancy] --> M04[M04 Customers & leads] --> M05[M05 Sales pipeline]
  M05 --> M06[M06 Activities & tasks] --> M07[M07 Reminders & email] --> M08[M08 Search & reports] --> M09[M09 Hardening] --> M10[M10 Release]
```

Estimated 19–29 focused development days in total. See the [roadmap](MVP-IMPLEMENTATION-PLAN.md).

## Waiting on you

1. **Approve M02-C04** (password recovery) to close M02. Review steps are in the [review log](review-log.md#2026-12-03--m02-c04--review).
2. **Review D13 and D14** (API contract approach and module boundaries).
3. **Accept or change D01–D12**, the baseline decisions the build already follows. None is formally accepted yet.
4. **Choose hosting, domain and email provider.** Needed before real email (M07) and deployment (M10).
5. **Decide whether to deploy a staging environment earlier.** Today the first deployment is in M10, the last milestone.
6. **Choose the MVP's target customer segments (D20)** and review D18, D19 and D21–D23. See [decisions](decisions.md).
7. **Answer the open questions in the [vision](product/vision.md#open-questions-for-the-owner)**: business model, validation, targets and jurisdiction.
8. **Accept or change D01–D14**, the baseline decisions (full records in [decisions](decisions.md)).
9. **Set two values**: the cap on workspaces one user can own (W3) and the erasure waiting period (W10).
10. **Decide Identity gaps I-1 and I-2** before production ([Identity specification](modules/identity/specification.md#i-authorization-and-security)).
11. **Review the Customers and Leads specifications**, the Tenancy amendment TA-1 (workspace default phone region), the `libphonenumber-js` dependency, the M04 threat section, and a correction to the self-claim rule ([review log](review-log.md)).

All of these are listed in [decisions](decisions.md#decisions-needing-the-owner).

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
| Deployment problems found late | Move a staging deployment earlier | Needs your decision |
| Double-processing (duplicate conversion, duplicate reminders) | Idempotency keys, version checks, deduplicated jobs | M05, M07 |
| Performance targets unproven | Load test in M09 | Not measured |
| Single server outage | Daily encrypted off-site backups, tested restore (lose ≤ 24 h, recover in ≤ 2 h) | M10 |

## Document map

**For the product owner**

| Document | Answers |
|---|---|
| [progress.md](progress.md) | Where are we? What is waiting? |
| [MVP-IMPLEMENTATION-PLAN.md](MVP-IMPLEMENTATION-PLAN.md) | What ships in each milestone, and its risks? |
| [requirements.md](requirements.md) | What must the product do? Business rules, report definitions, targets |
| [decisions.md](decisions.md) | What has been decided, and what needs your call? |
| [planning/design-program.md](planning/design-program.md) | How is the full product being designed, and where does that stand? |
| [planning/current-state.md](planning/current-state.md) | What exists today, and where do code and documents disagree? |
| [product/vision.md](product/vision.md) | Why Folio exists, for whom, and how success is judged |
| [product/scope.md](product/scope.md) | Everything Folio might do, and in which release |
| [product/glossary.md](product/glossary.md) | What each term means |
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
| [../AGENTS.md](../AGENTS.md), [../CLAUDE.md](../CLAUDE.md) | Agent execution rules and commands |
