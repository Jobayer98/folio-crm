# MOD-LEA Leads: acceptance criteria

Status: Approved 2026-12-04 (D33); AC-LEA-034 added by D42 (V-38); AC-LEA-001 and AC-LEA-002 amended by D62; AC-LEA-035 added by D65.
Purpose: testable criteria for the Leads specification.
Depends on: [specification](specification.md), [lead lifecycle workflows](../../workflows/lead-lifecycle.md).
Authoritative for: `AC-LEA-*`. Categories as in the [Tenancy criteria](../tenancy/acceptance-criteria.md).

## In plain terms

These checks prove that every lead has a clear status and owner, that status can only move along allowed paths, that nobody grabs leads they shouldn't, and that conversion happens exactly once and completely, or not at all.

## Capture and edit

| ID | Criterion (Given / When / Then) | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-LEA-001 | Given a Rep, when they capture a lead with only a last name and a phone number, then it is New, owned by them, audited, and version 1 (D62) | 001 | WF-03.AC1 | TC-LEA-002 | S |
| AC-LEA-002 | Given a lead without a last name, or with neither email nor phone (company name alone does not count), when captured or edited into that state, then 400 with the error under `lastName` or `emailOrPhone`, and nothing is saved (D62) | 001 | — | TC-LEA-002 | V |
| AC-LEA-003 | Given source `BILLBOARD`, when captured, then 400; given `WALK_IN`, then accepted | 001 | — | TC-LEA-002 | V |
| AC-LEA-004 | Given a lead with the same email as another visible lead, when captured, then it is saved (lead emails are not unique) and the hint panel shows the other lead | 001, 006 | — | TC-LEA-005 | S |
| AC-LEA-005 | Given a Rep, when they capture a lead with another member as owner, then 403 and nothing is saved | 001 | WF-03.AC2 | TC-LEA-003 | A |
| AC-LEA-006 | Given an Admin, when they capture an unassigned lead, then only Owners and Admins can see it | 001 | WF-03.AC3 | TC-LEA-004 | A |
| AC-LEA-007 | Given two edits from the same version, when both are saved, then one gets 409 `VERSION_CONFLICT` | 002 | WF-09.AC3 | TC-LEA-002 | C |

## Status

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-LEA-008 | Given each status pair, when a transition is requested, then exactly the pairs in BR-LEA-013 succeed and every other pair returns 409 `INVALID_TRANSITION` | 004 | — | TC-LEA-001 | X |
| AC-LEA-009 | Given a Contacted lead, when it is disqualified without a reason or with 501 code points, then 400; with 500, it succeeds | 004 | WF-09.AC1 | TC-LEA-002 | B |
| AC-LEA-010 | Given any lead, when `transitionLead` asks for `CONVERTED`, then 409 `INVALID_TRANSITION` | 004 | — | TC-LEA-007 | X |

## Assignment

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-LEA-011 | Given an unassigned lead, when an Owner or Admin assigns it to themselves, then 403; when they assign it to a Rep, then it succeeds and is audited | 003 | — | TC-LEA-003 | A |
| AC-LEA-012 | Given a Manager, when they reassign a lead in scope to a member out of scope, then 403; given a Rep, when they reassign their own lead, then 403 | 003 | WF-06.AC1, WF-06.AC2 | TC-LEA-003 | A |
| AC-LEA-013 | Given a Converted or Disqualified lead, when anyone edits a field, changes its status or reassigns it, then 409 `LEAD_FINAL`; when an Admin archives it, then it succeeds | 002, 005 | WF-09.AC2 | TC-LEA-002 | X |
| AC-LEA-014 | Given a Deactivated member, when a lead is assigned to them, then 400 | 003 | — | TC-LEA-003 | X |

## Visibility and hints

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-LEA-015 | Given a lead in workspace B, when a member of A requests, edits, transitions, assigns or converts it by ID, then 404 and nothing changes | 002–008 | — | TC-LEA-004 | T |
| AC-LEA-016 | Given matching leads the member cannot see, when hints run, then they are not returned | 006 | WF-05.AC2 | TC-LEA-005 | A |
| AC-LEA-017 | Given an archived lead, when leads are listed with the default filter or hints run, then it is absent; with `archived=true` it appears | 005, 007 | — | TC-LEA-002 | S |
| AC-LEA-018 | Given 120 visible leads, when a Manager filters by status New and Contacted, sorted by creation date, then every matching lead appears once across pages and none outside their scope | 007 | — | TC-LEA-007 | L |

## Conversion (M05-C03)

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-LEA-019 | Given a Qualified lead, when two conversions with different keys run on separate connections, then exactly one succeeds and the other gets 409 | 008 | WF-10.AC3 | TC-LEA-006 | C |
| AC-LEA-020 | Given a completed conversion, when the same key and body are sent again, then the same IDs return and nothing new exists; with the same key and another body, then 409 `IDEMPOTENCY_CONFLICT` | 008 | WF-10.AC4 | TC-LEA-006 | D |
| AC-LEA-021 | Given a Rep, when they convert another Rep's lead, then 404 | 008 | — | TC-LEA-006 | A |
| AC-LEA-022 | Given "reuse contact" with a contact the member cannot see, then 404 and nothing changes | 008 | — | TC-LEA-006 | A |
| AC-LEA-023 | Given create contact, create company and create deal, when conversion succeeds, then the three records exist, owned by the lead's owner, the lead is Converted with their IDs, and audit entries exist for all four | 008 | WF-10.AC1 | TC-LEA-006 | S |
| AC-LEA-024 | Given a failure injected after the contact insert, then no contact, company, deal, audit or idempotency row exists and the lead is still Qualified | 008 | WF-10.AC2 | TC-LEA-006 | R |
| AC-LEA-025 | Given "reuse contact", when conversion succeeds, then the contact's fields are unchanged | 008 | WF-10.AC5 | TC-LEA-006 | S |
| AC-LEA-026 | Given "create contact" with an email used by an active contact, then 409 `EMAIL_IN_USE` with no details, and the lead stays Qualified | 008 | — | TC-LEA-006 | X |
| AC-LEA-027 | Given an unassigned lead, or a lead whose owner is Deactivated, when converted, then 400 `OWNER_INACTIVE` | 008 | — | TC-LEA-006 | X |
| AC-LEA-028 | Given a New or Contacted lead, when converted, then 409 `LEAD_NOT_QUALIFIED` | 008 | — | TC-LEA-006 | X |
| AC-LEA-029 | Given the first deal of the workspace is created by conversion, then the workspace currency is locked | 008 | WF-10.AC6 | TC-LEA-006 | S |
| AC-LEA-030 | Given a request without `Idempotency-Key`, then 400 `IDEMPOTENCY_KEY_REQUIRED` | 008 | — | TC-LEA-007 | V |

## UI and audit

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-LEA-031 | Given a lead name or reason containing HTML or script, when shown in list, detail, hints and the final-lead banner, then it renders as text | 001, 004 | — | TC-LEA-008 | V |
| AC-LEA-032 | Given a disqualification, when audited, then the entry records the status change and marks the reason as changed without storing its text | 009 | — | TC-LEA-002 | S |
| AC-LEA-033 | Given an unassigned lead, when a Manager assigns it to themselves, then 404, because unassigned leads are outside every Manager's scope (D40) | 003 | WF-06.AC3 | TC-LEA-003 | A |
| AC-LEA-034 | Given each unsafe Leads operation, when it is sent without the CSRF token, with a wrong token, or with a foreign `Origin`, then the response is 403 and nothing changes (V-38, D42) | 001–005, 008 | — | TC-LEA-007 | A |
| AC-LEA-035 | Given an archived Qualified lead, when it is converted, then 409 `LEAD_ARCHIVED` and no contact, company, deal, audit entry or lead change is made; after `restoreLead` the conversion succeeds. Given a Converted lead that is archived and restored, when it is converted with a new key, then 409 `LEAD_FINAL` and its produced-record IDs are unchanged. Given an archive and a conversion of one Qualified lead at the same time, then exactly one of the two outcomes is committed and audited (BR-LEA-021, D65) | 008 | WF-10 | TC-LEA-006 | X |

## Coverage provided elsewhere (D40)

REQ-LEA-010 (`convertedLeadsFor`) is verified by AC-ENG-008.

## S8b extensions: proposed (D134)

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-LEA-036 | Given rules with an invalid filter tree, points outside −100 … 100, more than 50 rules, or bands not strictly increasing, then saving returns 400 `MODEL_INVALID` naming the rule or band | 012 | TC-LEA-021 | V, B |
| AC-LEA-037 | Given an active version and a lead matching two rules, then the lead's score is the clamped sum, its band the highest reached, and its breakdown names both rules and the version | 013 | TC-LEA-021 | S |
| AC-LEA-038 | Given a lead updated so a rule stops matching, then its score changes within the debounce window; given a newly activated version, then every active lead is rescored by cursor, resuming after interruption | 013 | TC-LEA-021 | S, R |
| AC-LEA-039 | Given a rule on an archived custom field, then it is skipped, the model shows needs attention, and the other rules still score; a Manager or Rep saving a model gets 403 | 012 | TC-LEA-021 | X, A |
| AC-LEA-040 | Given the scoring settings, the test dialog, and score badges with their breakdown, then states render at 390 and 1440 px, keyboard only, and only readers who can see the lead see its score | 014 | TC-LEA-022 | S, A |
