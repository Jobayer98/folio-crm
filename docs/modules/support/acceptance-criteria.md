# MOD-SUP Support: acceptance criteria

Status: Accepted 2026-12-21 (D144, D150).
Authoritative for: `AC-SUP-*`. Tests are in specification §L. Categories as in [Files](../files/acceptance-criteria.md).

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-SUP-001 | Given a ticket without a requester, an empty subject or an unknown priority, then 400 naming the field | 001, 002 | TC-SUP-002 | V |
| AC-SUP-002 | Given a conversation that already has an open ticket, when a member or the support inbox creates another, then the existing ticket is returned | 001 | TC-SUP-002 | D |
| AC-SUP-003 | Given each allowed status change, then it is saved with history; a `CLOSED` ticket cannot reopen and a new message creates a linked ticket | 003 | TC-SUP-002 | S, X |
| AC-SUP-004 | Given a customer reply on a `PENDING` or `RESOLVED` ticket, then it becomes `OPEN`; a `RESOLVED` ticket with no reply for 7 days becomes `CLOSED` | 003 | TC-SUP-002 | S |
| AC-SUP-005 | Given business hours 9–17 Monday to Friday and a 4-hour target, then a ticket created Friday 16:00 is due Monday 12:00; holidays are skipped; DST is handled | 004 | TC-SUP-001 | B |
| AC-SUP-006 | Given a ticket in `PENDING`, then the resolution clock pauses; clock fields cannot be set by clients | 004 | TC-SUP-003 | S, A |
| AC-SUP-007 | Given a ticket reaching 80% of a target and then breaching it, then the assignee and team lead get one notice each time, and the breach stays recorded after resolution | 005 | TC-SUP-003 | S, D |
| AC-SUP-008 | Given a Rep who cannot see the requester and is not on the ticket's team, then the ticket is absent from lists, counts and reports and returns 404 by ID | 006 | TC-SUP-002 | A |
| AC-SUP-009 | Given the queue, then it filters by status, priority, assignee and team, and sorts by time left | 006 | TC-SUP-004 | S |
| AC-SUP-010 | Given tickets in a period, then the report's volume, median first-response time, median resolution time and SLA met rate match the ticket rows | 007 | TC-SUP-003 | S |
| AC-SUP-011 | Given a Manager or Rep, when they change SLA settings, then 403 | 004 | TC-SUP-003 | A |
| AC-SUP-012 | Given the queue, detail and settings, then loading, empty, error and data states render at 390 and 1440 px, keyboard only | 006 | TC-SUP-004 | S |
