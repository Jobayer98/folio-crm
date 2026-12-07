# Domain model

Status: Accepted 2026-12-04 (design program Phase 2); BR-SAL-007 amended by D50 (2026-12-05). `[OPEN]` items are resolved in the owning module specifications.
Purpose: the shared business model every module specification must agree with: entities, aggregates, relationships, lifecycles, invariants, ownership, visibility, tenancy and retention.
Depends on: [glossary](../product/glossary.md) (terms), [scope](../product/scope.md) (D24), [requirements](../requirements.md), [database design](../database-design.md), [decisions](../decisions.md).
Authoritative for: aggregate boundaries, cross-entity relationships and cardinalities, lifecycle states, global invariants (`BR-*`) and the visibility model. Not for: column types and indexes ([database design](../database-design.md)), module dependencies ([module registry](module-registry.md)) or events ([event catalog](event-catalog.md)).

## In plain terms

- A **user** joins a **workspace** through a **membership** that carries one role. Everything a business stores lives inside its workspace and is invisible to every other workspace.
- Each lead, contact, company and deal has at most one **record owner** (a membership). The owner and the role decide who sees and edits it.
- A **lead** is kept apart from customers until it is qualified. **Conversion** turns it into a contact, plus optionally a company and a deal, in one step that either fully succeeds or does nothing.
- A **deal** sits in one stage of one pipeline. Its creation, amount changes, stage changes, closes and reopens are kept in an append-only history (D64).
- **Activities** record what happened; **tasks** record what must happen. Each is attached to exactly one lead, contact, company or deal.
- Nothing is hard-deleted except when a whole workspace is erased at its owner's request (G3, proposed as D25).

## 1. Entity map (MVP)

Every entity except `User`, `Session` and the identity tokens belongs to exactly one workspace and carries `workspace_id`. Links between tenant entities include the workspace, so a link can never cross workspaces. The workspace is omitted from the diagram for readability.

```mermaid
erDiagram
  USER ||--o{ MEMBERSHIP : "joins through"
  WORKSPACE ||--|{ MEMBERSHIP : has
  WORKSPACE ||--o{ TEAM : has
  TEAM ||--o{ TEAM_MEMBER : has
  MEMBERSHIP ||--o{ TEAM_MEMBER : "is in"
  WORKSPACE ||--o{ INVITATION : issues
  MEMBERSHIP ||--o{ INVITATION : "invited by"
  MEMBERSHIP |o--o{ COMPANY : "owns (record owner)"
  MEMBERSHIP |o--o{ CONTACT : "owns"
  MEMBERSHIP |o--o{ LEAD : "owns"
  MEMBERSHIP |o--o{ DEAL : "owns"
  COMPANY |o--o{ CONTACT : employs
  CONTACT |o--o{ LEAD : "converted into"
  COMPANY |o--o{ LEAD : "converted into"
  DEAL |o--o| LEAD : "created by conversion"
  PIPELINE ||--|{ STAGE : contains
  PIPELINE ||--o{ DEAL : holds
  STAGE ||--o{ DEAL : "current stage of"
  COMPANY |o--o{ DEAL : "for"
  DEAL ||--o{ DEAL_CONTACT : involves
  CONTACT ||--o{ DEAL_CONTACT : "takes part in"
  DEAL ||--|{ STAGE_HISTORY : records
  TASK ||--o{ REMINDER : schedules
  MEMBERSHIP ||--o{ TASK : "is assignee of"
  AUDIT_ENTRY }o--o| MEMBERSHIP : "actor"
```

Activities and tasks each point to exactly one of lead, contact, company or deal (four nullable references, exactly one set). That polymorphic link is not drawn.

## 2. Aggregates

An aggregate is the unit changed in one transaction and protected by one concurrency rule. Commands change one aggregate, except the cross-aggregate units of work listed in §6.

| Aggregate (root) | Members | Owner module | Concurrency | Key invariants |
|---|---|---|---|---|
| User | Sessions, verification and reset tokens | Identity | Row locks (built) | BR-IDN-001–003 |
| Workspace | Settings: name, currency, currency lock, timezone | Tenancy | Row lock | BR-TEN-005 |
| Membership | Role, status | Tenancy | Row lock on the workspace's owner set | BR-TEN-001, 002, 004 |
| Team | Team members, manager flags | Tenancy | Row lock | BR-TEN-006 |
| Invitation | — | Tenancy | Single-use consume | BR-TEN-003 |
| Company | — | Customers | Optimistic version (proposed) | BR-CUS-003 |
| Contact | — | Customers | Optimistic version (proposed) | BR-CUS-001, 002 |
| Lead | Converted-record references | Leads | Row lock plus version | BR-LEA-001–004 |
| Pipeline | Stages | Sales | Lock pipeline, then stages sorted by ID | BR-SAL-001, 007 |
| Deal | Deal contacts, lifecycle history | Sales | Optimistic version; lock order pipeline → stages → deal | BR-SAL-002–006 |
| Activity | — | Engagement | Insert-mostly | BR-ENG-001 |
| Task | Reminders | Engagement | Optimistic version (proposed); reminder generation counter | BR-ENG-001–003 |
| Audit entry | — | Audit | Append only | BR-AUD-001 |

Lock orders come from [architecture](../architecture.md#cross-context-consistency). "Proposed" concurrency is confirmed in the module's specification.

## 3. Lifecycles

States in **bold** are final. Spellings are proposals for the module specifications unless a requirement already fixes them.

**Lead (R05).** Status spelling `DISQUALIFIED` (Leads specification, D33).

```mermaid
stateDiagram-v2
  [*] --> New
  New --> Contacted
  Contacted --> Qualified
  New --> Qualified
  Qualified --> Converted : conversion (once, atomic)
  New --> Disqualified : reason required
  Contacted --> Disqualified : reason required
  Qualified --> Disqualified : reason required
  Converted --> [*]
  Disqualified --> [*]
```

Settled by BR-LEA-013 (D33): New may skip to Qualified; Contacted may step back to New and Qualified to Contacted, for corrections.

**Deal (R07, R08).** The stage category decides the state.

```mermaid
stateDiagram-v2
  [*] --> Open : create in an Open stage
  Open --> Open : move or reorder
  Open --> Won : close in a Won stage
  Open --> Lost : close in a Lost stage, reason required
  Won --> Open : reopen
  Lost --> Open : reopen
```

Settled by BR-SAL-014 (D34): deals are created only in Open stages.

**Task and reminder (R10, R11).**

```mermaid
stateDiagram-v2
  state Task {
    [*] --> Pending
    Pending --> Completed
    Pending --> Cancelled
  }
  state Reminder {
    [*] --> Scheduled
    Scheduled --> Scheduled : reschedule (generation + 1)
    Scheduled --> Sent
    Scheduled --> Cancelled
    Scheduled --> Failed : retries exhausted
    Failed --> Scheduled : authorized replay
  }
```

Overdue is derived (`Pending` and due time passed). Cancelling or completing a task cancels its scheduled reminders. Completed and Cancelled tasks can be reopened to Pending (BR-ENG-016, D35).

**Membership, invitation and workspace.**

| Entity | States | Notes |
|---|---|---|
| Membership | Active → Deactivated → Active | Re-inviting reactivates the same membership (W5, D29). Records stay owned by a deactivated membership until reassigned |
| Invitation | Pending → Accepted or Revoked | Expiry (7 days) is derived from `expires_at`, not stored. Revocation added by W4 (D29) |
| Workspace | Active → Erasure requested → (started) → Erased (D25, TA-4) | Suspension is Post-MVP (G4). Owner-only request with re-authentication, a confirmation email and cancellation until the run starts (W10, D37); the waiting-period length is still `[OPEN]` |
| Pipeline, stage, company, contact, lead, deal | Active ↔ Archived | Archive is reversible in principle. Restore rights equal archive rights (BR-CUS-018, D33; restore operations in Leads and Sales) |

## 4. Ownership and visibility

These rules restate [requirements](../requirements.md#business-rules) as one model. Module specifications apply them; they may not redefine them.

**Record owner.** Companies, contacts, leads and deals have a nullable `owner_membership_id`. Null means unassigned.

**Visibility scope** of a member in a workspace (BR-TEN-010):

| Role | Sees |
|---|---|
| Owner, Admin | Every record in the workspace, including unassigned ones |
| Manager | Records they own, plus records owned by members of every team in which they are a team manager |
| Rep | Records they own |

**Derived visibility** (proposed; each confirmed in its specification):

| Record | Visible when |
|---|---|
| Activity | Its target record is visible (follows from R09's timeline rule) |
| Task | Its assignee, or anyone who can see its target (BR-ENG-014, D35) |
| Deal contact, lifecycle history | The deal is visible |
| Pipelines and stages | Always, to every active member. Configuration, not customer data |
| Audit entries | Owner and Admin only |
| Related records shown on another record | Checked independently. A visible deal may show a company the member cannot open; it shows as restricted, with no name, count or link |

**Editing.** Reps create records they own and edit only those. Managers edit, reassign and archive within their scope; the new owner must also be in their scope. Owner and Admin can do everything except what membership rules reserve to the Owner role. Nobody, including Owners and Admins, can assign an unassigned record to themselves ([requirements](../requirements.md#business-rules)); an Owner or Admin assigns it to someone else. *Corrected 2026-12-04 and confirmed by the owner (D33): the earlier text wrongly exempted Owners and Admins.*

Settled by W7 (D29): a deactivated member stays in their teams, so their managers keep seeing their records until reassignment.

## 5. Invariants

Global rules each module must enforce and test. IDs follow D18; the source column links back to requirements and decisions.

| ID | Rule | Source | Enforced by |
|---|---|---|---|
| BR-IDN-001 | A user's normalized email is unique across Folio | R01 | DB unique (built) |
| BR-IDN-002 | Verification, reset and refresh secrets are single-use; stored only as hashes | R01, security | DB + service (built) |
| BR-IDN-003 | A password reset revokes every session of the user | R01 | Service (built) |
| BR-TEN-001 | A workspace always has at least one active membership with the Owner role | R02 | Transactional check under lock |
| BR-TEN-002 | At most one membership per user per workspace | DB design | DB unique |
| BR-TEN-003 | An invitation is accepted at most once and not after it expires | R02 | Atomic consume |
| BR-TEN-004 | Only the Owner role can grant Admin. Admins cannot change an Owner's membership or grant Owner | Requirements | Policy |
| BR-TEN-005 | Workspace currency cannot change after the first deal exists | Requirements | Currency lock set in the first deal's transaction (D27) |
| BR-TEN-006 | A team member must be an active membership of the same workspace | DB design | Composite FK + check |
| BR-TEN-010 | Visibility scope (§4) applies to every list, detail, search, count, report, export and job | R03, R12 | Policy + RLS for tenant boundary |
| BR-TEN-011 | A record owner or assignee must be an active membership of the same workspace when set | R03, R10 | Service + composite FK |
| BR-AUD-001 | Audit entries are append-only, redacted and written in the same transaction as the change | R14 | Owner's unit of work; no update grants |
| BR-CUS-001 | An active contact's normalized email is unique within its workspace | R04, D03 | Partial unique index |
| BR-CUS-002 | A contact belongs to at most one company, in the same workspace | R04 | Composite FK |
| BR-CUS-003 | Duplicates are suggested, never merged automatically | R04 | No merge path in MVP |
| BR-LEA-001 | Lead status changes follow §3 only; finished leads change only by authorized archiving | R05 | State machine |
| BR-LEA-002 | Only a Qualified lead can be converted, exactly once | R06 | Lock + status check + idempotency key |
| BR-LEA-003 | Conversion creates or reuses the contact, optional company and optional deal and marks the lead Converted in one transaction, or changes nothing | R06 | Unit of work (§6) |
| BR-LEA-004 | Reuse during conversion never overwrites the reused record's fields | API contracts | Service |
| BR-SAL-001 | Each pipeline has at least one active stage in each category (Open, Won, Lost) | R07 | Transactional check |
| BR-SAL-002 | A deal's stage belongs to its pipeline; deals never change pipeline | R07, R08 | Composite FK |
| BR-SAL-003 | A deal has at most one primary contact; each contact appears at most once per deal | R08 | Partial unique + unique |
| BR-SAL-004 | Won stages have probability 100, Lost 0, Open 0–100. Closing as Lost requires a loss reason | R07, R08 | Check + service |
| BR-SAL-005 | A closed deal must be reopened before its stage or closing amount changes. Reopening clears current close fields | Requirements | State machine |
| BR-SAL-006 | Deal creation, every amount change, stage change, close and reopen append one history entry with a strictly increasing sequence, in the same transaction; entries are never changed or removed (D64) | R08 | Unique (deal, sequence); insert-only grants and a refusing trigger |
| BR-SAL-007 | A stage holding open, non-archived deals, or the last active stage of a category, cannot be archived. Closed and archived deals keep their stage when it is archived; an archived stage receives no deal (D50) | R07 | Transactional check |
| BR-ENG-001 | An activity or task targets exactly one lead, contact, company or deal in the same workspace | R09, R10 | Check + composite FKs |
| BR-ENG-002 | A task's assignee is active and allowed to see the target record | R10 | Service, rechecked before reminders |
| BR-ENG-003 | At most one onboarding task per deal, ever (D06) | R11 | Unique source deal |

## 6. Cross-aggregate consistency

| Use case | Aggregates changed | Consistency | Why |
|---|---|---|---|
| Workspace creation | Workspace, Owner membership, no default pipeline (W1, D29), audit | One transaction | A workspace must never exist without an Owner |
| Lead conversion | Lead, Contact, optional Company, optional Deal with history, audit, idempotency record | One transaction across Leads, Customers and Sales (D14) | All-or-nothing is a requirement (R06) |
| First deal in a workspace | Deal, Workspace currency lock | One transaction (D27) | Currency must not change once money is recorded |
| Deal won → onboarding task | Deal; later Task | Eventual, via `EVT-sales.deal-won.v1` (event catalog) | Task creation must not block or fail the move |
| Task change → reminders | Task, Reminder | One transaction (same aggregate) | Reminder generation must match the task |
| Invitation issued → email | Invitation; later delivery | Eventual (D26) | No network call inside a transaction |
| Any change → audit | The aggregate, audit entry | Same transaction | Audit must not miss committed changes |

Any other cross-aggregate change needs a decision record.

## 7. Tenant boundary

| Scope | Entities | Rule |
|---|---|---|
| Global | User, Session, verification and reset tokens | Never contain workspace data. Readable only by Identity |
| Tenant | Everything else in §1 | `workspace_id NOT NULL`, composite tenant foreign keys, RLS with transaction-local workspace context |
| Bootstrap exceptions | Workspace creation; listing a user's memberships; looking up an invitation by token | Context-keyed RLS policies (D31); no privileged operation or RLS bypass ([Platform §2](../modules/platform/specification.md#2-context-and-bootstrap-access-req-plt-002-006)) |
| Platform (no tenant data) | Outbox, idempotency and processed-event rows carry `workspace_id` for context, but payloads hold IDs, not customer data | Workers take tenant context from the persisted row, never from a queue payload alone |

## 8. Deletion, archival and retention

| Data | MVP rule | Retention |
|---|---|---|
| Companies, contacts, leads, deals, pipelines, stages | Archive only | Kept while the workspace exists |
| Activities, tasks, reminders | No delete in the MVP. Authors edit their activities; Owners and Admins archive them (BR-ENG-012, D35) | Kept while the workspace exists |
| Deal lifecycle history, audit entries | Append only | Kept while the workspace exists |
| Sessions, tokens, idempotency keys, processed events, published outbox rows | Expire; consumed or expired rows may be purged | Purge periods in Platform §9 (D35) |
| A whole workspace | Erased on its owner's request (G3; D25, proposed). The only hard delete in Folio | Erased from the live database. Erased data remains in encrypted backups until they age out (30 days), and an erasure ledger is re-applied after any restore |
| A user account | `[OPEN]`: user self-deletion is not in R01. Needs the same legal review as G3 | — |

## 9. Workflows that cross modules

Specified in Phase 3 (`docs/workflows/`). Each names its participants here so the registry can check dependencies.

| Workflow | Participants |
|---|---|
| Registration and workspace onboarding | Identity, Tenancy, Audit, Sales (default pipeline if seeded) |
| Invitation and permission assignment | Tenancy, Identity, Audit, Platform delivery |
| Manual lead creation, assignment, qualification | Leads, Tenancy, Audit, Customers (duplicate hints for leads and contacts, W8) |
| Lead conversion | Leads, Customers, Sales, Tenancy, Audit, Platform (idempotency) |
| Deal creation and stage progression, won and lost | Sales, Customers, Tenancy, Audit, Engagement (onboarding task) |
| Follow-up activity and task | Engagement, record owners, Tenancy, Platform (reminders) |
| Customer history and reporting | Engagement, Analytics, all record owners |
| Staff departure and reassignment | Tenancy, every record owner, Engagement, Audit |
| Workspace erasure | Tenancy, every module, Platform |
| Third-party lead ingestion, customer communication | Post-MVP: Acquisition, Integrations, Conversations (charter depth) |

## 10. Post-MVP extension points

Designed so the MVP does not block them; not approved for implementation (D15).

| Extension | Attaches to | MVP design that keeps it possible |
|---|---|---|
| Custom fields (CAP-040) | Company, contact, lead, deal | Field registry and filter AST already keyed by field descriptors ([metadata design](../metadata-driven-design.md)) |
| Conversations (CAP-052) | Contact, lead, company; membership or team as assignee | Activities stay the record of logged work; messages become a separate entity linked to records, not a new activity type |
| Departments and custom roles (CAP-042) | Membership, team | Visibility computed by one Tenancy policy function, not repeated in each module |
| Lead ingestion (CAP-061, CAP-063) | Lead | Lead source field exists; ingestion creates leads through the Leads public command, like the UI |
| Automation (CAP-071) | Domain events | Events are versioned and persisted from the MVP onward |
| Lifecycle stages (CAP-101) | Contact, company | "Customer" has no stored status, so nothing to migrate |
