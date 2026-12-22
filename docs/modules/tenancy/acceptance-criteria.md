# MOD-TEN Tenancy: acceptance criteria

Status: Approved 2026-12-04 (D30); AC-TEN-050 and AC-TEN-051 added by D32; AC-TEN-052 added by D33 (TA-1).
Purpose: objectively testable criteria for every Tenancy requirement, mapped to workflows and tests.
Depends on: [specification](specification.md), [workspace lifecycle workflows](../../workflows/workspace-lifecycle.md).
Authoritative for: `AC-TEN-*`. Test IDs (`TC-TEN-*`) are defined in specification section L.

## In plain terms

Each line below is a check a tester or an automated test can run, with one clear pass or fail. Together they prove that workspaces stay private, roles can't be bypassed, invitations reach only the right person, and nothing is half-saved when something fails.

Categories: **S** success, **V** invalid input, **A** unauthorized, **T** cross-tenant, **D** duplicate request, **C** concurrency, **M** missing record, **X** invalid state, **I** integration failure, **E** empty, **L** large data, **B** boundary, **R** recovery.

## Workspaces and settings

| ID | Criterion (Given / When / Then) | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-TEN-001 | Given a verified user with no memberships, when they create a workspace with valid input, then one workspace and one Active Owner membership exist, one audit entry records it, and the response is 201 | 001 | WF-01.AC1 | TC-TEN-003 | S |
| AC-TEN-002 | Given a failure injected after the workspace insert, when the request ends, then no workspace, membership, audit or idempotency row exists | 001 | WF-01.AC2 | TC-TEN-003 | R |
| AC-TEN-003 | Given two concurrent create requests with the same key and body, when both finish, then one workspace exists and both responses carry its ID | 001 | WF-01.AC3 | TC-TEN-003 | D, C |
| AC-TEN-004 | Given a used key, when it is sent with a different body, then the response is 409 `IDEMPOTENCY_CONFLICT` and nothing is created | 001 | — | TC-TEN-003 | D |
| AC-TEN-005 | Given currency `JPY`, `KWD`, `usd` or `XXX`, when a workspace is created, then the response is 400 with a currency field error | 001 | — | TC-TEN-008 | V |
| AC-TEN-006 | Given a user at the creation rate limit, when they create another workspace, then the response is 429 with `Retry-After`; given a user at the ownership cap, then 403 `WORKSPACE_LIMIT` | 001 | — | TC-TEN-003 | A |
| AC-TEN-007 | Given an unverified or signed-out user, when they create a workspace, then the response is 401 and nothing is created | 001 | WF-01.AC5 | TC-TEN-008 | A |
| AC-TEN-008 | Given a name of exactly 200 code points, creation succeeds; given 201 code points, whitespace only, or a control character, it fails with 400; given timezone `Mars/Base`, it fails with 400 | 001 | — | TC-TEN-008 | B, V |
| AC-TEN-009 | Given a user with one Active, one Deactivated membership and one workspace in Erasure requested, when they list workspaces, then the Active one is returned, the Deactivated one is not, and the Erasure-requested one appears only if they are its Owner, flagged with its due time (V-10, D40) | 002 | — | TC-TEN-003 | S |
| AC-TEN-010 | Given a member of A and B, when they switch from A to B in the browser, then no request for A's data is sent after the switch and A's data is no longer shown | 002 | WF-01.AC4 | TC-TEN-009 | T |
| AC-TEN-011 | Given settings at version 2, when an update is sent with `expectedVersion` 1, then the response is 409 `VERSION_CONFLICT` and nothing changes | 003 | — | TC-TEN-008 | C |
| AC-TEN-012 | Given a locked currency, when an Owner changes it, then the response is 409 `CURRENCY_LOCKED`; given `lockCurrency` called twice or concurrently, then the lock time is set once and both calls succeed | 003, 004 | WF-12.AC4 | TC-TEN-003 | X, C |
| AC-TEN-013 | Given a Manager or Rep, when they update settings, then the response is 403 | 003 | — | TC-TEN-001 | A |

## Members, pipeline and visibility

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-TEN-014 | Given 60 members, when they are listed with limit 25, then three pages return every member once in a stable order; given limit 101, then 400 | 011 | — | TC-TEN-008 | L, B |
| AC-TEN-015 | Given a Manager or Rep, when they list members, then no email field is present; given an Owner or Admin, emails are present | 011 | — | TC-TEN-008 | A |
| AC-TEN-016 | Given each role, when `getMyMembership` is called, then the permission list equals the role's column in the matrix | 012 | — | TC-TEN-001 | S |
| AC-TEN-017 | Given no session, when any workspace route is called, then the response is 401 and the controller does not run; given a Deactivated membership, then 404 | 012 | WF-16.AC1 | TC-TEN-004 | A |
| AC-TEN-018 | Given a Manager managing teams X and Y, where Y includes a Deactivated Rep, when their scope is resolved, then it contains themselves and every member of X and Y including the Deactivated Rep; a Rep's scope contains only themselves; Owner and Admin get all | 013 | WF-16.AC3 | TC-TEN-002 | S |
| AC-TEN-019 | Given every permission and role pair not ticked in the matrix, when the operation is attempted, then it is denied with 403 or 404 | 012 | — | TC-TEN-001 | A |

## Cross-tenant isolation

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-TEN-020 | Given a member of A only, when they call any workspace route with B's ID, then the response is 404 with no B data, identical to a non-existent ID | 012 | — | TC-TEN-004 | T |
| AC-TEN-021 | Given a member of A, when they send B's membership, team or invitation ID in a path or body, then the response is 404 and nothing in A or B changes | 008–010 | — | TC-TEN-004 | T |
| AC-TEN-022 | Given the app database role, when it queries any Tenancy table without tenant context, then it sees no rows and cannot insert; with A's context it never sees B's rows | 012 | — | TC-TEN-004 | T |
| AC-TEN-023 | Given a pooled connection that ran a transaction with A's context, when the next transaction on it runs without setting context, then it sees no tenant rows | 012 | — | TC-TEN-004 | T, R |
| AC-TEN-024 | Given a team in A and a membership in B, when a team-member row linking them is inserted directly, then the composite foreign key rejects it | 010 | — | TC-TEN-004 | T |

## Roles and Owners

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-TEN-025 | Given an Owner, when they promote an Admin to Owner, then the role changes and is audited | 008 | — | TC-TEN-005 | S |
| AC-TEN-026 | Given an Admin, when they change a Rep to Manager, then it succeeds; when they change or deactivate another Admin, then 403 | 008, 009 | — | TC-TEN-001 | S, A |
| AC-TEN-027 | Given an Admin, when they set anyone's role to Owner or Admin, then the response is 403 and nothing changes | 008 | — | TC-TEN-001 | A |
| AC-TEN-028 | Given one Active Owner, when anyone demotes or deactivates them, then the response is 409 `LAST_OWNER` | 008, 009 | WF-02.AC7 | TC-TEN-005 | X |
| AC-TEN-029 | Given two Active Owners, when each demotes the other concurrently on separate connections, then at least one Active Owner remains and one request gets 409 | 008 | — | TC-TEN-005 | C |
| AC-TEN-030 | Given a Manager who manages two teams, when their role changes to Rep, then both manager flags are cleared in the same transaction and their scope shrinks on the next request | 008 | — | TC-TEN-007 | S |

## Invitations

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-TEN-031 | Given an invitation for `a@example.test`, when a user verified as `b@example.test` previews or accepts it, then the response is 403 `INVITATION_EMAIL_MISMATCH` and no membership exists | 007 | WF-02.AC3 | TC-TEN-006 | A |
| AC-TEN-032 | Given an Admin, when they invite an address as Rep, then one Pending invitation and one audit entry exist and the email reaches the local mail catcher | 005 | WF-02.AC1 | TC-TEN-006 | S |
| AC-TEN-033 | Given a Pending invitation, when the matching user accepts it twice concurrently, then one membership exists; a later accept with the same link returns 400 `INVITATION_INVALID` | 007 | WF-02.AC4 | TC-TEN-006 | C, D |
| AC-TEN-034 | Given a workspace at its invitation rate limit, when another invitation is created, then the response is 429 | 005 | — | TC-TEN-006 | A |
| AC-TEN-035 | Given any inviter, when the role is Owner, then 400; given an Admin, when the role is Admin, then 403 | 005 | WF-02.AC2 | TC-TEN-006 | A, V |
| AC-TEN-036 | Given an Active member's address, when it is invited, then the response is 409 `ALREADY_MEMBER` | 005 | — | TC-TEN-006 | X |
| AC-TEN-037 | Given a Pending invitation, when the address is invited again, then one Pending invitation remains, its first link is rejected and the new link works | 005, 006 | WF-02.AC5 | TC-TEN-006 | D |
| AC-TEN-038 | Given a revoked invitation, when its link is used, then 400 `INVITATION_INVALID`; when it is revoked again, then 409 `INVITATION_NOT_PENDING` | 006 | — | TC-TEN-006 | X |
| AC-TEN-039 | Given an invitation 7 days and 1 second old (controlled clock), when accepted, then 400; when resent, then its expiry restarts and the new link works | 006, 007 | — | TC-TEN-006 | B |
| AC-TEN-040 | Given an invitation delivered, when events, outbox, queue, logs and audit are searched for its secret, then nothing is found | 005 | WF-02.AC6 | TC-TEN-006 | S |
| AC-TEN-041 | Given a Deactivated member still owning records, when they are invited again and accept, then the same membership ID is Active with the new role and still owns those records | 007 | — | TC-TEN-006 | S |

## Departure and teams

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-TEN-042 | Given an Active Rep, when an Admin deactivates them, then their next request to the workspace returns 404, their team memberships remain and an audit entry exists | 009 | WF-16.AC1 | TC-TEN-006 | S |
| AC-TEN-043 | Given an Admin, when they deactivate an Owner, then 403 | 009 | — | TC-TEN-001 | A |
| AC-TEN-044 | Given a Rep, when they are set as manager of a team, then 400 `NOT_MANAGER_ROLE`; given a Deactivated member, when they are added to a team, then 400 `INACTIVE_MEMBER` | 010 | — | TC-TEN-007 | V, X |
| AC-TEN-045 | Given a team with members and a manager, when it is deleted, then every membership still exists and the manager's scope no longer includes those members | 010 | — | TC-TEN-007 | S |
| AC-TEN-046 | Given a team named "North", when a team named "north" is created, then 409 `DUPLICATE_NAME` | 010 | — | TC-TEN-007 | D |
| AC-TEN-047 | Given a team list for a workspace with no teams, when it is opened, then the empty state offers "Create team" to Owner and Admin only | 010 | — | TC-TEN-009 | E |

## Audit and recovery

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-TEN-048 | Given any Tenancy change, when it commits, then exactly one audit entry exists for it; given the audit write fails, then the change is rolled back | 014 | — | TC-TEN-010 | R |
| AC-TEN-049 | Given PostgreSQL unavailable, when any Tenancy write is attempted, then 503 with no partial state; given Redis unavailable, when a rate-limited operation is attempted, then 503 (fail closed) | 001, 005 | — | TC-TEN-003 | I |

## Security additions (D32, threat-model P-1 and P-2)

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-TEN-050 | Given each unsafe Tenancy operation, when it is sent without the CSRF token, with a wrong token, or with a foreign `Origin`, then the response is 403 and nothing changes | 012 | — | TC-TEN-008 | A |
| AC-TEN-051 | Given a workspace, team or member name containing `<script>alert(1)</script>` or HTML tags, when it is shown in the switcher, settings, member list, team list and invitation preview, then it appears as literal text and no script runs | 001, 010, 011 | — | TC-TEN-009 | V |

## Phone region (D33, TA-1)

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-TEN-052 | Given `defaultPhoneRegion` `GB`, it is stored and returned; given `gb`, `UK`, `XX` or `GBR`, the request fails with 400; given `null` on update, the region is cleared | 001, 003 | — | TC-TEN-008 | V, B |

## Erasure request and permission table (D40)

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-TEN-053 | Given an Owner, when they request erasure with a wrong password or a mistyped workspace name, then 400 and nothing changes; with both correct, the workspace becomes Erasure requested with a due time | 015 | — | TC-TEN-006 | V |
| AC-TEN-054 | Given an Admin, Manager or Rep, when they request or cancel erasure, then 403 | 015 | — | TC-TEN-001 | A |
| AC-TEN-055 | Given an erasure request, then the Owner receives an email naming the due time and how to cancel; given a cancellation before the run starts, the workspace returns to Active | 015 | — | TC-TEN-006 | S |
| AC-TEN-056 | Given a workspace in Erasure requested, when any member requests its data, then 404, except that its Owners can open the cancel page from the workspace switcher | 015 | WF-17.AC4 | TC-TEN-006 | A |
| AC-TEN-057 | Given every permission referenced by any controller, then it exists in Tenancy's role-to-permission table | 012 | — | TC-TEN-001 | S |

Coverage provided elsewhere: WF-16.AC4 is verified by AC-TEN-018 and AC-CUS-010; WF-17.AC1 by AC-PLT-027, WF-17.AC2 by AC-PLT-028 and WF-17.AC3 by AC-PLT-030.

Erasure criteria are WF-17.AC1 to AC4. They are expanded into `AC-TEN-*` in the pre-customer erasure chore.

## Post-MVP W1 extensions: proposed (D131)

Specification: [Post-MVP W1 extensions](specification.md#post-mvp-w1-extensions-proposed-d131-session-s4).

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-TEN-058 | Given a target who is inactive, the source themself, outside the actor's scope, or whose role may not own an entity, when a reassignment is created, then 400 `TARGET_NOT_ALLOWED`; a Manager reassigning outside their teams gets 403 | 016 | TC-TEN-011 | A, V |
| AC-TEN-059 | Given a deactivated member's book, when an Admin reassigns it, then every active chosen record and open task moves to the target, each audited by its owner with the job ID, and the preview counts matched | 016 | TC-TEN-011 | S |
| AC-TEN-060 | Given a running job for the same source, when another is created, then 409 `JOB_RUNNING`; the job runs in batches on its own queue | 016 | TC-TEN-011 | C |
| AC-TEN-061 | Given a job interrupted mid-way, when it resumes, then each remaining record moves once and none twice; a cancelled job stops after the current batch with counts | 017 | TC-TEN-011 | R |
| AC-TEN-062 | Given a record changed by someone else during the job, then the participant's own rules apply (optimistic version) and the record is reported as skipped, not overwritten | 017 | TC-TEN-011 | C |
| AC-TEN-063 | Given a department of two teams, when a role with department scope reads a list, then it sees records of members of both teams and no others; a team cannot join two departments | 018 | TC-TEN-012 | S, A |
| AC-TEN-064 | Given an Admin, when they create a custom role with `workspace.erase`, Admin appointment or a permission they lack, then 400 `GRANT_NOT_ALLOWED` naming it | 019 | TC-TEN-013 | A |
| AC-TEN-065 | Given a custom role held by members, when it is changed, then holders' next requests use the new grants; deleting it returns 409 `ROLE_IN_USE` | 019 | TC-TEN-013 | X |
| AC-TEN-066 | Given an `EDIT` share, then the grantee can read and edit the record but archive, reassign, convert, merge and share return 403 | 020 | TC-TEN-014 | A |
| AC-TEN-067 | Given a share that is revoked, a record archived, or a grantee who left, then the grantee no longer sees the record in any list, search, report, export or timeline | 020 | TC-TEN-014 | X |
| AC-TEN-068 | Given each entity, role scope, department and share combination in the fixture, then every list, search, count, report, export and `assertVisible` returns exactly the records the scope description allows | 021 | TC-TEN-014 | A |
| AC-TEN-069 | Given the roles pages, then built-in roles are read-only and custom role editing renders states at 390 and 1440 px, keyboard only | 019 | TC-TEN-015 | S |
| AC-TEN-070 | Given the share dialog and the departments section, then states render at 390 and 1440 px, keyboard only | 020 | TC-TEN-015 | S |
| AC-TEN-071 | Given the reassignment flow, then preview, progress and result render at 390 and 1440 px, keyboard only | 017 | TC-TEN-015 | S |
| AC-TEN-072 | Given an Admin, when they assign a custom role with a grant wider than their own, assign one to themselves, or a non-Owner/Admin assigns, edits or deletes a custom role, then 403 or 400 `GRANT_NOT_ALLOWED`; a grant outside the allow-list is refused (D167) | 019 | TC-TEN-013 | A |
| AC-TEN-073 | Given a custom role without `deals.read`, when it searches, opens the dashboard, a company timeline or a related-records summary, then no deal appears in any of them (D167) | 021 | TC-TEN-013 | A |
| AC-TEN-074 | Given departments, then names are unique case-insensitively (409), a team joins at most one department, a department with teams cannot be deleted (409 `DEPARTMENT_HAS_TEAMS`), the head must be an active member (400), writes need `departments.manage`, every change is audited, and RLS keeps workspaces apart (D167) | 018 | TC-TEN-012 | A, V |
| AC-TEN-075 | Given the code, then `pnpm architecture:check` refuses an owner condition or a role-name comparison outside Tenancy; every existing permission and visibility test passes unchanged with the new scope; an export job re-resolves the actor per page and fails when `data.export` is lost (D167) | 021 | TC-TEN-012 | A |
