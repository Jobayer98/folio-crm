# MOD-ENG Engagement: acceptance criteria

Status: Approved 2026-12-04 (D35); AC-ENG-038 added by D42 (V-38); AC-ENG-004 amended by D80.
Purpose: testable criteria for the Engagement specification.
Depends on: [specification](specification.md), [engagement workflows](../../workflows/engagement-lifecycle.md).
Authoritative for: `AC-ENG-*`. Categories as in the [Tenancy criteria](../tenancy/acceptance-criteria.md).

## In plain terms

These checks prove that every logged interaction lands on exactly one record, that timelines show everything a person may see and nothing more, that tasks go only to people who can act on them, and that reminders arrive once, on time, and never after they stopped making sense.

## Activities

| ID | Criterion (Given / When / Then) | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-ENG-001 | Given a visible contact, when a call is logged on it, then the activity has exactly that target, is audited, and appears first on the contact's timeline | 001 | WF-07.AC1 | TC-ENG-001 | S |
| AC-ENG-002 | Given a request naming two targets, or none, then 400; a direct insert with two targets is rejected by the database check | 001 | — | TC-ENG-001 | V |
| AC-ENG-003 | Given a deal the member cannot see, when they log on it, then 404 and nothing is saved | 001 | WF-07.AC2 | TC-ENG-001 | A |
| AC-ENG-004 | Given `occurredAt` 10 minutes in the future, then 400; 4 minutes in the future, accepted. Given a time in 1999 anywhere on earth, then 400; 1 January 2000, accepted | 001 | — | TC-ENG-001 | B |
| AC-ENG-005 | Given a subject of 201 code points or a description of 5,001, then 400 | 001 | — | TC-ENG-001 | B |
| AC-ENG-006 | Given another member's activity, when a Manager edits it, then 403; when the author edits it, then it succeeds and is audited without the description text | 002 | — | TC-ENG-001 | A |
| AC-ENG-007 | Given an Admin, when they archive an activity, then it disappears from every timeline and still exists; a Rep archiving gets 403 | 002 | — | TC-ENG-001 | S, A |

## Timelines

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-ENG-008 | Given a contact converted from a lead with two activities, when a member who can see both opens the contact's timeline, then the lead's activities appear once, marked as lead history | 003 | WF-15.AC1 | TC-ENG-002 | S |
| AC-ENG-009 | Given a company with contacts and deals, when its timeline opens, then it includes their visible activities, each once, newest first | 003 | — | TC-ENG-002 | S |
| AC-ENG-010 | Given a record the member cannot see, when its timeline is requested, then 404 | 003 | — | TC-ENG-002 | A |
| AC-ENG-011 | Given a company whose deal belongs to a Rep the viewer cannot see, when the viewer opens the company timeline, then that deal's activities are absent and nothing reveals their number | 003 | WF-15.AC2 | TC-ENG-002 | A |
| AC-ENG-012 | Given a company with 600 related records, when its timeline opens, then it composes from at most 500 and shows the "some related history is not shown" notice | 003 | — | TC-ENG-002 | L, B |
| AC-ENG-013 | Given 260 visible activities on a deal, when paged 100 at a time, then each appears once in order | 003 | — | TC-ENG-007 | L |

## Tasks

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-ENG-014 | Given a Rep, when they create a task on their lead assigned to themselves with no priority, then it is Pending, Normal, audited and on My Tasks | 004 | — | TC-ENG-003 | S |
| AC-ENG-015 | Given a task without `dueAt`, then 400 | 004 | — | TC-ENG-003 | V |
| AC-ENG-016 | Given a Rep, when they assign a task to another member, then 400 `ASSIGNEE_NOT_ALLOWED`; given a Manager, when they assign outside scope, then the same | 004, 005 | — | TC-ENG-003 | A |
| AC-ENG-017 | Given an assignee who cannot see the target, or is Deactivated, then 400 `ASSIGNEE_NOT_ALLOWED` | 004, 005 | — | TC-ENG-003 | X |
| AC-ENG-018 | Given a task assigned to a member who no longer sees its target, when they open My Tasks, then the task still appears (assignee visibility, BR-ENG-014) | 006 | — | TC-ENG-003 | S |
| AC-ENG-019 | Given a Completed task, when reopened, then it is Pending with `completed_at` cleared and no reminders recreated | 005 | — | TC-ENG-003 | S |
| AC-ENG-020 | Given a Pending task, when reopened, then 409 `INVALID_TRANSITION` | 005 | — | TC-ENG-003 | X |
| AC-ENG-021 | Given two edits from the same version, then one gets 409 | 005 | — | TC-ENG-003 | C |
| AC-ENG-022 | Given a workspace on `America/New_York` and a task due at 23:30 local, when My Tasks is viewed at 23:45 the same local day, then it is Overdue; tasks due on the next local day are Upcoming, including across a daylight-saving change | 006 | WF-08.AC4 | TC-ENG-005 | B |

## Reminders

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-ENG-023 | Given a sixth Scheduled reminder on a task, then 409 `LIMIT_REACHED`; given a time 30 seconds ahead or 13 months ahead, then 400 | 007 | — | TC-ENG-004 | B |
| AC-ENG-024 | Given a reminder rescheduled twice before it fires, then exactly one email is sent, at the last time | 007, 008 | WF-08.AC1 | TC-ENG-005 | D |
| AC-ENG-025 | Given the job for generation 1 fires after a reschedule to generation 2, then it does nothing | 008 | — | TC-ENG-005 | C |
| AC-ENG-026 | Given a task completed or cancelled before its reminder, then the reminder is Cancelled with `task_finished` and nothing is sent | 007, 008 | WF-08.AC2 | TC-ENG-005 | X |
| AC-ENG-027 | Given an assignee deactivated before the reminder, then nothing is sent and it is Cancelled with `assignee_inactive` | 008 | WF-16.AC2 | TC-ENG-005 | A |
| AC-ENG-028 | Given an assignee who lost sight of the target before the reminder, then nothing is sent and it is Cancelled with `target_not_visible` | 008 | WF-08.AC3 | TC-ENG-005 | A |
| AC-ENG-029 | Given the mail provider fails, then the reminder is retried with backoff and, after the last attempt, marked Failed and visible to operators | 008 | — | TC-ENG-005 | I |
| AC-ENG-030 | Given the worker stops for 10 minutes, when it restarts, then every reminder that fell due is sent once or cancelled with a reason, none silently dropped | 008 | WF-08.AC5 | TC-ENG-005 | R |
| AC-ENG-031 | Given a reminder email, then it contains the task title, due time with timezone and a link, and no contact, company or deal fields beyond the task title | 008 | — | TC-ENG-005 | S |

## Onboarding task

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-ENG-032 | Given a deal won with an Active owner, when the event is processed, then one task "Onboard: {title}" targets the deal, is assigned to the owner and is due 7 days after the close | 009 | — | TC-ENG-006 | S |
| AC-ENG-033 | Given the same event delivered twice, or the deal won, reopened and won again, then exactly one onboarding task exists | 009 | WF-14.AC2 | TC-ENG-006 | D |
| AC-ENG-034 | Given a deal won with no owner or a Deactivated owner, then the onboarding task is unassigned and appears on the Owner's and Admins' "Unassigned" tab only | 009 | — | TC-ENG-006 | X |
| AC-ENG-035 | Given the worker stopped when the deal was won, when it restarts, then the onboarding task is created | 009 | WF-14.AC4 | TC-ENG-006 | R |

## Rendering

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-ENG-036 | Given a subject, description or task title containing HTML or script, when shown on timelines, panels, My Tasks and in reminder emails, then it is shown as text | 001, 004, 008 | WF-07.AC3 | TC-ENG-008 | V |
| AC-ENG-037 | Given each audited Engagement action, when it commits, then exactly one audit entry exists, descriptions are recorded as changed without text, and a failed audit write rolls the change back (D40) | 010 | — | TC-ENG-001 | R |
| AC-ENG-038 | Given each unsafe Engagement operation, when it is sent without the CSRF token, with a wrong token, or with a foreign `Origin`, then the response is 403 and nothing changes (V-38, D42) | 001, 002, 004, 005, 007 | — | TC-ENG-007 | A |
