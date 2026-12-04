# Engagement lifecycle workflows

Status: Accepted 2026-12-04 (design program Phase 3, D29). Items marked open are settled in the module specifications.
Purpose: end-to-end behaviour for recording customer interactions and following up with tasks and reminders.
Depends on: [workflows index](README.md), [domain model](../architecture/domain-model.md) (task and reminder lifecycle, BR-ENG-*), [event catalog](../architecture/event-catalog.md#4-background-jobs-not-domain-events), [requirements](../requirements.md) R09–R11, decisions D06, D07.
Authoritative for: WF-07 (MVP part) and WF-08. Real messaging is in [communication lifecycle](communication-lifecycle.md) (Post-MVP).

## In plain terms

In the MVP, Folio does not send or receive customer messages. Members log what happened (a call, an email, a meeting, a note) on the right record, and create tasks for what must happen next. A reminder emails the person responsible at the chosen time, but only if the task is still open and they can still see the record.

---

## WF-07 · Customer communication (MVP: logged interactions)

| | |
|---|---|
| Brief workflow | 7 |
| Release | MVP (M06-C01). Synced and sent messages are Post-MVP ([communication lifecycle](communication-lifecycle.md)) |
| Actors | Any member who can see the target record |
| Trigger | Member logs a call, email, meeting or note on a lead, contact, company or deal |
| Modules | ENG, the target's owner module (visibility), AUD |
| Authorization | The target must be visible to the actor (registry row 10). `[OPEN]` for the Engagement specification: whether seeing a record is enough to log on it, or edit rights are needed |
| Transactions | Activity + audit |
| Audit | `activity.logged` (no description text in the audit entry) |

**Behaviour.** The member picks the type, writes a subject and an optional description (plain text, 5,000 characters), and sets when it happened (default: now, workspace timezone). The activity appears at once on the record's timeline and on related timelines (WF-15).

**Open for the Engagement specification:** whether the author can edit or delete an activity, and for how long.

**Acceptance criteria**

- **WF-07.AC1** Given a visible contact, when a member logs a call on it, then the activity exists with exactly one target and appears on the contact's timeline.
- **WF-07.AC2** Given a deal the member cannot see, when they log an activity against its ID, then the request returns 404 and nothing is saved.
- **WF-07.AC3** Given a description containing HTML or a script tag, when the timeline renders it, then it shows as plain text.

---

## WF-08 · Follow-up task and reminder

| | |
|---|---|
| Brief workflow | 8 |
| Release | MVP. Tasks and scheduling M06; delivery M07 |
| Actors | Creator: any member who can see the target. Assignee: an Active member who can see the target (BR-ENG-002) |
| Modules | ENG, target owner (visibility), TEN (assignee check), PLT (jobs, email), AUD |
| Transactions | Task + reminders + audit in one transaction. Delivery runs later, outside any transaction holding locks |
| Events | None. Reminders are jobs, not domain events ([event catalog](../architecture/event-catalog.md#4-background-jobs-not-domain-events)) |
| Audit | `task.created`, `task.reassigned`, `task.completed`, `task.cancelled`. Reminder sends are logged operationally, not audited |
| Retry | Delivery retries with backoff; a stale reminder generation does nothing |

```mermaid
sequenceDiagram
  actor Member
  participant ENG as Engagement
  participant Q as Jobs (PLT)
  participant Mail as Email adapter
  Member->>ENG: create task (target, assignee, due, priority, reminder time)
  ENG->>ENG: check target visible, assignee active and allowed; save task + reminder (generation 1) + audit
  ENG->>Q: schedule reminder job (reminderId, generation)
  Note over Q: at remind time
  Q->>ENG: deliver(reminderId, generation)
  ENG->>ENG: re-read: generation current? task Pending? assignee Active and allowed?
  alt all true
    ENG->>Mail: send reminder to assignee
    ENG->>ENG: mark Sent
  else stale generation
    ENG->>ENG: do nothing
  else task finished or assignee not allowed
    ENG->>ENG: mark Cancelled with reason
  end
```

**Behaviour.**

1. On any record, the member chooses "Add task": title, optional description, assignee (default self), due date and time (workspace timezone), priority (default Normal) and an optional reminder time.
2. Engagement checks the assignee is Active and can see the target, then saves the task (Pending) and its reminder (Scheduled, generation 1).
3. Rescheduling the reminder or changing the due date increments the generation. Completing or cancelling the task cancels its scheduled reminders. Reassigning the task re-checks the new assignee.
4. At the reminder time, the worker delivers it only after the checks in the diagram. The reminder email goes to the assignee (`[OPEN]` for the Engagement specification: confirm the recipient rule) and contains the task title and a link, not customer details.
5. My Tasks shows the member's tasks grouped as Overdue, Today and Upcoming, using the workspace timezone.

**Alternatives and failures**

| Case | Behaviour | User sees |
|---|---|---|
| Assignee cannot see the target | 400 | "This person can't see that record" |
| Assignee Deactivated after scheduling | Reminder Cancelled, reason `assignee_inactive` (WF-16) | Task flagged for reassignment |
| Task completed before the reminder | Reminder Cancelled | Nothing sent |
| Email provider failure | Retried with backoff; after the limit, Failed and visible to operators | Nothing; reminder late or missing |
| Worker or Redis down | Reconciliation re-schedules due reminders after recovery | Late reminder |
| Send succeeded, commit failed | A duplicate email is possible (D07) | Rare second email |

**Acceptance criteria**

- **WF-08.AC1** Given a task with a reminder, when the reminder is rescheduled twice before it fires, then exactly one email is sent, at the last time.
- **WF-08.AC2** Given a reminder whose task was cancelled, when the old job fires, then no email is sent.
- **WF-08.AC3** Given an assignee who lost visibility of the target before the reminder, when it fires, then no email is sent and the reminder is Cancelled with a reason.
- **WF-08.AC4** Given a due time of 23:30 in the workspace timezone, when My Tasks is viewed at 23:45 the same local day, then the task is Overdue; and the boundary is correct across a daylight-saving change.
- **WF-08.AC5** Given the worker stops for ten minutes, when it restarts, then every reminder that fell due is sent once or cancelled, with none silently dropped.
