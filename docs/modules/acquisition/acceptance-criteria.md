# MOD-ACQ Acquisition: acceptance criteria

Status: Approved 2026-12-20 (D121).
Purpose: testable criteria for every Acquisition requirement.
Depends on: [specification](specification.md).
Authoritative for: `AC-ACQ-*`. Test IDs (`TC-ACQ-*`) are defined in specification section L.

## In plain terms

These checks prove that a delivery becomes at most one valid lead, that a bad one is rejected with a clear reason and without keeping what the person typed, that leads reach the right owner, and that only the right people see where a lead came from.

Categories: **S** success, **V** invalid input, **A** unauthorized, **T** cross-tenant, **D** duplicate request, **C** concurrency, **M** missing record, **X** invalid state, **I** integration failure, **E** empty, **L** large data, **B** boundary, **R** recovery.

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-ACQ-001 | Given a Manager or Rep, or a connection from another workspace, when a source is created or changed, then it is refused (403, or 404 for the connection) | 001 | TC-ACQ-001 | A, T |
| AC-ACQ-002 | Given a connection that already has a non-archived source (or a form that already has one), when another is created, then 409 `SOURCE_EXISTS` | 001 | TC-ACQ-001 | D |
| AC-ACQ-003 | Given a mapping that cannot produce a last name and an email or phone, then activation returns 409 `MAPPING_INCOMPLETE` | 002 | TC-ACQ-003 | V |
| AC-ACQ-004 | Given rules with an unknown target, a path over the limits, a transform outside the list, or a second rule for one target, then saving returns 400 `MAPPING_INVALID` naming the rule | 002 | TC-ACQ-002 | V, B |
| AC-ACQ-005 | Given a sample, when the mapping is tested, then the would-be lead and its errors are returned and no submission, lead or log line holds the sample | 003 | TC-ACQ-003 | S |
| AC-ACQ-006 | Given a valid signed delivery for an active source, then one lead is created with status `NEW`, the source's lead source and owner, and a `CREATED` submission with attribution | 004 | TC-ACQ-004, TC-ACQ-007 | S |
| AC-ACQ-007 | Given a delivery with no last name, then no lead is created, the submission is `REJECTED` with `LAST_NAME_MISSING` and field `lastName`, and stores no submitted value | 005 | TC-ACQ-004 | V |
| AC-ACQ-008 | Given the same submission delivered twice, replayed, or processed concurrently, then exactly one lead and one submission exist | 004 | TC-ACQ-004, TC-ACQ-007 | D, C |
| AC-ACQ-009 | Given a default owner deactivated after setup, when a lead arrives, then it is unassigned, the submission says so, and the source shows `ASSIGNEE_INACTIVE` | 006 | TC-ACQ-004 | X |
| AC-ACQ-010 | Given a submission matching existing leads and contacts, then a new lead is still created, the matches are recorded, and each viewer sees only the matches they can see | 007 | TC-ACQ-005 | S, A |
| AC-ACQ-011 | Given a lead created by capture, then members who can see it see its source, times and attribution, and members who cannot get 404 | 008 | TC-ACQ-005, TC-ACQ-006 | A |
| AC-ACQ-012 | Given a paused or archived source, then its deliveries create nothing and are recorded as `SOURCE_NOT_ACTIVE` | 001 | TC-ACQ-004 | X |
| AC-ACQ-013 | Given a saved mapping, then it never changes; editing creates the next version, and each submission names the version it used | 002 | TC-ACQ-003 | S |
| AC-ACQ-014 | Given an erased workspace, then its sources, mappings and submissions are gone | 009 | TC-ACQ-004 | R |
| AC-ACQ-015 | Given the Lead capture section, the mapping and test dialogs and the lead panel, then loading, empty, error and success states render at 390 and 1440 px, keyboard only | 001 | TC-ACQ-006 | S |

## S8b extensions: proposed (D134)

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-ACQ-016 | Given a form without a last name field or without email and phone, more than 30 fields, a non-writable field, or a redirect that is not `https` on an allowed origin, when it is saved, then 400 `FORM_INVALID` naming the problem | 010 | TC-ACQ-008 | V, B |
| AC-ACQ-017 | Given a saved form version, then it never changes; a new save creates the next version, and submissions record the version shown | 010 | TC-ACQ-008 | S |
| AC-ACQ-018 | Given a submission with the honeypot filled, a time token younger than 3 seconds or older than 24 hours or forged, or over the address limit, then the sender sees the normal success (or 429 for the limit) and no lead is created; the submission is `REJECTED` with `SPAM_SUSPECTED` | 012 | TC-ACQ-009 | V, D |
| AC-ACQ-019 | Given an active form, then its page is served without cookies, with `frame-ancestors` limited to the allowed origins; an unknown, paused, archived or rotated address returns the same 404 | 011 | TC-ACQ-009 | A, X |
| AC-ACQ-020 | Given a valid submission, then one lead is created through the shared capture processing with the form's source, owner, attribution and duplicate hints, and the same submission sent twice creates one lead | 011 | TC-ACQ-009 | S, D |
| AC-ACQ-021 | Given a form with required consent, when it is submitted without it, then `CONSENT_MISSING` and no lead; with it, the submission stores the form version and `consentGiven` | 013 | TC-ACQ-009 | V |
| AC-ACQ-022 | Given leads from several sources and campaigns, then the Lead sources report counts created, converted and disqualified per group for the period in the workspace time zone, only for leads the reader can see, and its states render at 390 and 1440 px | 014 | TC-ACQ-010, TC-ACQ-011 | S, A |
