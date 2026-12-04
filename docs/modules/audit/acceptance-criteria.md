# MOD-AUD Audit: acceptance criteria

Status: Draft for owner review (design program Phase 4, 2026-12-04).
Purpose: testable criteria for the Audit specification.
Depends on: [specification](specification.md).
Authoritative for: `AC-AUD-*`. Categories as in the [Tenancy criteria](../tenancy/acceptance-criteria.md).

## In plain terms

These checks prove that every change leaves exactly one record, that nobody can alter the record afterwards, and that only Owners and Admins can read it.

| ID | Criterion (Given / When / Then) | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-AUD-001 | Given a Tenancy change, when it commits, then exactly one entry exists with actor, action, entity, time and request ID | 001, 002 | TC-AUD-001 | S |
| AC-AUD-002 | Given a caller whose change fails after `append`, when the transaction ends, then no entry exists | 001 | TC-AUD-001 | R |
| AC-AUD-003 | Given an `append` that fails validation, when the caller's transaction ends, then the caller's change is rolled back | 001 | TC-AUD-001 | R |
| AC-AUD-004 | Given the app database role, when it runs UPDATE or DELETE on `audit_logs`, then permission is denied | 003 | TC-AUD-002 | A |
| AC-AUD-005 | Given workspace A's context, when entries are queried, then none from workspace B are visible | 003 | TC-AUD-002 | T |
| AC-AUD-006 | Given a change set with a key `passwordHash` or `resetToken`, when appended, then it is rejected | 002 | TC-AUD-003 | V |
| AC-AUD-007 | Given a change set of 8 KiB, it is accepted; given 8 KiB + 1 byte, it is rejected | 002 | TC-AUD-003 | B |
| AC-AUD-008 | Given a job acting without a member, when it appends, then the entry has actor type `SYSTEM` and no membership | 005 | TC-AUD-001 | S |
| AC-AUD-009 | Given a Manager or Rep, when they list audit entries, then 403 | 004 | TC-AUD-004 | A |
| AC-AUD-010 | Given 120 entries, when an Admin pages with limit 50, then three pages return every entry once, newest first | 004 | TC-AUD-004 | L |
| AC-AUD-011 | Given a date filter for one local day in a workspace on `America/New_York`, when listed across a daylight-saving change, then exactly that day's entries are returned | 004 | TC-AUD-004 | B |
| AC-AUD-012 | Given a workspace with no entries yet (impossible after creation, so tested with a filter matching nothing), when listed, then an empty list and the empty-state message are shown | 004 | TC-AUD-004 | E |
