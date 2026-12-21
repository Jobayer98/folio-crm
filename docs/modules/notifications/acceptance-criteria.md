# MOD-NTF Notifications: acceptance criteria

Status: Accepted 2026-12-21 (D132, D150).
Purpose: testable criteria for every Notifications requirement.
Depends on: [specification](specification.md).
Authoritative for: `AC-NTF-*`. Test IDs (`TC-NTF-*`) are defined in specification section L.

## In plain terms

These checks prove that the right member hears about the right thing once, quickly, and never sees the name of a record they cannot open.

Categories: **S** success, **V** invalid input, **A** unauthorized, **T** cross-tenant, **D** duplicate request, **C** concurrency, **M** missing record, **X** invalid state, **I** integration failure, **E** empty, **L** large data, **B** boundary, **R** recovery.

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-NTF-001 | Given a lead, deal or task given to a member by someone else, then that member gets one notification of the matching kind; the actor gets none | 001 | TC-NTF-001 | S |
| AC-NTF-002 | Given the same event delivered twice, then one notification exists; given a reassignment job of 12 leads to one member, then one row says 12 | 001 | TC-NTF-001 | D, L |
| AC-NTF-003 | Given another member's or another workspace's notification ID, when it is read or marked, then it is not returned and not changed | 002 | TC-NTF-002 | A, T |
| AC-NTF-004 | Given a notification whose lead was reassigned away from the reader's visibility or erased, then the list omits it and the count excludes it | 003 | TC-NTF-002 | A, M |
| AC-NTF-005 | Given an open page, when a notification is created, then the count updates within 5 seconds without reload; with the stream closed, polling shows it within 60 seconds | 004 | TC-NTF-003 | S, I |
| AC-NTF-006 | Given a kind turned off, then no notification of it is created; turning off a mandatory kind returns 400 `KIND_MANDATORY` | 005 | TC-NTF-001 | V |
| AC-NTF-007 | Given notifications past retention, or an erased workspace, then they are gone | 006 | TC-NTF-002 | R |
| AC-NTF-008 | Given the bell, panel, list and preferences, then empty, unread, loading and error states render at 390 and 1440 px, keyboard only | 002 | TC-NTF-003 | S |
