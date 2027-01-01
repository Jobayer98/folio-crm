# MOD-NTF Notifications: specification

Status: Proposed 2026-12-21 (D132, session S6, written under D128). Accepted 2026-12-21 (D150).
Purpose: tell a member, inside Folio, when something needs them (a record or task given to them, a conversation waiting, an import finished, an integration needing attention) without revealing anything they may not see.
Depends on: [post-MVP architecture §7.3](../../architecture/post-mvp-architecture.md#73-mod-ntf-notifications-cap-036), [event catalog](../../architecture/event-catalog.md), [Platform §20](../platform/specification.md#20-signal-stream-b9-req-plt-028-proposed-d132) (signal stream), decisions D28, D113, D128.
Authoritative for (once accepted): `REQ-NTF-*`, `BR-NTF-*`, the notification kinds and their texts, `notifications` and `notification_preferences`. Not for: the events (their producers), real-time transport (Platform §20).

## In plain terms

A bell in the top bar shows how many new notifications a member has. Each one says what happened in one line ("Daniel Reyes gave you the lead Jordan Ellis") and opens the record. Notifications arrive within seconds without reloading. A member can turn off kinds they don't want. If a member can no longer see a record, its notification disappears rather than showing its name.

## A. Overview

| | |
|---|---|
| Module | MOD-NTF, `apps/api/src/notifications/`, schema `packages/database/src/schema/notifications.ts` |
| Layer | Above Engagement (architecture §5). A consumer of events from LEA, SAL, ENG, DAT, INT, COM, AUT; reads names and visibility through their public interfaces |
| Release | Milestone M17 (W2); kinds from later modules are added in their milestones |
| In scope | The closed list of kinds; fan-out from events; list, unread count, mark read, mark all read; preferences per kind; real-time signal through Platform §20 with polling fallback; retention purge; erasure |
| Out of scope | Email or push notifications and digests (not in W2); mentions; notification rules written by customers (automation's "notify a member" action uses this module, S9) |
| Owned data | `notifications`, `notification_preferences` |

## B. Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-NTF-001 | When a domain event of a listed kind concerns a member, that member gets one notification, unless they turned the kind off or caused the event themself | M17 |
| REQ-NTF-002 | Notifications are listed newest first with an unread count; a member marks one or all as read; only the recipient sees them | M17 |
| REQ-NTF-003 | A notification's text is composed at read time from IDs, and a notification whose subject the member can no longer see is not shown or counted | M17 |
| REQ-NTF-004 | New notifications reach an open Folio page within seconds through the signal stream, and by polling when the stream is unavailable | M17 |
| REQ-NTF-005 | Members choose which kinds they receive; mandatory kinds cannot be turned off | M17 |
| REQ-NTF-006 | Notifications are deleted after the retention period and on erasure | M17 |

## C. Stories

| ID | Story | REQs |
|---|---|---|
| US-NTF-001 | As a rep, I want to know at once when a new lead is given to me, so that I call while it is warm | 001, 004 |
| US-NTF-002 | As an Admin, I want to be told when an integration stops working, so that leads are not lost | 001 |
| US-NTF-003 | As a rep, I want to switch off notifications I don't need, so that the important ones stand out | 005 |

## E. Rules

| ID | Rule |
|---|---|
| BR-NTF-001 | **Kinds** (closed list, D132). From M17: `LEAD_ASSIGNED` (event `leads.lead-assigned`, to the new owner), `DEAL_ASSIGNED` (`sales.deal-assigned`, to the new owner), `TASK_ASSIGNED` (`engagement.task-assigned`, to the assignee), `IMPORT_FINISHED` and `EXPORT_READY` (`data-transfer.*`, to the creator), `INTEGRATION_ATTENTION` (`integrations.connection-attention`, to Owners and Admins; mandatory). From M18 (D175): `CONVERSATION_ASSIGNED` (`communication.conversation-assigned`, to the new assignee) and `CONVERSATION_REPLY` (`communication.message-received` in an existing conversation, to its assignee). Added with their modules: `QUOTE_STATUS_CHANGED` (`sales-operations.quote-status-changed`, to the deal's owner when a quote is accepted, declined or expires; from M21, D197), `AUTOMATION_PAUSED` (S9, created by Automation through `notify` to the rule's author and Admins; mandatory) and `AUTOMATION_NOTICE` (S9 action, through `notify`), both from M20 (D186), and `MEETING_REMINDER` (created by Calendar through `notify` for each member attendee, BR-CAL-004; from M26). `SLA_WARNING` and `SLA_BREACHED` (a ticket at 80% of a target and past it, created by Support through `notify` to the assignee and the managers of its team) from M28 |
| BR-NTF-002 | **Self-caused events** create no notification for the actor. Bulk operations (reassignment, import, routing) create one notification per record for the recipient, collapsed into one row per job and kind ("12 leads were given to you") when they share a job ID |
| BR-NTF-003 | **Composition at read.** A row stores kind, subject type and ID, actor kind and ID, optional job ID and count, and creation time. Text and links are built when read, using the subjects' current names and the reader's visibility; an invisible or erased subject hides the row and removes it from the count |
| BR-NTF-004 | **Preferences** per member and kind, default on. Mandatory kinds (`INTEGRATION_ATTENTION`, `AUTOMATION_PAUSED`) cannot be turned off |
| BR-NTF-005 | **Retention** `[OPEN]` (proposed: read rows after 90 days, unread after 180 days) |
| BR-NTF-006 | **Idempotency.** One row per `(event, recipient)`, through the consumer marker and a unique key, so a redelivered event adds nothing |
| BR-NTF-007 | **Signals.** After each committed fan-out, a signal `{topic: "notifications"}` is published for each recipient through Platform §20; it carries no record content. The list endpoint with a `since` cursor is the polling fallback (D113) |

No audit entries: notifications are derived, and reading them is not a business action.

## F. Database design

**`notifications`** (all with `workspace_id`, composite keys, RLS, plus a recipient policy: rows readable only where `recipient_membership_id` is the current membership)

| Column | Type | Null | Rule |
|---|---|---|---|
| `id`, `workspace_id` | uuid | no | |
| `recipient_membership_id` | uuid | no | Composite FK to memberships |
| `kind` | text | no | BR-NTF-001 |
| `subject_type`, `subject_id` | text, uuid | yes | No foreign key; resolved at read |
| `actor_kind`, `actor_id` | text, uuid | yes | |
| `job_id`, `item_count` | uuid, integer | yes | Collapsed bulk rows (BR-NTF-002) |
| `event_id` | uuid | no | Unique `(workspace_id, event_id, recipient_membership_id)` |
| `created_at`, `read_at` | timestamptz | `read_at` yes | |

Index `(workspace_id, recipient_membership_id, created_at desc)` and a partial index on unread rows.

**`notification_preferences`**: PK `(workspace_id, membership_id, kind)`, `enabled`.

Purger (B2 `purge`) and a daily retention job.

## G. API

YAML in `docs/openapi/modules/notifications.yaml` at chore time.

| Operation ID | Method and path | Permission | Request | Success | Errors |
|---|---|---|---|---|---|
| `listNotifications` | GET `/{workspaceId}/me/notifications` | Any member (own only) | `unreadOnly?`, `since?`, `cursor?`, `limit?` | 200 page of composed items and `unreadCount` | — |
| `markNotificationsRead` | POST `/{workspaceId}/me/notifications/read` | Own | `{ids[] \| all: true}` | 200 `unreadCount` | 400 |
| `getNotificationPreferences`, `updateNotificationPreferences` | GET, PUT `/{workspaceId}/me/notification-preferences` | Own | `{preferences: [{kind, enabled}]}` (D172) | 200 | 400 `KIND_MANDATORY` |

## H. Cross-module contracts

| Used | Purpose |
|---|---|
| Events (promoted from candidates with NTF as the named consumer, D28): `EVT-leads.lead-assigned.v1`, `EVT-sales.deal-assigned.v1`, `EVT-engagement.task-assigned.v1`, `EVT-data-transfer.import-finished.v1`, `EVT-data-transfer.export-ready.v1`, `EVT-integrations.connection-attention.v1`; later `EVT-communication.*` and `EVT-sales-operations.quote-status-changed.v1`. Automation is above Notifications, so it calls `notify` instead of emitting events for it | Fan-out |
| B2 kind `notification-subject` (interface in the Platform registry, so producers never depend on NTF): each producer registers `describe(uow, reader, subjectType, ids) → {id, title, href}[]` for the ids the reader can see | Composition at read without NTF reading their tables |
| TEN `membersWithPermission` (for Owner and Admin kinds), `assertActiveMember` | Recipients |
| PLT signal stream (§20), jobs, B2 | |

Offered: `Notifications.notify(uow, principal, recipients, kind, subject)` for Automation (S9) only: its notify action and `AUTOMATION_PAUSED`.

## I. Security

**Threats** (threat-model section 3l on acceptance):

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-126 | I | A notification reveals the name of a record the reader may no longer see | Composition at read through the owner's visibility; hidden and not counted | AC-NTF-004 | Low |
| TM-127 | I | One member reads another's notifications | Recipient policy in RLS plus the API's own-only scope | AC-NTF-003 | Low |
| TM-128 | D | A bulk operation floods a member with thousands of rows | Collapsing per job and kind (BR-NTF-002) | AC-NTF-002 | Low |

## J. UI and UX

Mockup: [notifications.html](../../../design/mockups/notifications.html) (bell panel and the full list with preferences).

| View | Where | Content |
|---|---|---|
| Bell | Top bar of every signed-in page | Unread count (99+); opens a panel with the 10 newest, "Mark all read", "See all" |
| Notifications | `/w/{workspaceId}/notifications` | Unread and All tabs; each row: icon by kind, one line of text, time, unread dot; click opens the subject and marks it read |
| Preferences | Same page, "Preferences" | A switch per kind with a one-line description; mandatory kinds shown locked with why |

States per ui-ux §10. The count updates without reload; if the stream drops, the page polls every 60 seconds.

## K. Non-functional

| Item | Target (proposed) |
|---|---|
| Event to visible notification | p95 under 5 s with an idle queue |
| List of 20 composed items | p95 under 150 ms |

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-NTF-001 | Integration | Fan-out per kind: recipients, self-caused, preferences, mandatory kinds, collapsing, idempotency |
| TC-NTF-002 | Integration | Listing and composition at read: visibility changes, erased subjects, own-only access, cross-tenant, mark read, polling cursor, retention |
| TC-NTF-003 | Browser | Bell, panel, list, preferences; live update and fallback; 390 and 1440 px; keyboard |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-NTF-001 to AC-NTF-008.

## M. Plan (milestone M17; chores in the [roadmap](../../implementation-plan.md#m17--files-and-notifications))

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M17-C03 | Events promoted in Leads, Sales, Engagement, Data transfer and Integrations; notifications, preferences, bell and page | AC-NTF-001–008 | M17-C01 |

## N. Readiness

**Proposed.** Ready for M17-C03 once accepted and M17-C01 exists.

`[OPEN]`: retention (proposed 90 days read, 180 days unread). Not blocking the build; blocks the retention job's numbers.
