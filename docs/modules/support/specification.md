# MOD-SUP Support: specification

Status: Proposed 2026-12-21 (D144, expansion batch D138). Accepted 2026-12-21 (D150). Tickets (M28-C01), targets with business hours (M28-C02), and the queue, detail and report (M28-C03) are built and in review.
Purpose: track customer problems after the sale, from first message to resolution, with clear response targets.
Depends on: [Conversations](../conversations/specification.md), [Customers](../customers/specification.md), [Customization](../customization/specification.md), [Notifications](../notifications/specification.md), decisions D138, D144.
Authoritative for (once accepted): `REQ-SUP-*`, `BR-SUP-*`, ticket states, SLA policies.

## In plain terms

When a customer asks for help, a member turns the conversation into a **ticket** (or a support inbox does it automatically). The ticket has a priority, an assignee and a status. Each priority has two targets: how fast to answer first and how fast to solve. Folio shows the time left and warns before a target is missed. Replies still go through the conversation, so the customer just sees email or WhatsApp.

## A. Overview

| | |
|---|---|
| Module | MOD-SUP, `apps/api/src/support/`, schema `packages/database/src/schema/support.ts` |
| Layer | Above Conversations and Customers. Below Automation and Assistant |
| Release | M28 (wave E3) |
| In scope | Tickets from a conversation, by hand, or automatically from a support inbox; priority, category, assignee, team; statuses; SLA policies with business hours; breach warnings; reopen on customer reply; ticket views and support report |
| Out of scope | Customer portal and help center (new trust boundary); satisfaction surveys (CAP-127); knowledge base; time tracking; macros beyond message templates |
| Owned data | `tickets`, `ticket_events`, `ticket_number_sequences`, `ticket_inboxes`, `sla_policies`, `business_hours` |

## B. Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-SUP-001 | A member creates a ticket from a conversation or by hand for a contact; a support inbox can create one for each new conversation | M28 |
| REQ-SUP-002 | A ticket has subject, requester, company, priority, category, assignee, team and status; its history is kept | M28 |
| REQ-SUP-003 | Status moves New, Open, Pending, Resolved, Closed; a customer reply reopens a Pending or Resolved ticket | M28 |
| REQ-SUP-004 | Owners and Admins set an SLA policy: first-response and resolution targets per priority, counted in business hours | M28 |
| REQ-SUP-005 | Each ticket shows time left on each target; the assignee and team lead are notified before a breach and at breach | M28 |
| REQ-SUP-006 | Members see tickets they are assigned to, tickets of their team, and tickets on records they can see; lists filter and sort by status, priority, assignee and time left | M28 |
| REQ-SUP-007 | A support report shows volume, first-response time, resolution time and SLA met rate by period, priority and assignee | M28 |

## E. Rules

| ID | Rule |
|---|---|
| BR-SUP-001 | **Ticket**: number `T-<sequence>` per workspace; subject 1–200; requester is a contact (required); priority `LOW`, `NORMAL`, `HIGH`, `URGENT` (default `NORMAL`); category from an option set (Customization); at most one linked conversation per ticket and one open ticket per conversation |
| BR-SUP-002 | **States**: `NEW → OPEN` (first member reply or assignment), `OPEN ⇄ PENDING` (waiting for customer), `OPEN/PENDING → RESOLVED`, `RESOLVED → CLOSED` after 7 days without a reply (proposed) or by hand, `RESOLVED → OPEN` on a customer reply. `CLOSED` never reopens; a new message creates a new ticket linked to the old one |
| BR-SUP-003 | **SLA clocks** run only in business hours (workspace time zone; weekly hours; holidays list). The first-response clock stops at the first public reply; the resolution clock pauses in `PENDING` and stops at `RESOLVED`. Target values are workspace settings; no defaults are invented (`[OPEN]` whether Folio ships suggested values) |
| BR-SUP-004 | **Warnings**: notify at 80% of a target and at breach, once each; a breach is recorded on the ticket and never cleared |
| BR-SUP-005 | **Visibility**: assignee, members of the ticket's team, members who can see the requester contact, Owner and Admin |
| BR-SUP-006 | **Support inbox**: an inbox setting "Create a ticket for each new conversation" with default priority and team |
| BR-SUP-007 | **Assignment**: by hand, or by the inbox's assignment rule (round robin, D133). Inactive members cannot be assigned |
| BR-SUP-008 | **Permissions**: `tickets.read`, `tickets.write` (all roles within visibility); `sla.manage` (Owner, Admin) |
| BR-SUP-009 | **Merge and erasure**: contact merge re-points requesters; erasure deletes tickets with the workspace |

Audited: `ticket.created`, `ticket.updated` (subject, priority, category, team), `ticket.status-changed`, `ticket.assigned`, `inbox.ticket-settings-changed`, `sla.changed`.

### Settled while building tickets

| Topic | Behavior |
|---|---|
| By hand | A member moves `OPEN ⇄ PENDING`, `OPEN/PENDING → RESOLVED` and `RESOLVED → CLOSED`. `NEW` opens only by a reply or an assignment, `RESOLVED` only by the customer's reply. Any other move is 409 `INVALID_TRANSITION`; any change of a `CLOSED` ticket is 409 `TICKET_CLOSED` |
| Closing | A job closes `RESOLVED` tickets 7 days after `resolved_at` (`[OPEN]`, one constant); it runs every 5 minutes |
| Next ticket | Mail after `CLOSED` makes a ticket with `previous_ticket_id`, the same requester, subject, category and team, priority `NORMAL`; assignee: the conversation's, else the old one while active |
| Support inbox | Applies to mail received after the setting was turned on and after the mailbox was connected (`[OPEN]`). An unknown sender has no requester: the ticket starts once a contact is linked |
| Existing ticket | `createTicketFromConversation` answers 200 with the ticket the conversation has, 201 with a new one. A ticket the caller cannot see: 409 `CONVERSATION_HAS_TICKET` |
| Requester | Of the contacts a conversation is linked to, the one who last wrote, else the first linked. That contact can be the requester without the caller seeing that contact. The company is the contact's when the ticket is made and does not follow later changes |
| Categories | Pick list `TICKET_CATEGORY`, stored by key, seeded with "General" only (`[OPEN]`: the list) |
| Module closed | No new automatic tickets; existing ones keep following their conversations |

### Settled while building targets

| Topic | Behavior |
|---|---|
| Setting up | Targets per priority, each 1 minute to 1,000 hours or none; Folio suggests none. One opening per weekday, at least one day; up to 200 closed days. Without business hours no target counts |
| Which tickets | New targets count for tickets made, or given another priority, from then on (`[OPEN]`: open tickets keep theirs). New hours and a new time zone count for open tickets too, from when each clock last started |
| First response | Runs until the first public reply, also in `PENDING`; it stops when the ticket is resolved without one and goes on if it opens again |
| Resolution | Runs in `NEW` and `OPEN`; time used before a pause or a resolution still counts after it |
| Another priority | Brings its own targets, counted from the start; a first response already given and a ticket already solved keep the target they had. A paused ticket that has used more than its new target is missed at once |
| Clock changes | Opening and closing keep their clock time; on the day itself, the time that really passes counts |
| Warnings | A job looks every 30 seconds. Told: the assignee and the managers of the ticket's team. A ticket with neither tells nobody (`[OPEN]`). When a target is already missed, its warning is left out |
| Breach | Recorded as of when it was due, in the ticket's history too. One that a reply, a pause, a solution or another priority ends or causes before the job looks is recorded without a notice. Nobody is told about what came while the workspace was suspended or had no Support module |

### Settled while building the queue and the report

| Topic | Behavior |
|---|---|
| Time left | The order goes by when the next running target is due, which is the same as the least business time left. A passed target comes first; tickets without a running target (paused, solved, no target) come last, newest first. The screen starts with it; the API's own default stays newest first |
| Views | "Mine and unassigned", "My teams" and the others are sets of the filters status, assignee and team, which can also be chosen one by one |
| Ticket and conversation | The ticket shows the latest 5 messages of its conversation to a member who can open that conversation. Answering happens in the inbox |
| Report: which tickets | Created in the period, and visible to the viewer now. "By assignee" goes by who has the ticket now |
| Report: times | Medians from creating the ticket to the first reply and to the resolution, as time passed, nights and weekends included (`[OPEN]`: business hours instead). A ticket that is open again has no resolution time |
| Report: targets met | Met ÷ (met + missed), for each target and over both. A running or paused target that has not passed is not decided; a ticket solved without a reply owes none. A recorded miss stays one, also after a move to a priority without a target |

## F. Database design

All with `workspace_id`, composite keys and RLS.

| Table | Columns (main) |
|---|---|
| `tickets` | `id`, `number`, `subject`, `requester_contact_id`, `company_id`, `priority`, `category` (option key), `status`, `assignee_membership_id`, `team_id`, `conversation_id`, `previous_ticket_id`, `first_responded_at`, `resolved_at`, `closed_at`, `version`; per clock (`first_response_…`, `resolution_…`): `target_minutes`, `used_seconds`, `running_since`, `due_at`, `warn_at`, `warned_at`, `breached_at` (the last two never change once set); `next_alert_at`. Unique per conversation while not `CLOSED` |
| `ticket_events` | `ticket_id`, `position`, `type`, `from`, `to`, `actor_kind` (`MEMBER`, `CUSTOMER`, `SYSTEM`), `actor_membership_id`, `at`; append-only |
| `ticket_number_sequences` | `next_value`, one row per workspace |
| `ticket_inboxes` | `inbox_id`, `enabled`, `enabled_at`, `default_priority`, `team_id`, `version` |
| `sla_policies` | `priority`, `first_response_minutes`, `resolution_minutes`, `version`; one row per priority |
| `business_hours` | `days` jsonb (`weekday`, `startMinute`, `endMinute`), `holidays` jsonb, `version`; one row per workspace |

## G. API

| Operation ID | Method and path | Permission |
|---|---|---|
| `listTickets`, `getTicket` | GET `/{workspaceId}/tickets…` | `tickets.read` |
| `createTicket`, `updateWorkspaceTicket` | POST, PATCH `/{workspaceId}/tickets…` (`updateTicket` is the operator console's) | `tickets.write` |
| `createTicketFromConversation` | POST `/{workspaceId}/conversations/{id}/ticket` | `tickets.write` and conversation visibility |
| `getInboxTicketSettings`, `saveInboxTicketSettings` | GET, PUT `/{workspaceId}/inboxes/{id}/tickets` | `inboxes.manage` |
| `getSlaPolicy`, `saveSlaPolicy`, `saveBusinessHours` | GET `/{workspaceId}/support/settings`, PUT `…/targets`, PUT `…/business-hours` | `sla.manage` |
| `getSupportReport` | GET `/{workspaceId}/reports/support?from&to` | `tickets.read` (the permission catalogue has no `reports.read`); the Reports module must be open too |

### Input fields

| Operation | Required | Optional |
|---|---|---|
| `createTicket` | `subject` (1–200, one line), `requesterContactId` (an active contact the caller sees) | `priority` (default `NORMAL`), `category`, `assigneeMembershipId`, `teamId` |
| `createTicketFromConversation` | Nothing, unless the conversation has no subject (`subject`) or no linked contact (`requesterContactId`) | The fields of `createTicket` |
| `updateWorkspaceTicket` | `expectedVersion` and at least one change | `subject`, `status`, `priority`, `category`, `assigneeMembershipId`, `teamId` |
| `saveInboxTicketSettings` | `expectedVersion`, `enabled`, `defaultPriority`, `teamId` (or null) | |
| `saveSlaPolicy` | `expectedVersion`, `targets`: each priority once with `firstResponseMinutes` and `resolutionMinutes` (or null) | |
| `saveBusinessHours` | `expectedVersion`, `days` (1–7, each weekday once, end after start), `holidays` (may be empty) | |

## H. Cross-module contracts

| Used | Purpose |
|---|---|
| COM `onPublicReply`, `onInboundMessage` (B2 kind `conversation-observer`, defined in the Platform registry) | First response and reopen; `onContactLinked` starts a support inbox's ticket once the sender is known |
| CUS `assertVisible`, merge participant | Requester visibility and merge |
| `SupportReports` (exported) | Analytics serves the report beside the others, under their shared limit of 30 requests per minute |
| CFG option sets; NTF `notify`; PLT jobs (SLA timers) | |

Events: `EVT-support.ticket-status-changed.v1` (consumer: Automation trigger "A ticket changes status", not built); `EVT-support.ticket-created.v1` (consumer: webhook `ticket.created`); `EVT-support.business-hours-changed.v1` (consumer: Support itself). Consumed: `EVT-tenancy.workspace-timezone-changed.v1`.

## I. Security

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-180 | I | A rep reads tickets of customers they cannot see | One ticket scope used by lists, counts and reports | AC-SUP-008 | Low |
| TM-181 | T | SLA breach hidden by editing timestamps | Clock fields server-owned; breaches append-only | AC-SUP-006 | Low |
| TM-182 | D | A support inbox flood creates thousands of tickets | One open ticket per conversation; inbound ledger limits | AC-SUP-002 | Low |

## J. UI

Mockup: [tickets.html](../../../design/mockups/tickets.html) (queue with time-left column, ticket detail beside the conversation). Settings → Support for SLA targets and business hours (in the same mockup).

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-SUP-001 | Unit | Business-hours clock: weekends, holidays, time zones, pauses: `apps/api/tests/ticket-targets.test.mjs` |
| TC-SUP-002 | Unit, integration | Tickets: creation paths, states, reopen, close job, visibility, merge. Unit: `apps/api/tests/tickets.test.mjs`. Integration: `ticket-access.test.mjs`, `ticket-conversations.test.mjs`, `ticket-records.test.mjs` (merge, erasure), `ticket-migrations.test.mjs` |
| TC-SUP-003 | Integration | SLA timers, warnings once, breaches, report numbers. Integration: `ticket-clocks.test.mjs`, `ticket-report-data.test.mjs`. The rules are also unit tested in `ticket-targets.test.mjs`, the report's in `ticket-queue-report.test.mjs` |
| TC-SUP-004 | Browser | Queue, detail, settings; 390 and 1440 px; keyboard: `ticket-screens-browser.test.mjs`; the inbox, the conversation, categories, the report and no-permission states: `ticket-parts-browser.test.mjs`. What the settings form reads and shows is unit tested in `support-settings-form.test.mjs`, filters, order and paging in `ticket-queue-report.test.mjs` |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-SUP-001 to AC-SUP-012.

## M. Plan

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M28-C01 | Tickets, states, history, visibility, from conversations and support inboxes | AC-SUP-001–004, 008 | M27 done |
| M28-C02 | Business hours, SLA policies, clocks, warnings | AC-SUP-005–007 | M28-C01 |
| M28-C03 | Queue and detail screens, support report | AC-SUP-009–012 | M28-C02 |

## N. Readiness

**Proposed.** `[OPEN]`: auto-close delay (proposed 7 days); the category list; whether a member may reopen a Resolved ticket by hand (built: no); whether mail older than the inbox setting gets tickets (built: no); whether Folio suggests SLA values (built: no); whether new targets reach tickets that are already open (built: no); who hears about a ticket without assignee and team (built: nobody); whether the report's times count business hours (built: no). None blocks the build.
