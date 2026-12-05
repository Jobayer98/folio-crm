# MOD-SAL Sales: specification

Status: Approved 2026-12-04 (D34); amended by TA-2 (D35), the Analytics contracts (D36) and stage archiving (D50). Readiness: **Blocked** (section N).
Purpose: exactly how pipelines, stages and deals behave, including the board, closing, reopening, history and the Sales side of lead conversion.
Depends on: [module index](../README.md), [domain model](../../architecture/domain-model.md) (deal lifecycle, BR-SAL-*), [WF-12 to WF-15](../../workflows/sales-lifecycle.md), [WF-10](../../workflows/lead-lifecycle.md#wf-10--lead-conversion), [Customers](../customers/specification.md), [Tenancy](../tenancy/specification.md) (`lockCurrency`), [Platform](../platform/specification.md) (§7 outbox), [event catalog](../../architecture/event-catalog.md#evt-salesdeal-wonv1), [requirements](../../requirements.md) R07, R08, R13, decisions D03, D05, D06, D27–D29.
Authoritative for: `REQ-SAL-*`, `US-SAL-*`, `BR-SAL-*` beyond the domain model's, Sales tables, the stage template and operation IDs. Criteria: [acceptance-criteria.md](acceptance-criteria.md).

## In plain terms

A pipeline is a business's own sales process: a set of named stages, each with a win probability, ending in Won and Lost. Deals move across the board from stage to stage. Every move is recorded. If two people move the same deal at once, one of them is told to refresh, so nothing is ever overwritten silently. Closing as lost needs a reason. A closed deal is changed only by reopening it. The first time a deal is won, Folio later creates one onboarding task.

## A. Overview

| | |
|---|---|
| Module | MOD-SAL, `apps/api/src/sales`, schema `packages/database/src/schema/sales.ts`, web `apps/web/features/sales` |
| Release | MVP, CAP-011, CAP-012, CAP-013. M05-C01 to M05-C05 |
| Actors | Owner and Admin configure pipelines; all roles work deals within scope |
| In scope | Pipelines and stages; deals with company and contacts; reassign, archive, restore; board order; move, close, reopen; stage history; conversion capability; currency lock trigger; `deal-won` event |
| Out of scope | Products and quotes (CAP-090, CAP-091), targets (CAP-094), multi-currency (CAP-124), automation (CAP-071), moving deals between pipelines (forbidden, BR-SAL-002) |
| Depends on | TEN, CUS, AUD, PLT |
| Owned data | `pipelines`, `pipeline_stages`, `deals`, `deal_contacts`, `deal_stage_history` |

## B. Functional requirements

| ID | Parent | Requirement | Release |
|---|---|---|---|
| REQ-SAL-001 | R07 | Owner and Admin create a pipeline together with its stages (at least one Open, one Won, one Lost) | M05-C01 |
| REQ-SAL-002 | R07 | Owner and Admin rename pipelines; add, rename, reorder, re-weight, archive and restore stages within BR-SAL-001, 007, 010–012 | M05-C01 |
| REQ-SAL-003 | R07 | Owner and Admin archive and restore pipelines (BR-SAL-013) | M05-C01 |
| REQ-SAL-004 | R08 | Create a deal in an Open stage with title, amount, optional company, contacts (at most one primary), owner, expected close date | M05-C02 |
| REQ-SAL-005 | R08 | Edit, reassign, archive and restore deals within scope, with version checks | M05-C02 |
| REQ-SAL-006 | R08 | Move a deal between stages of its pipeline and reorder it within a stage; stale versions or neighbours return 409 | M05-C04, C05 |
| REQ-SAL-007 | R08 | Close as Won or Lost (loss reason required) with a closing amount; reopen into an Open stage | M05-C04 |
| REQ-SAL-008 | R08 | Record a history entry at creation and every stage change, with close snapshots | M05-C02, C04 |
| REQ-SAL-009 | R11 | Emit `EVT-sales.deal-won.v1` in the closing transaction for every close as Won | M05-C04 |
| REQ-SAL-010 | R06 | Offer `createDealForConversion` to Leads in its unit of work | M05-C03 |
| REQ-SAL-011 | R02 | Lock the workspace currency in the transaction that creates the workspace's first deal | M05-C02 |
| REQ-SAL-012 | R08, R12 | Board per pipeline and list views with filters, within scope, with per-stage totals over visible deals | M05-C05 |
| REQ-SAL-013 | R14 | Audit every change except in-stage reorders (BR-SAL-018) | M05 |

## C. User stories

| ID | Story | REQs |
|---|---|---|
| US-SAL-001 | As an Owner, I want to define my own sales stages and their win chances, so that the board matches how we sell | 001, 002 |
| US-SAL-002 | As a rep, I want to create a deal for a company and its contacts, so that I track what I might win | 004 |
| US-SAL-003 | As a rep, I want to drag a deal to the next stage, so that my pipeline stays current with no paperwork | 006 |
| US-SAL-004 | As a rep, I want to mark a deal lost with a reason, so that we learn why we lose | 007 |
| US-SAL-005 | As a manager, I want to see my team's board with stage totals, so that I know what is coming | 012 |
| US-SAL-006 | As a manager, I want to see a deal's stage history, so that I know where it stalled | 008 |
| US-SAL-007 | As a rep, I want to reopen a deal the customer revived, so that it returns to the pipeline | 007 |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-SAL-001 to AC-SAL-044.

## E. Business rules

Shared: BR-SAL-001 to 007 ([domain model](../../architecture/domain-model.md#5-invariants)).

| ID | Rule |
|---|---|
| BR-SAL-010 | A stage's category (Open, Won, Lost) is fixed when it is created; Won stages have probability 100, Lost 0, Open 0–100 integers |
| BR-SAL-011 | Stage names are 1–100 code points, unique (case-insensitive) among active stages of the pipeline. Pipeline names are 1–100, unique among active pipelines of the workspace |
| BR-SAL-012 | At most 20 active pipelines per workspace and 30 active stages per pipeline (*settled by this specification, D34*) |
| BR-SAL-013 | A pipeline can be archived only when it has no Open, non-archived deals. Its closed deals stay readable. Restoring is always allowed |
| BR-SAL-014 | Deals are created only in Open stages (*settled by this specification, D34*); closing happens afterwards |
| BR-SAL-015 | Title 1–200 code points. Amount is required, a decimal string from 0 to 9999999999999999.99 with at most 2 decimals, in the workspace currency (*settled by this specification, D34*: required, 0 allowed for unknown). Expected close date is optional (`YYYY-MM-DD`) |
| BR-SAL-016 | Closing amount defaults to the current amount and may be edited in the close dialog; same bounds as amount. Loss reason is free text, 1–500 code points (*settled by this specification, D34*) |
| BR-SAL-017 | Deal contacts: at most 50 per deal; each is a visible active contact; at most one primary; an optional relationship label, free text up to 100 code points (*settled by this specification, D34*) |
| BR-SAL-018 | Reorders within a stage do not create history or audit entries (*settled by this specification, D34*); stage changes always do |
| BR-SAL-019 | Order within a stage uses `sort_order` integers with gaps of 1,024; when no gap remains between neighbours, the stage's open deals are renumbered in the same transaction |
| BR-SAL-020 | Archived deals leave the board and default lists and are excluded from every report metric (*settled by this specification, D34*; confirmed in the Analytics specification) |
| BR-SAL-021 | Owner rules follow BR-CUS-015 and BR-LEA-016: nobody assigns an unassigned deal to themselves |
| BR-SAL-022 | Stage template for a new pipeline, pre-filled in the form and fully editable (W1): Open "New" 10, "Qualified" 25, "Proposal" 50, "Negotiation" 75; Won "Won" 100; Lost "Lost" 0 (*settled by this specification, D34*) |
| BR-SAL-023 | Archiving a stage (BR-SAL-007, D50): only open, non-archived deals block it. Closed and archived deals keep their `stage_id`, and nothing is moved or rewritten. An archived stage is never the target of a create, move or reopen. Won and lost metrics count by stage category, which never changes (BR-SAL-010), so archiving a Won or Lost stage leaves revenue unchanged. Wherever a deal or history entry names an archived stage, the name is shown with an "Archived" marker |

Audited actions: `pipeline.created`, `pipeline.updated`, `pipeline.archived`, `pipeline.restored`, `stage.created`, `stage.updated`, `stage.archived`, `stage.restored`, `deal.created`, `deal.updated`, `deal.reassigned`, `deal.moved`, `deal.won`, `deal.lost`, `deal.reopened`, `deal.archived`, `deal.restored`, `deal.contact-added`, `deal.contact-removed`. The loss reason is recorded as changed without its text (BR-AUD-003).

## F. Database design

All tables: `workspace_id` not null, unique `(workspace_id, id)`, RLS by `app.workspace_id`, `created_at`/`updated_at` where mutable.

| Table | Column | Type | Null | Constraints |
|---|---|---|---|---|
| `pipelines` | `name` | text | no | BR-SAL-011; partial unique `(workspace_id, lower(name)) WHERE archived_at IS NULL` |
| | `archived_at`, `version` | timestamptz, integer | yes, no | |
| `pipeline_stages` | `pipeline_id` | uuid | no | Composite FK to pipelines; unique `(workspace_id, pipeline_id, id)` for the deal FK |
| | `name` | text | no | Partial unique `(workspace_id, pipeline_id, lower(name)) WHERE archived_at IS NULL` |
| | `category` | text | no | `OPEN`, `WON`, `LOST`; never updated (trigger) |
| | `probability` | smallint | no | Check: `WON` → 100, `LOST` → 0, `OPEN` → 0–100 |
| | `position` | integer | no | Order on the board; unique among active stages of a pipeline (deferrable) |
| | `archived_at` | timestamptz | yes | |
| `deals` | `pipeline_id`, `stage_id` | uuid | no | Composite FK `(workspace_id, pipeline_id, stage_id)` to stages (BR-SAL-002) |
| | `title` | text | no | 1–200 |
| | `amount`, `closing_amount` | numeric(18,2) | no, yes | `>= 0` and `<= 9999999999999999.99` |
| | `company_id` | uuid | yes | Composite FK to companies |
| | `owner_membership_id` | uuid | yes | Composite FK to memberships |
| | `expected_close_date` | date | yes | |
| | `closed_at` | timestamptz | yes | Set exactly when the current stage category is Won or Lost (service-enforced; tested) |
| | `lost_reason` | text | yes | 1–500; set exactly when closed as Lost |
| | `sort_order` | bigint | no | Gapped order within the stage |
| | `version` | integer | no | Default 1 |
| | `archived_at` | timestamptz | yes | |
| `deal_contacts` | `deal_id`, `contact_id` | uuid | no | PK `(deal_id, contact_id)`; composite FKs to deals and contacts |
| | `is_primary` | boolean | no | Partial unique `(deal_id) WHERE is_primary` |
| | `relationship_label` | text | yes | At most 100 |
| `deal_stage_history` | `deal_id` | uuid | no | Composite FK; unique `(deal_id, sequence)` |
| | `sequence` | integer | no | 1 at creation, then +1 |
| | `from_stage_id`, `to_stage_id` | uuid | yes, no | |
| | `to_category` | text | no | Snapshot |
| | `closing_amount`, `lost_reason` | numeric(18,2), text | yes | Snapshot when the entry closes the deal |
| | `changed_by_membership_id` | uuid | yes | Null for system changes |
| | `changed_at` | timestamptz | no | Commit-time clock |

```mermaid
erDiagram
  PIPELINES ||--|{ PIPELINE_STAGES : contains
  PIPELINE_STAGES ||--o{ DEALS : "current stage"
  DEALS ||--o{ DEAL_CONTACTS : involves
  CONTACTS ||--o{ DEAL_CONTACTS : "takes part in"
  COMPANIES |o--o{ DEALS : for
  DEALS ||--|{ DEAL_STAGE_HISTORY : records
```

**Indexes.** Deals: `(workspace_id, pipeline_id, stage_id, sort_order, id) WHERE archived_at IS NULL` for the board; `(workspace_id, owner_membership_id, created_at, id)`; `(workspace_id, company_id)`; `(workspace_id, closed_at) WHERE closed_at IS NOT NULL` for reports. History: `(workspace_id, deal_id, sequence)`. Deal contacts: `(workspace_id, contact_id)`.

**Concurrency and locks** ([architecture](../../architecture.md#cross-context-consistency)). Pipeline configuration: lock the pipeline, then its stages in ID order. Every deal create, move, reorder, close, reopen and archive: lock pipeline → stages in ID order → deal, then check `expectedVersion`. A version mismatch returns 409 and changes nothing. Rebalancing (BR-SAL-019) happens under the same locks.

**Migrations.** M05-C01 pipelines and stages; M05-C02 deals, deal contacts, history; additive with RLS. No backfill.

## G. API design

Workspace-scoped; session, CSRF, Origin; hidden or missing returns 404.

| Operation ID | Method and path | Permission | Request highlights | Success | Errors |
|---|---|---|---|---|---|
| `listPipelines` | GET `/pipelines` | `pipelines.read` | `includeArchived` | 200 pipelines with stages | — |
| `createPipeline` | POST `/pipelines` | `pipelines.manage` | `{name, stages: [{name, category, probability}]}` in board order | 201 | 400, 409 `DUPLICATE_NAME`, 409 `LIMIT_REACHED` |
| `updatePipeline` | PATCH `/pipelines/{pipelineId}` | `pipelines.manage` | `{expectedVersion, name}` | 200 | 400, 404, 409 |
| `archivePipeline` | DELETE `/pipelines/{pipelineId}` | `pipelines.manage` | `expectedVersion` | 204 | 404, 409 `PIPELINE_HAS_OPEN_DEALS` |
| `restorePipeline` | POST `/pipelines/{pipelineId}/restore` | `pipelines.manage` | | 200 | 404, 409 `DUPLICATE_NAME`, 409 `LIMIT_REACHED` |
| `createStage` | POST `/pipelines/{pipelineId}/stages` | `pipelines.manage` | `{expectedVersion, name, category, probability, position}` | 201 | 400, 404, 409 |
| `updateStage` | PATCH `/pipelines/{pipelineId}/stages/{stageId}` | `pipelines.manage` | `{expectedVersion, name?, probability?, position?}` | 200 | 400, 404, 409 |
| `archiveStage` | DELETE `/pipelines/{pipelineId}/stages/{stageId}` | `pipelines.manage` | `expectedVersion`; blocked only by open, non-archived deals (BR-SAL-023) | 204 | 404, 409 `STAGE_HAS_DEALS`, 409 `LAST_STAGE_OF_CATEGORY` |
| `restoreStage` | POST `/pipelines/{pipelineId}/stages/{stageId}/restore` | `pipelines.manage` | `{expectedVersion}` | 200 | 404, 409 |
| `getBoard` | GET `/pipelines/{pipelineId}/board` | `deals.read` | `stageId`, `cursor`, `limit` (50, max 100), `owner` | 200 per-stage pages of visible open deals plus per-stage count and sum of visible deals; Won and Lost columns show deals closed in the last 30 days (*settled by this specification, D34*) | 404 |
| `listDeals` | GET `/deals` | `deals.read` | `cursor`, `limit`, `sort`, `pipelineId`, `stageId`, `state` (`open`, `won`, `lost`), `owner`, `companyId`, `contactId`, `q`, `archived` | 200 | 400 |
| `createDeal` | POST `/deals` | `deals.create` | `{title, amount, pipelineId, stageId, companyId?, contacts?: [{contactId, isPrimary, relationshipLabel?}], ownerMembershipId?, expectedCloseDate?}` | 201 | 400 `STAGE_NOT_OPEN`, 403, 404 |
| `getDeal` | GET `/deals/{dealId}` | `deals.read` | | 200 with contacts, stage, version | 404 |
| `updateDeal` | PATCH `/deals/{dealId}` | `deals.update` | `{expectedVersion, title?, amount?, companyId?, expectedCloseDate?, ownerMembershipId?}`; owner needs `deals.reassign`; amount on a closed deal refused | 200 | 400, 403, 404, 409 `VERSION_CONFLICT`, 409 `DEAL_CLOSED` |
| `putDealContact` | PUT `/deals/{dealId}/contacts/{contactId}` | `deals.update` | `{expectedVersion, isPrimary, relationshipLabel?}` | 200 | 400, 404, 409 |
| `removeDealContact` | DELETE `/deals/{dealId}/contacts/{contactId}` | `deals.update` | `expectedVersion` | 204 | 404, 409 |
| `moveDeal` | POST `/deals/{dealId}/move` | `deals.update` | `{expectedVersion, targetStageId, beforeDealId?, afterDealId?, closingAmount?, lostReason?}`; a Won or Lost target closes the deal | 200 new version and position | 400 `LOST_REASON_REQUIRED`, 400 `STAGE_NOT_IN_PIPELINE`, 404, 409 `VERSION_CONFLICT`, 409 `STALE_NEIGHBOUR`, 409 `DEAL_CLOSED` |
| `reorderDeal` | POST `/deals/{dealId}/reorder` | `deals.update` | `{expectedVersion, beforeDealId?, afterDealId?}` | 200 | 404, 409 |
| `reopenDeal` | POST `/deals/{dealId}/reopen` | `deals.update` | `{expectedVersion, targetStageId}` (Open stage) | 200 | 400 `STAGE_NOT_OPEN`, 404, 409 `DEAL_NOT_CLOSED` |
| `archiveDeal` | DELETE `/deals/{dealId}` | `deals.archive` | `expectedVersion` | 204 | 404, 409 |
| `restoreDeal` | POST `/deals/{dealId}/restore` | `deals.archive` | `{expectedVersion}` | 200 | 404, 409 |
| `getDealHistory` | GET `/deals/{dealId}/history` | `deals.read` | `cursor`, `limit` | 200 entries in sequence order | 404 |

Moving a closed deal to another stage returns 409 `DEAL_CLOSED`; reopen first (BR-SAL-005).

## H. Cross-module contracts

| Offered (`sales/public.ts`) | Used by | Behaviour |
|---|---|---|
| `createDealForConversion(uow, actor, owner, {title, amount, pipelineId, stageId, companyId?, contactId})` | LEA | Same rules as `createDeal`, the converted contact as primary; locks currency if first deal; returns the deal ID |
| `assertVisible(uow, actor, dealIds)` | ENG | Not found unless every deal exists and is visible |
| `dealIdsFor(uow, actor, {companyId?, contactId?}, limit)` | ENG (W11 timelines) | IDs of visible deals of the company or with the contact, at most `limit` (TA-2, D35) |
| `summaries(uow, actor, ids)` | ENG, ANL | Title, stage, state, archived flag, or restricted marker |
| `query`, `search`, `reportAggregates`, `funnel`, `stageDurations` | ANL (M08) | Signatures and rules in [Analytics §H](../analytics/specification.md#h-cross-module-contracts) (D36) |
| `EVT-sales.deal-won.v1` | ENG (M07) | Written with the Platform outbox in the closing transaction |
| Purger | PLT | History, deal contacts, deals, stages, pipelines, in that order |

Uses: TEN `visibilityScope`, `assertActiveMember`, `lockCurrency`; CUS `assertVisible`, `summaries`; AUD `append`; PLT unit of work, outbox (§7, to be specified before M05-C04). Prohibited: other modules reading Sales tables; any caller changing `sort_order` or history directly.

## I. Authorization and security

| Permission | Owner | Admin | Manager | Rep |
|---|---|---|---|---|
| `pipelines.read` | ✓ | ✓ | ✓ | ✓ |
| `pipelines.manage` | ✓ | ✓ | | |
| `deals.read`, `deals.update` | All | All | Scope | Own |
| `deals.create` | ✓ (any owner or none) | ✓ | ✓ (owner in scope) | ✓ (self) |
| `deals.reassign` | Any active member or unassign; not self for unassigned | Same | Within scope | — |
| `deals.archive` | All | All | Scope | — |

| Threat | Control | Criterion |
|---|---|---|
| Two members move the same deal; history corrupted | Lock order plus version check; one 409 | AC-SAL-020 |
| Concurrent reorders lose a card or duplicate a position | Locks, neighbour check, rebalance in one transaction | AC-SAL-023 |
| Moving a deal into another pipeline's stage | Composite FK plus check | AC-SAL-021 |
| Board totals reveal invisible deals | Counts and sums over visible deals only | AC-SAL-027 |
| A Rep edits stage probabilities to inflate the forecast | `pipelines.manage` for Owner and Admin only | AC-SAL-005 |
| Duplicate onboarding tasks from repeated wins | One event per win; consumer deduplicates (BR-ENG-003) | AC-SAL-030 |
| Lock-order deadlocks under heavy board use | Fixed order; bounded retry for safe operations (Platform §1) | AC-SAL-024 |

## J. UI and UX

| Page | Route (proposed) | Contents |
|---|---|---|
| Board | `/w/{workspaceId}/deals` | Pipeline selector, owner filter, columns with stage name, probability, count and total of visible deals; cards with title, amount, owner, expected close date; horizontal scroll inside the board only; list view toggle |
| Deal detail | `/w/{workspaceId}/deals/{dealId}` | Summary and edit, stage control, close and reopen, contacts with primary marker, company, history tab, timeline (M06) |
| Close dialog | From the board or detail | Closing amount (pre-filled), loss reason for Lost; never optimistic |
| Pipeline settings | `/w/{workspaceId}/settings/pipelines` | Owner and Admin: pipeline list, stage editor with drag to reorder, probability inputs, archive with reasons why it is blocked |

Archiving a stage (D50): the stage editor offers "Archive stage", never "Delete". When open deals block it, the dialog says "Move its open deals to another stage first" (no bulk move in the MVP). Deal detail, lists and history show an archived stage's name with an "Archived" marker. **[OPEN]** (D50): whether the `STAGE_HAS_DEALS` response carries the number of open deals, and whether deals recently closed in an archived Won or Lost stage still appear in the board's closed columns. Archived stages have no column of their own.

A workspace with no pipeline shows Owners and Admins "Create your pipeline" with the template, and Managers and Reps "No pipeline yet. Ask an Owner or Admin to set one up." (V-11, D40).

Board interaction ([UI design](../../ui-ux.md#interaction-rules)): optimistic drag within the Open category with rollback on 409 and a message ("This deal changed. The board was refreshed."); keyboard move via a "Move to…" menu and arrow-key reordering announced to screen readers; drags into Won or Lost open the close dialog first. Amounts use the workspace currency with locale formatting and tabular numbers. Lazy-load the board; test 50 consecutive moves for retained memory ([UI design](../../ui-ux.md#performance-and-memory-acceptance)).

## K. Non-functional

Proposed targets (measured in M09): board first load p95 under 500 ms for a pipeline with 5,000 open deals; move p95 under 300 ms; no lost or duplicated card positions under 20 concurrent movers.

## L. Testing

| ID | Level | Covers |
|---|---|---|
| TC-SAL-001 | Integration | Pipeline and stage configuration rules and limits |
| TC-SAL-002 | Integration | Deal create, edit, contacts, currency lock |
| TC-SAL-003 | Integration, separate connections | Move, close, reopen, version conflicts, history sequence |
| TC-SAL-004 | Integration, concurrent | Reorder and rebalance under contention; deadlock absence |
| TC-SAL-005 | Integration | Visibility, cross-tenant IDs, board totals by scope |
| TC-SAL-006 | Integration | Outbox row for each Won close, atomic with the close |
| TC-SAL-007 | Contract | Every operation and error |
| TC-SAL-008 | Browser | Board drag and keyboard moves, close dialog, conflict refresh, 320 px, 50-move memory profile |

## M. Implementation plan

| Chore | Scope |
|---|---|
| M05-C01 | Pipelines and stages, settings UI with the template (BR-SAL-022) |
| M05-C02 | Deals, contacts, history entry 1, currency lock, detail UI, list view |
| M05-C03 | `createDealForConversion` (with Leads conversion) |
| M05-C04 | Move, close, reopen, history snapshots, `deal-won` outbox write (needs Platform §7) |
| M05-C05 | Board, reorder and rebalance, keyboard board, concurrency tests |

## N. Readiness

**Blocked** until:

- [x] This specification approved, including BR-SAL-012 limits, BR-SAL-014 open-only creation, BR-SAL-015 amount required, BR-SAL-016 closing defaults and reason format, BR-SAL-017 contacts, BR-SAL-018 reorders not audited, BR-SAL-020 archived deals excluded, BR-SAL-022 template and the board closed-column window (D34)
- [x] Platform §7 (outbox) approved (D35)
- [ ] D01, D03, D05, D14 accepted (D01, D14 by D44; D03 by D52; D05 still open)
- [x] Threat model M05 section accepted (D34)
- [ ] M04 complete
