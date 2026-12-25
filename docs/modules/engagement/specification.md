# MOD-ENG Engagement: specification

Status: Approved 2026-12-04 (D35); amended by D80 (earliest activity date). Readiness: **Blocked** (section N).
Purpose: exactly how activities, tasks, reminders, timelines and the onboarding task behave.
Depends on: [module index](../README.md), [domain model](../../architecture/domain-model.md) (task and reminder lifecycle, BR-ENG-*), [WF-07, WF-08](../../workflows/engagement-lifecycle.md), [WF-14, WF-15](../../workflows/sales-lifecycle.md), [Platform §7–9](../platform/specification.md), [event catalog](../../architecture/event-catalog.md#evt-salesdeal-wonv1), [requirements](../../requirements.md) R09–R11, decisions D06, D07, D29.
Authoritative for: `REQ-ENG-*`, `US-ENG-*`, `BR-ENG-*` beyond the domain model's, Engagement tables, the onboarding task definition and operation IDs. Criteria: [acceptance-criteria.md](acceptance-criteria.md).

## In plain terms

Engagement is the follow-up memory of the team. Members log what happened (calls, emails, meetings, notes) on a lead, contact, company or deal, and those entries build each record's timeline. Tasks say what must happen next, by whom and by when; reminders email the person responsible at the chosen time, but only if the task is still open and they can still see the record. When a deal is first won, one onboarding task is created automatically.

## A. Overview

| | |
|---|---|
| Module | MOD-ENG, `apps/api/src/engagement`, schema `packages/database/src/schema/engagement.ts`, worker handlers in `apps/worker`, web `apps/web/features/engagement` |
| Release | MVP, CAP-014 to CAP-017. M06-C01 to C04, M07-C02, M07-C04 |
| Actors | All roles within scope; the system (onboarding task, reminder delivery) |
| In scope | Activities, timelines, tasks, My Tasks, reminders and their delivery, onboarding task |
| Out of scope | Synced or sent messages (CAP-051–CAP-054), in-app notifications (CAP-036), attachments (CAP-035), automation rules (CAP-071), calendar sync |
| Depends on | TEN, CUS, LEA, SAL (visibility, summaries, related IDs), AUD, PLT (unit of work, events, jobs, email) |
| Owned data | `activities`, `tasks`, `reminders` |

## B. Functional requirements

| ID | Parent | Requirement | Release |
|---|---|---|---|
| REQ-ENG-001 | R09 | Log a call, email, meeting or note on exactly one visible record | M06-C01 |
| REQ-ENG-002 | R09 | The author edits their activity; Owner and Admin archive any activity (BR-ENG-012) | M06-C01 |
| REQ-ENG-003 | R09 | Show a record's timeline composed per W11, filtered by visibility, without duplicates | M06-C02 |
| REQ-ENG-004 | R10 | Create a task on one visible record with title, due time, priority and an assignee allowed by BR-ENG-013 | M06-C03 |
| REQ-ENG-005 | R10 | Edit, reassign, complete, cancel and reopen tasks within rights | M06-C03 |
| REQ-ENG-006 | R10 | My Tasks: the member's tasks grouped Overdue, Today, Upcoming in the workspace timezone | M06-C03 |
| REQ-ENG-007 | R11 | Add, reschedule and cancel reminders on a task | M06-C04 |
| REQ-ENG-008 | R11 | Deliver due reminders by email after re-checking the task, generation and assignee; retry failures | M07-C02 |
| REQ-ENG-009 | R11 | Create one onboarding task the first time a deal is won (D06) | M07-C04 |
| REQ-ENG-010 | R14 | Audit every change | M06–M07 |

## C. User stories

| ID | Story | REQs |
|---|---|---|
| US-ENG-001 | As a rep, I want to log a call in a few seconds, so that the team knows what was said | 001 |
| US-ENG-002 | As a rep, I want to open a company and see every call, meeting and note across its people and deals, so that I'm prepared | 003 |
| US-ENG-003 | As a rep, I want to set a follow-up task with a reminder, so that I don't forget to call back | 004, 007 |
| US-ENG-004 | As a rep, I want one list of what is overdue, due today and coming up, so that I plan my day | 006 |
| US-ENG-005 | As a manager, I want to reassign a task when someone is away, so that customers aren't left waiting | 005 |
| US-ENG-006 | As an Owner, I want a hand-off task created automatically when a deal is won, so that onboarding never slips | 009 |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-ENG-001 to AC-ENG-037.

## E. Business rules

Shared: BR-ENG-001 to 003 ([domain model](../../architecture/domain-model.md#5-invariants)).

| ID | Rule |
|---|---|
| BR-ENG-010 | Activity: type (`CALL`, `EMAIL`, `MEETING`, `NOTE`), subject 1–200, optional description up to 5,000 (plain text, line breaks kept), `occurred_at` required, defaulting to now and not more than 5 minutes in the future (*settled by this specification, D35*); not before 1 January 2000 (D80) |
| BR-ENG-011 | Logging requires that the target record is visible to the actor; edit rights on the target are not needed (*settled by this specification, D35*) |
| BR-ENG-012 | The author may edit type, subject, description and time of their own activity at any time. Nobody deletes activities; Owner and Admin can archive one, hiding it from timelines while keeping it (*settled by this specification, D35*). A note written by an automation rule has the rule's author as its author and names the rule (`loggedByRule`, D186) |
| BR-ENG-013 | Task assignee: Reps assign only themselves; Managers assign members in their scope; Owner and Admin assign any active member. The assignee must be able to see the target (BR-ENG-002). Mirrors ownership rules (*settled by this specification, D35*) |
| BR-ENG-014 | A task is visible to its assignee and to anyone who can see its target record (*settled by this specification, D35*). It can be edited, completed, cancelled or reopened by its assignee and by anyone with edit rights on the target. A member who only sees the target gets 403 (D202) |
| BR-ENG-015 | Task: title 1–200, description up to 5,000, `due_at` required, priority `LOW`, `NORMAL` (default) or `HIGH`, exactly one target. Overdue = Pending and `due_at` in the past; never stored |
| BR-ENG-016 | Completed or Cancelled tasks can be reopened to Pending (*settled by this specification, D35*). Reopening does not restore cancelled reminders; the member adds new ones |
| BR-ENG-017 | Reminders: at most 5 Scheduled per task; `remind_at` at least 1 minute in the future and at most 1 year ahead (*settled by this specification, D35*). Rescheduling increments the generation. Completing, cancelling or reassigning the task cancels its Scheduled reminders; reassignment then lets the new assignee add their own |
| BR-ENG-018 | A reminder email goes to the task's assignee and contains the task title, the due time in the workspace timezone and a link. It contains no other customer data (*settled by this specification, D35*) |
| BR-ENG-019 | Delivery re-checks, in one transaction before sending: reminder Scheduled and generation current; task Pending; assignee Active and able to see the target. A failed check cancels the reminder with a reason (`task_finished`, `assignee_inactive`, `target_not_visible`). One that came due before a suspension ended is cancelled as `workspace_suspended` (BR-OPS-015) |
| BR-ENG-020 | Onboarding task (D06): on `EVT-sales.deal-won.v1`, create at most one task per deal with title "Onboard: {deal title}" (truncated to 200), target the deal, priority Normal, due 7 days after the close time, assigned to the deal's owner if that owner is Active, otherwise unassigned (*settled by this specification, D35*) |
| BR-ENG-021 | Only system-created onboarding tasks may be unassigned. Unassigned tasks are visible to Owner and Admin, who assign them. They take no reminders until assigned (D89) |
| BR-ENG-022 | Timeline composition follows W11, considering at most 500 related records per timeline; beyond that the timeline says some related history is not shown (*settled by this specification, D35*) |
| BR-ENG-023 | Timelines contain activities, and emails from Conversations (D180). Tasks are shown in a separate Tasks panel on the record (*settled by this specification, D35*) |
| BR-ENG-024 | Completing a task does not log an activity; completed tasks remain visible in the Tasks panel (V-12, D40) |

Audited actions: `activity.logged`, `activity.updated`, `activity.archived`, `task.created`, `task.updated`, `task.reassigned`, `task.completed`, `task.cancelled`, `task.reopened`, `reminder.scheduled`, `reminder.rescheduled`, `reminder.cancelled`. Descriptions are recorded as changed without values. Reminder sends are logged operationally, not audited.

## F. Database design

All tables: `workspace_id`, unique `(workspace_id, id)`, RLS, timestamps.

| Table | Column | Type | Null | Constraints |
|---|---|---|---|---|
| `activities` | `type` | text | no | Four values |
| | `subject`, `description` | text | no, yes | 1–200; at most 5,000 |
| | `occurred_at` | timestamptz | no | |
| | `lead_id`, `contact_id`, `company_id`, `deal_id` | uuid | yes | Composite FKs; check `num_nonnulls(...) = 1` |
| | `author_membership_id` | uuid | no | Composite FK |
| | `archived_at`, `version` | | yes, no | |
| `tasks` | `title`, `description` | text | no, yes | 1–200; at most 5,000 |
| | `due_at` | timestamptz | no | |
| | `priority`, `status` | text | no | Enums; status `PENDING`, `COMPLETED`, `CANCELLED` |
| | `completed_at`, `cancelled_at` | timestamptz | yes | Set exactly with their status |
| | four target columns | uuid | yes | As activities, exactly one |
| | `assignee_membership_id` | uuid | yes | Null only when `source = 'ONBOARDING'` |
| | `created_by_membership_id` | uuid | yes | Null for system tasks |
| | `source` | text | no | `MANUAL` or `ONBOARDING` |
| | `source_deal_id` | uuid | yes | Set exactly when `ONBOARDING`; unique `(workspace_id, source_deal_id)` (BR-ENG-003) |
| | `version` | integer | no | |
| `reminders` | `task_id` | uuid | no | Composite FK |
| | `remind_at` | timestamptz | no | |
| | `generation` | integer | no | Starts at 1 |
| | `status` | text | no | `SCHEDULED`, `SENT`, `CANCELLED`, `FAILED` |
| | `cancel_reason` | text | yes | Set exactly when `CANCELLED`: `member`, `reassigned`, `task_finished`, `assignee_inactive`, `target_not_visible` (D85), `workspace_suspended` (D210) |
| | `sent_at`, `attempts` | timestamptz, smallint | yes, no | |

**Indexes.** Activities: one per target column `(workspace_id, <target>, occurred_at DESC, id) WHERE <target> IS NOT NULL AND archived_at IS NULL`. Tasks: `(workspace_id, assignee_membership_id, status, due_at)`; one per target column. Reminders: `(status, remind_at) WHERE status = 'SCHEDULED'` for reconciliation; `(workspace_id, task_id)`.

**Concurrency.** Optimistic `version` on activities and tasks. Reminder changes lock the task row. Delivery locks the reminder row during its pre-send check.

**Migrations.** M06-C01 activities; M06-C03 tasks; M06-C04 reminders; M07-C04 `source` and `source_deal_id` (added nullable with a check, per the [database design](../../database-design.md#constraints)).

## G. API design

Workspace-scoped; session, CSRF, Origin; hidden or missing targets and tasks return 404.

| Operation ID | Method and path | Permission | Request highlights | Errors |
|---|---|---|---|---|
| `getTimeline` | GET `/timeline` | Target visible | `targetType` (`lead`, `contact`, `company`, `deal`), `targetId`, `cursor`, `limit` (25, max 100) | 400, 404 |
| `logActivity` | POST `/activities` | Target visible | `{type, subject, description?, occurredAt?, target: {type, id}}` | 400, 404 |
| `updateActivity` | PATCH `/activities/{activityId}` | Author | `{expectedVersion, ...fields}` | 400, 403, 404, 409 |
| `archiveActivity` | DELETE `/activities/{activityId}` | Owner, Admin | `expectedVersion` | 403, 404, 409 |
| `listTasks` | GET `/tasks` | Visible tasks | `assignee` (`me` or membership ID), `status`, `dueFrom`, `dueTo`, `targetType`, `targetId`, `unassigned` (Owner, Admin), `cursor`, `limit` | 400 |
| `createTask` | POST `/tasks` | Target visible; BR-ENG-013 | `{title, description?, dueAt, priority?, assigneeMembershipId?, target, reminders?: [remindAt]}` | 400 `ASSIGNEE_NOT_ALLOWED`, 403, 404 |
| `getTask` | GET `/tasks/{taskId}` | BR-ENG-014 | | 404 |
| `updateTask` | PATCH `/tasks/{taskId}` | BR-ENG-014; assignee change per BR-ENG-013 | `{expectedVersion, title?, description?, dueAt?, priority?, assigneeMembershipId?}` | 400, 403, 404, 409 |
| `completeTask`, `cancelTask`, `reopenTask` | POST `/tasks/{taskId}/complete`, `/cancel`, `/reopen` | BR-ENG-014 | `{expectedVersion}` | 404, 409 `INVALID_TRANSITION` |
| `addReminder` | POST `/tasks/{taskId}/reminders` | BR-ENG-014 | `{expectedVersion, remindAt}` | 400, 404, 409 `LIMIT_REACHED`, 409 `TASK_NOT_PENDING` |
| `rescheduleReminder` | PATCH `/tasks/{taskId}/reminders/{reminderId}` | BR-ENG-014 | `{expectedVersion, remindAt}` | 400, 404, 409 |
| `cancelReminder` | DELETE `/tasks/{taskId}/reminders/{reminderId}` | BR-ENG-014 | `expectedVersion` | 404, 409 |

`expectedVersion` on reminder operations is the task's version.

## H. Cross-module contracts

| Uses | For |
|---|---|
| CUS, LEA, SAL `assertVisible`, `summaries` | Targets, timeline headings, task panels |
| CUS `contactIdsForCompany(actor, companyId, limit)` and SAL `dealIdsFor(actor, {companyId? contactId?}, limit)` (new, read-only, visible IDs only) | W11 composition |
| LEA `convertedLeadsFor` | W11 composition |
| TEN `visibilityScope`, `assertActiveMember` | Assignees, scope |
| AUD `append`; PLT unit of work, jobs (§9), email (§8), event consumption (§7) | Changes, reminders, onboarding |

The two new read capabilities (`contactIdsForCompany`, `dealIdsFor`) were added to the Customers and Sales specifications as **TA-2** (approved, D35).

| Offered (`engagement/public.ts`) | Used by |
|---|---|
| Handler `engagement.onboarding-task` for `EVT-sales.deal-won.v1` | PLT relay |
| Job handler `engagement.reminder-delivery`; reminder reconciliation (every 5 minutes: Scheduled reminders due more than 2 minutes ago without a queued job are re-scheduled) | PLT jobs |
| Purger | PLT erasure runner |

## I. Authorization and security

| Threat | Control | Criterion |
|---|---|---|
| Logging on, or reading the timeline of, a record the member cannot see | Target visibility check; 404 | AC-ENG-003, AC-ENG-010 |
| Timeline leaks related records' activities | Each item's own target checked; at most 500 related records | AC-ENG-011, AC-ENG-012 |
| Assigning tasks to people outside scope, or who cannot see the record | BR-ENG-013, BR-ENG-002 | AC-ENG-016, AC-ENG-017 |
| A reminder emails someone who has since lost access | Pre-send re-check (BR-ENG-019) | AC-ENG-027, AC-ENG-028 |
| Reminder email leaks customer data | Title, due time and link only (BR-ENG-018) | AC-ENG-031 |
| A duplicated `deal-won` event creates two onboarding tasks | Processed marker plus unique source deal | AC-ENG-033 |
| A stale reminder job fires after rescheduling | Generation check | AC-ENG-025 |
| Script in subjects or descriptions | Rendered as text | AC-ENG-036 |

## J. UI and UX

| Element | Where | Contents |
|---|---|---|
| Timeline | Every record's detail page | Newest first; icon and label per type; subject, author, time (workspace timezone); expandable description; "From lead" badge for converted history; "Log activity" quick form with type tabs |
| Tasks panel | Every record's detail page | Open tasks first; complete checkbox; due time with Overdue badge (colour plus text); "Add task" |
| My Tasks | `/w/{workspaceId}/tasks` | Overdue, Today, Upcoming groups; filters; complete and cancel inline; Owner and Admin see an "Unassigned" tab |
| Task dialog | From panels or My Tasks | Title, due date and time, priority, assignee picker (only allowed members), reminders (up to 5) |

States: empty timeline ("No activity yet. Log the first call or note."), empty My Tasks ("Nothing due. Nice."), loading skeletons, errors with retry, conflict refresh. Reminder and due times always show the workspace timezone abbreviation. Long descriptions clamp to 3 lines with "Show more".

## K. Non-functional

Proposed targets (measured in M09): timeline first page p95 under 300 ms for a company with 500 related records and 20,000 activities; reminders sent within 2 minutes of `remind_at` while the worker and Redis are healthy.

## L. Testing

| ID | Level | Covers |
|---|---|---|
| TC-ENG-001 | Integration | Activity create, edit, archive, validation, single target |
| TC-ENG-002 | Integration | Timeline composition, visibility, deduplication, the 500-record bound |
| TC-ENG-003 | Integration | Task rules: assignee policy, visibility, transitions, reopen, versions |
| TC-ENG-004 | Integration | Reminder scheduling, generations, limits, cancellation on task changes |
| TC-ENG-005 | Integration with worker | Delivery checks, retries, failures, reconciliation, worker and Redis outages, clock boundaries |
| TC-ENG-006 | Integration with worker | Onboarding task from events, duplicates, reopen and re-win, inactive owner |
| TC-ENG-007 | Contract | Every operation and error |
| TC-ENG-008 | Browser | Timeline, quick log, tasks panel, My Tasks, time zones, text rendering |

## M. Implementation plan

| Chore | Scope |
|---|---|
| M06-C01 | Activities and logging UI |
| M06-C02 | Timeline composition (needs TA-2 and `convertedLeadsFor`) |
| M06-C03 | Tasks, assignee policy, My Tasks |
| M06-C04 | Reminders (scheduling, generations, UI) |
| M07-C02 | Reminder delivery handler, reconciliation (Platform §7–9) |
| M07-C04 | Onboarding task handler, `source` columns, replay tests |

## N. Readiness

**Blocked** until:

- [x] This specification approved, including BR-ENG-010 time rule, 011 logging rights, 012 edit and archive, 013 assignee policy, 014 task visibility, 016 reopen, 017 reminder limits, 018 email content, 020 onboarding task details, 022 timeline bound, 023 timeline contents (D35)
- [x] TA-2 approved and applied to Customers and Sales (D35)
- [x] Platform §7–9 approved (D35)
- [ ] D06 and D07 accepted
- [x] Threat model M06–M07 section accepted (D35)
- [x] M05 complete
