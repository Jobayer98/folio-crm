# MOD-CUS Customers: acceptance criteria

Status: Approved 2026-12-04 (D33); AC-CUS-031 added by D42 (V-38); AC-CUS-032 added by D57; AC-CUS-003 amended by D62.
Purpose: testable criteria for the Customers specification.
Depends on: [specification](specification.md), [WF-05 and WF-11](../../workflows/lead-lifecycle.md).
Authoritative for: `AC-CUS-*`. Categories as in the [Tenancy criteria](../tenancy/acceptance-criteria.md).

## In plain terms

These checks prove that customer records are stored cleanly, that people only see and change what their role allows, that duplicates are flagged without leaking hidden records, and that archiving never loses anything.

## Create and edit

| ID | Criterion (Given / When / Then) | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-CUS-001 | Given a Rep, when they create a company with a name only, then it exists, is owned by them, is audited, and is returned with version 1 | 001 | — | TC-CUS-001 | S |
| AC-CUS-002 | Given a company name of 200 code points, creation succeeds; given 201, empty or whitespace only, it fails with 400 | 001 | — | TC-CUS-001 | B |
| AC-CUS-003 | Given a contact without a last name, or with neither email nor phone, when created or edited into that state, then 400 with the error under `lastName` or `emailOrPhone`, and nothing is saved (D62) | 002 | — | TC-CUS-001 | V |
| AC-CUS-004 | Given email ` Sam@Example.TEST `, when a contact is created, then the display email is `Sam@Example.TEST` and the normalized email is `sam@example.test` | 002 | — | TC-CUS-001 | S |
| AC-CUS-005 | Given phone `020 7946 0018` with region GB, when saved, then it is stored as `+442079460018`; given `12345` with no region, then 400 | 002 | — | TC-CUS-001 | V |
| AC-CUS-006 | Given website `javascript:alert(1)` or `ftp://x.test`, when saved, then 400; given `https://example.test/a`, then it is stored and rendered as a link with `rel="noopener noreferrer"` | 001 | — | TC-CUS-001, TC-CUS-007 | V |
| AC-CUS-007 | Given two edits from version 3, when both are saved, then one succeeds and the other gets 409 `VERSION_CONFLICT` with nothing overwritten | 001, 002 | — | TC-CUS-001 | C |

## Email uniqueness

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-CUS-008 | Given an active contact with `sam@example.test` that the member cannot see, when they create a contact with `SAM@example.test`, then 409 `EMAIL_IN_USE` with a body containing no name, owner, ID or link | 003 | WF-05.AC3 | TC-CUS-002 | D, T |
| AC-CUS-009 | Given two concurrent creates with the same new email, when both finish, then exactly one contact exists and the other request gets 409 | 003 | — | TC-CUS-002 | C |

## Visibility and links

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-CUS-010 | Given a Rep, when they request a contact owned by another Rep by ID, list contacts, or filter by that Rep, then the contact is never returned and the direct request gets 404 | 007 | — | TC-CUS-003 | A |
| AC-CUS-011 | Given a company in workspace B, when a member of A links a contact to its ID, then 404 and nothing changes | 002 | WF-11.AC1 | TC-CUS-004 | T |
| AC-CUS-012 | Given a company in A the member cannot see, when they link a contact to it, then 404 | 002 | — | TC-CUS-003 | A |
| AC-CUS-013 | Given a visible contact linked to a company the viewer cannot see, when the contact is opened, then the company shows as "restricted company" with no name or link | 002 | — | TC-CUS-003 | A |
| AC-CUS-014 | Given a company with five contacts of which the viewer can see two, when the company is opened, then exactly two contacts are listed and no count of five appears | 007 | WF-11.AC2 | TC-CUS-003 | A |
| AC-CUS-015 | Given unassigned companies, when a Manager or Rep lists companies, then none appear; when an Admin filters by `unassigned`, they appear | 007 | — | TC-CUS-003 | A |

## Reassign, archive, restore

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-CUS-016 | Given a Manager, when they reassign a contact in scope to a member out of scope, then 403; to a Deactivated member, then 400 | 004 | — | TC-CUS-003 | A, X |
| AC-CUS-017 | Given an Admin and an unassigned company, when they assign it to themselves, then 403; when they assign it to a Rep, then it succeeds | 004 | — | TC-CUS-003 | A |
| AC-CUS-018 | Given a Rep, when they archive or reassign their own contact, then 403 | 004, 005 | — | TC-CUS-003 | A |
| AC-CUS-019 | Given an archived company, when contacts are listed with the default filter, or duplicate hints run, then it is absent; its linked contacts still show it as archived | 005, 006 | — | TC-CUS-005 | S |
| AC-CUS-020 | Given an archived company, when a contact is linked to it, then 409 `COMPANY_ARCHIVED` | 005 | — | TC-CUS-001 | X |
| AC-CUS-021 | Given an archived contact whose email is now used by an active contact, when it is restored, then 409 `EMAIL_IN_USE` and it stays archived | 005 | — | TC-CUS-002 | X |

## Duplicate hints

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-CUS-022 | Given a visible contact with phone `+442079460018`, when hints run for the same number typed in national form with region GB, then that contact is returned | 006 | WF-05.AC1 | TC-CUS-005 | S |
| AC-CUS-023 | Given matching contacts the member cannot see, when hints run, then they are not returned and the response does not reveal that matches exist | 006 | WF-05.AC2 | TC-CUS-005 | A |

## Lists and boundaries

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-CUS-024 | Given `q` of `%` or `_a\`, when contacts are listed, then the characters match literally and the query does not return every row | 007 | — | TC-CUS-006 | V |
| AC-CUS-025 | Given 260 visible contacts, when listed 100 at a time sorted by name, then three pages return every contact once in order, including ties broken by ID | 007 | — | TC-CUS-006 | L |
| AC-CUS-026 | Given a company name, job title or address containing `<img src=x onerror=alert(1)>`, when it is shown in lists, detail and hints, then it appears as text and no script runs | 001, 002 | — | TC-CUS-007 | V |
| AC-CUS-027 | Given a workspace with no contacts, when the list opens, then the empty state offers "New contact"; given the archived filter with none archived, then "No archived contacts" | 007 | — | TC-CUS-007 | E |
| AC-CUS-028 | Given a 320 px viewport and a 200-character company name, when the list and detail are shown, then there is no horizontal page scroll and the full name is reachable on the detail view | 007 | — | TC-CUS-007 | B |
| AC-CUS-032 | Given 45 companies a Manager can see among 60 in the workspace, when they list `page=2` with `limit=20`, then rows 21–40 of their visible companies return in order with `total` 45, never 60; `page` together with `cursor` is 400 (D57) | 007 | — | TC-CUS-006 | L, A |

## Audit and recovery

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-CUS-029 | Given an address change, when audited, then the entry records `address` as changed without either value, while a name change records old and new values | 008 | — | TC-CUS-008 | S |
| AC-CUS-030 | Given a failure injected after the contact insert and before audit, when the request ends, then no contact and no audit entry exist | 008 | — | TC-CUS-008 | R |
| AC-CUS-031 | Given each unsafe Customers operation, when it is sent without the CSRF token, with a wrong token, or with a foreign `Origin`, then the response is 403 and nothing changes (V-38, D42) | 001, 002, 004, 005 | — | TC-CUS-006 | A |

## Coverage provided elsewhere (D40)

REQ-CUS-009 (conversion capabilities) is verified by AC-LEA-022 to AC-LEA-025.

## Post-MVP W1 extensions: proposed (D131)

Specification: [Post-MVP W1 extensions](specification.md#post-mvp-w1-extensions-proposed-d131-session-s4).

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-CUS-033 | Given two active contacts the actor can edit, when they are merged with a resolution, then the survivor holds the chosen values, the union of tags, and the loser's email if chosen, without a uniqueness error | 010 | TC-CUS-009 | S |
| AC-CUS-034 | Given a Rep, a record the actor cannot edit, an archived or already merged record, or two records of different kinds, when a merge is requested, then 403 or 409 `MERGE_NOT_ALLOWED` and nothing changes | 010 | TC-CUS-009 | A, X |
| AC-CUS-035 | Given deals, deal contacts, activities, tasks and a converted lead on the loser, after the merge, then each points to the survivor, a would-be duplicate deal contact is collapsed, and the counts match the preview | 011 | TC-CUS-009 | S |
| AC-CUS-036 | Given a merge interrupted mid-way, when it resumes, then every remaining reference moves once, none twice, and the job completes | 011 | TC-CUS-009 | R |
| AC-CUS-037 | Given a merged contact, when it is read, then it returns `mergedIntoId`, it is archived as `MERGED`, and both records' audit entries show the field choices and counts | 012 | TC-CUS-009 | S |
| AC-CUS-038 | Given a merge inside the undo window with no change since, when it is undone, then the loser is restored, every moved row returns, and the survivor's prior values are back; after a change or after the window, 409 | 013 | TC-CUS-009 | R, X |
| AC-CUS-039 | Given the merge dialog, progress, merged-record redirect and undo banner, then states render at 390 and 1440 px, keyboard only | 010 | TC-CUS-010 | S |
