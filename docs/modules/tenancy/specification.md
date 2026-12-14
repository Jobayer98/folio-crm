# MOD-TEN Tenancy: specification

Status: Approved 2026-12-04 (D30), including every item it proposed; amended 2026-12-04 by D31 and threat-model proposals P-1 to P-3 (D32), by TA-1 (D33), and by TA-4 (D37); corrected 2026-12-05 by D43; audit actions added by D46 (BR-TEN-025); team and invitation actions, the Admin-invitation resend rule and flag clearing on reactivation added by D47. Readiness: **Ready** (section N): D01, D02, D14 and D22 accepted 2026-12-05 (D44); owned-workspace cap set to 10 (D45).
Purpose: exactly what Tenancy must do in M03 and later, so the M03 chores can be built without inventing rules.
Depends on: [module index](../README.md) (template), [WF-01, WF-02, WF-16, WF-17](../../workflows/workspace-lifecycle.md), [domain model](../../architecture/domain-model.md), [module registry](../../architecture/module-registry.md), [requirements](../../requirements.md) R02, R03, R14, decisions D01, D02, D14, D22, D25–D27, D29.
Authoritative for: `REQ-TEN-*`, `US-TEN-*`, `BR-TEN-*` (extending the domain model's), permission identifiers, Tenancy tables and operation IDs. Acceptance criteria are in [acceptance-criteria.md](acceptance-criteria.md).

## In plain terms

Tenancy is the walls and the doors of Folio. It creates each business's private workspace, decides who is a member and with which role, organizes members into teams, and answers two questions on every request: "is this person an active member here, and may they do this?" and "whose records may they see?". Every other module relies on those answers, so Tenancy is built and tested first (M03). It also holds the switch that starts erasing a whole workspace (D25), though the erasure run itself is a later chore.

## A. Overview

| | |
|---|---|
| Module | MOD-TEN, `apps/api/src/tenancy`, schema `packages/database/src/schema/tenancy.ts`, web `apps/web/features/tenancy` |
| Purpose | Workspace isolation, membership, roles, teams, actor context and visibility policy |
| Release | MVP: CAP-002, CAP-003, CAP-004 in M03. Erasure request (CAP-032 part) in M11-C01 |
| Actors | Verified user, Owner, Admin, Manager, Rep, invitee, request pipeline (system) |
| In scope | Create, list and switch workspaces; workspace settings and currency lock; memberships, role changes, deactivation; invitations (issue, resend, revoke, preview, accept); teams and team managers; actor resolution and permission checks; visibility scope; erasure request and cancel |
| Out of scope | Departments, custom roles, sharing (CAP-042); bulk reassignment (CAP-043); suspension and operator console (CAP-037); billing (CAP-080); the erasure runner (PLT); record reassignment (each record owner) |
| Depends on | IDN (`authenticate`, `findUserByEmail`, `describeUsers`), AUD (`append`), PLT (pool and unit of work, idempotency, delivery) |
| Owned data | `workspaces`, `workspace_memberships`, `teams`, `team_members`, `invitations` |

## B. Functional requirements

Priority: Must unless noted. Release: M03 unless noted.

| ID | Parent | Requirement | Rules |
|---|---|---|---|
| REQ-TEN-001 | R02 | A verified user creates a workspace with name, currency and timezone and becomes its Owner atomically, with a required idempotency key | BR-TEN-001, 020–022 |
| REQ-TEN-002 | R02 | A user lists their active memberships and switches between them | BR-TEN-010 |
| REQ-TEN-003 | R02 | Members read workspace settings; Owner and Admin change name, timezone and default phone region (TA-1, D33), and currency until it is locked (*settled by this specification, D30*) | BR-TEN-005, 021 |
| REQ-TEN-004 | R02 | Sales locks the currency when the first deal is created (D27) | BR-TEN-005 |
| REQ-TEN-005 | R02 | Owner and Admin invite an address with role Admin, Manager or Rep, within BR-TEN-004 | BR-TEN-012–015 |
| REQ-TEN-006 | R02 | Owner and Admin list, resend and revoke pending invitations | BR-TEN-013, 014 |
| REQ-TEN-007 | R02 | A person holding an invitation link sees which workspace invites them; acceptance by a signed-in user whose verified email matches, or a new account for that address, creates or reactivates the membership (W5, D101) | BR-TEN-003, 012, 016 |
| REQ-TEN-008 | R02, R03 | Owner and Admin change a member's role within BR-TEN-004; removing Manager removes team-manager flags (W6) | BR-TEN-001, 004, 017 |
| REQ-TEN-009 | R02 | Owner and Admin deactivate a member; never the last active Owner; Admins never an Owner | BR-TEN-001, 004, 018 |
| REQ-TEN-010 | R03 | Owner and Admin create, rename and delete teams, add and remove active members, and set team-manager flags on Manager-role members | BR-TEN-006, 017, 019 |
| REQ-TEN-011 | R03 | All active members list members (name, role, status) and teams; only Owner and Admin see member emails (*settled by this specification, D30*) | BR-TEN-010 |
| REQ-TEN-012 | R03 | Resolve the actor for every workspace request and check role permissions before any controller runs (D27) | BR-TEN-030 |
| REQ-TEN-013 | R03 | Provide each module's visibility scope and active-member checks (registry row 3) | BR-TEN-010, 011 |
| REQ-TEN-014 | R14 | Audit every Tenancy change in the same transaction | BR-AUD-001 |
| REQ-TEN-015 | CAP-032 | Owner requests and cancels workspace erasure; members lose access while it is pending (W10); cancellation is refused once the run has started, and the Owner receives a confirmation email (TA-4, D37). Release: pre-customer chore | BR-TEN-023 |

## C. User stories

| ID | Story | REQs | Permission |
|---|---|---|---|
| US-TEN-001 | As a founder, I want to create a workspace for my business, so that my team's data is private from day one | 001 | Verified user |
| US-TEN-002 | As a consultant working for two businesses, I want to switch workspaces, so that I keep their data apart | 002 | Active membership |
| US-TEN-003 | As an Owner, I want to set the currency and timezone, so that amounts and due dates are right | 003, 004 | `workspace.settings.update` |
| US-TEN-004 | As an Admin, I want to invite a new sales rep by email, so that they can start working without sharing passwords | 005, 006 | `invitations.manage` |
| US-TEN-005 | As an invitee, I want to see which workspace invited me before joining, so that I don't join the wrong one | 007 | Matching verified email |
| US-TEN-006 | As an Owner, I want to promote a trusted Admin to Owner, so that the business never depends on one person | 008 | Owner role |
| US-TEN-007 | As an Admin, I want to deactivate someone who has left, so that they lose access immediately while their records stay | 009 | `members.deactivate` |
| US-TEN-008 | As an Admin, I want to group reps into teams under a manager, so that the manager sees their team's records | 010 | `teams.manage` |
| US-TEN-009 | As a rep, I want to see who is in my workspace, so that I can assign a task to the right person | 011 | `members.read` |
| US-TEN-010 | As an Owner, I want to erase our workspace, so that our customers' data is removed when we stop using Folio | 015 | Owner role |

Main and alternative flows are in [WF-01, WF-02, WF-16, WF-17](../../workflows/workspace-lifecycle.md).

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-TEN-001 to AC-TEN-057, each mapped to a requirement, workflow criterion and test.

## E. Business rules

Rules BR-TEN-001 to 011 are defined in the [domain model](../../architecture/domain-model.md#5-invariants). This specification adds:

| ID | Rule | Source |
|---|---|---|
| BR-TEN-012 | An invitation grants Admin, Manager or Rep, never Owner | W4 |
| BR-TEN-013 | At most one Pending invitation per normalized email per workspace; resending replaces its secret and restarts its 7-day expiry | W4, API contracts |
| BR-TEN-014 | Only Owner and Admin may invite, resend or revoke; only the Owner role may invite as Admin, and so only the Owner role may resend an Admin invitation (D47). Owner and Admin may revoke any Pending invitation | BR-TEN-004 |
| BR-TEN-015 | An address with an Active membership cannot be invited | WF-02 |
| BR-TEN-016 | Acceptance requires a signed-in user whose verified normalized email equals the invitation's, or, when that address has no verified account, creating the account from the link (name and password; verified at once). Preview needs only the link; a signed-in user with another address is refused (D101) | W4, D101 |
| BR-TEN-017 | The team-manager flag exists only on Manager-role memberships; changing the role away from Manager clears it in the same transaction, and so does reactivating a Deactivated member through an invitation with another role (D47) | W6 |
| BR-TEN-018 | Deactivation keeps record ownership and team membership; a Deactivated membership cannot be set as owner or assignee (BR-TEN-011) | W7 |
| BR-TEN-019 | Deleting a team deletes its team-member rows only; members and records are untouched (*settled by this specification, D30*) | — |
| BR-TEN-020 | Workspace currency is an ISO 4217 code with exactly two minor units, from the allowlist in `packages/contracts` | W2 |
| BR-TEN-021 | Workspace timezone is a valid IANA zone name; name is 1–200 code points, trimmed, no control characters | Requirements, validation |
| BR-TEN-022 | Workspace creation needs an `Idempotency-Key`, a per-user creation rate limit, and the per-user cap on Owner memberships: at most 10 workspaces in which the user holds an Owner membership (W3, set by the owner 2026-12-05, D45) | W3, D45 |
| BR-TEN-023 | A workspace in Erasure requested is reachable only by its Owners, and only to cancel; all other workspace requests return 404 | W10 |
| BR-TEN-024 | Invitations are also limited per inviting user across all workspaces: 50 per hour initially (D32, threat-model P-3) | TM-12 |
| BR-TEN-025 | Audited actions and their change-set allowlist (BR-AUD-002): `workspace.created` {name, currency, timezone, defaultPhoneRegion}; `workspace.updated` {each changed settings field, old and new}; `membership.role-changed` {role, old and new}; `membership.deactivated` {status, old and new}. A request that changes nothing writes no entry. Added by D47: `membership.role-changed` also carries `managerFlagsCleared` (team IDs) when a Manager leaves the role; `invitation.issued` {email, role, replaced}; `invitation.resent` {expiresAt, old and new}; `invitation.revoked` {status, old and new}; `invitation.accepted` {status old and new, membershipId, role, reactivated, managerFlagsCleared when flags were cleared}, with the new or reactivated membership as actor; `team.created` {name}; `team.renamed` {name, old and new}; `team.deleted` {name}; `team.member-added` {membershipId, isManager}; `team.manager-changed` {membershipId, isManager old and new}; `team.member-removed` {membershipId, isManager} | D46, D47 |
| BR-TEN-030 | Role permissions follow the matrix in section I; anything not listed is denied | R03 |

Retention and deletion follow [domain model §8](../../architecture/domain-model.md#8-deletion-archival-and-retention). Memberships and invitations are never deleted except by workspace erasure.

## F. Database design

All tables carry `workspace_id` except where noted, have RLS enabled with the policy `workspace_id = NULLIF(current_setting('app.workspace_id', true), '')::uuid` for USING and WITH CHECK ([architecture](../../architecture.md#tenant-isolation-in-the-database)), and use UUID keys and `created_at`/`updated_at`.

```mermaid
erDiagram
  USERS ||--o{ WORKSPACE_MEMBERSHIPS : "user_id"
  WORKSPACES ||--|{ WORKSPACE_MEMBERSHIPS : "workspace_id"
  WORKSPACES ||--o{ TEAMS : "workspace_id"
  TEAMS ||--o{ TEAM_MEMBERS : "team_id"
  WORKSPACE_MEMBERSHIPS ||--o{ TEAM_MEMBERS : "membership_id"
  WORKSPACES ||--o{ INVITATIONS : "workspace_id"
  WORKSPACE_MEMBERSHIPS ||--o{ INVITATIONS : "invited_by"
```

| Table | Column | Type | Null | Default | Constraints |
|---|---|---|---|---|---|
| `workspaces` | `id` | uuid | no | random | PK. RLS key is `id` itself |
| | `name` | text | no | | 1–200 code points, no leading or trailing space |
| | `currency` | char(3) | no | | `^[A-Z]{3}$`; allowlist enforced in the service |
| | `timezone` | text | no | | Validated in the service against the IANA database |
| | `default_phone_region` | char(2) | yes | | ISO 3166-1 alpha-2, uppercase; default region for phone input (TA-1, D33) |
| | `currency_locked_at` | timestamptz | yes | | Once set, currency updates are rejected (trigger or service plus test) |
| | `status` | text | no | `'ACTIVE'` | `ACTIVE` or `ERASURE_REQUESTED` (erased rows are purged) |
| | `erasure_requested_at`, `erasure_due_at` | timestamptz | yes | | Both set exactly when status is `ERASURE_REQUESTED` |
| | `erasure_requested_by` | uuid | yes | | Composite FK to a membership of this workspace |
| | `erasure_started_at` | timestamptz | yes | | Set by the Platform erasure runner when it starts; cancellation refused afterwards (TA-4, D37) |
| | `created_by_user_id` | uuid | no | | FK `users(id)` |
| | `version` | integer | no | 1 | Optimistic concurrency for settings |
| `workspace_memberships` | `user_id` | uuid | no | | FK `users(id)`; unique `(workspace_id, user_id)` (BR-TEN-002) |
| | `role` | text | no | | `OWNER`, `ADMIN`, `MANAGER`, `REP` |
| | `status` | text | no | `'ACTIVE'` | `ACTIVE`, `DEACTIVATED` |
| | `deactivated_at` | timestamptz | yes | | Set exactly when `DEACTIVATED` |
| | `version` | integer | no | 1 | |
| | | | | | Unique `(workspace_id, id)` for composite FKs |
| `teams` | `name` | text | no | | 1–200 code points; unique `(workspace_id, lower(name))` |
| `team_members` | `team_id`, `membership_id` | uuid | no | | PK `(team_id, membership_id)`; composite FKs with `workspace_id` to `teams` and `workspace_memberships` |
| | `is_manager` | boolean | no | false | BR-TEN-017 enforced in the service under lock, plus a test |
| `invitations` | `email` | text | no | | Normalized like `users.normalized_email` |
| | `role` | text | no | | `ADMIN`, `MANAGER`, `REP` only (BR-TEN-012) |
| | `status` | text | no | `'PENDING'` | `PENDING`, `ACCEPTED`, `REVOKED`; partial unique `(workspace_id, email) WHERE status = 'PENDING'` |
| | `token_hash` | text | yes | | SHA-256 hex, unique; set at send time (D26) |
| | `expires_at` | timestamptz | no | | Creation or resend + 7 days |
| | `invited_by` | uuid | no | | Composite FK to a membership |
| | `accepted_membership_id` | uuid | yes | | Set exactly when `ACCEPTED` |

**Indexes.** `workspace_memberships (user_id) WHERE status = 'ACTIVE'` for the switcher (bootstrap read); `team_members (workspace_id, membership_id)` for scope resolution; `invitations (token_hash)` unique. No other indexes until measured.

**Bootstrap operations** (through context-keyed RLS policies, D31; no privileged role or function): create a workspace with its Owner membership; list a user's active memberships; look up an invitation by token hash. Each has its own test with the restricted app role.

**Concurrency.** Changes to a workspace's Owner set lock the workspace row, then the Owner memberships ordered by ID, before checking BR-TEN-001. Team-manager changes lock the membership row. Settings use `version`.

**Migrations.** Additive, in M03-C01 (workspaces, memberships) and M03-C04 (teams, team members, invitations). RLS policies are added in M03-C02 for every Tenancy table. No backfill: there are no existing workspaces.

## G. API design

Conventions from [API contracts](../../api-contracts.md#conventions). Workspace-scoped paths are under `/api/v1/workspaces/{workspaceId}`. Every operation requires the session cookie; unsafe ones require CSRF and Origin. Hidden workspaces return 404.

| Operation ID | Method and path | Permission | Request | Success | Errors |
|---|---|---|---|---|---|
| `createWorkspace` | POST `/api/v1/workspaces` | Verified user | `Idempotency-Key`; `{name, currency, timezone, defaultPhoneRegion?}` | 201 `{data: Workspace}` | 400, 409 `IDEMPOTENCY_CONFLICT`, 429, 403 `WORKSPACE_LIMIT` |
| `listMyWorkspaces` | GET `/api/v1/workspaces` | Verified user | — | 200 `{data: WorkspaceSummary[]}` with role; workspaces awaiting erasure appear only for their Owners, flagged `erasureRequested` with `erasureDueAt` (V-10, D40) | 401 |
| `getWorkspace` | GET `/{workspaceId}` | `workspace.settings.read` | — | 200 Workspace with `currencyLocked` | 404 |
| `updateWorkspace` | PATCH `/{workspaceId}` | `workspace.settings.update` | `{expectedVersion, name?, timezone?, currency?, defaultPhoneRegion?}` (`null` clears the region) | 200 | 400, 409 `VERSION_CONFLICT`, 409 `CURRENCY_LOCKED` |
| `getMyMembership` | GET `/{workspaceId}/me` | Active member | — | 200 `{membershipId, role, permissions[]}` | 404 |
| `listMemberships` | GET `/{workspaceId}/memberships` | `members.read` | `?status&cursor&limit` | 200 list, `nextCursor` | 400 |
| `updateMembership` | PATCH `/{workspaceId}/memberships/{membershipId}` | `members.role.update` or `members.deactivate` | `{expectedVersion, role?, status?: "DEACTIVATED"}`, exactly one of role or status (D46) | 200 (an unchanged role returns 200 without a new version) | 400, 403, 404, 409 `LAST_OWNER`, 409 `VERSION_CONFLICT`, 409 `MEMBERSHIP_DEACTIVATED` (role change on a deactivated member, D46) |
| `listInvitations` | GET `/{workspaceId}/invitations` | `invitations.manage` | `?cursor&limit` | 200 pending list | 403 |
| `createInvitation` | POST `/{workspaceId}/invitations` | `invitations.manage` | `{email, role}` | 201 (replaces an existing pending one) | 400, 403, 409 `ALREADY_MEMBER`, 429 |
| `resendInvitation` | POST `/{workspaceId}/invitations/{invitationId}/resend` | `invitations.manage` | — | 202 | 404, 409 `INVITATION_NOT_PENDING`, 429 |
| `revokeInvitation` | DELETE `/{workspaceId}/invitations/{invitationId}` | `invitations.manage` | — | 204 | 404, 409 `INVITATION_NOT_PENDING` |
| `previewInvitation` | POST `/api/v1/invitations/preview` | Link holder | `{token}` | 200 `{workspaceName, role, invitedByName, email, hasAccount}` | 400 `INVITATION_INVALID`, 403 `INVITATION_EMAIL_MISMATCH` (signed in), 429 |
| `joinInvitation` | POST `/api/v1/invitations/join` | Link holder, no verified account | `{token, name, password}` | 200 `{workspaceId, membershipId}` | 400 `INVITATION_INVALID`, `INVALID_INPUT`, 409 `ACCOUNT_EXISTS`, 429 |
| `acceptInvitation` | POST `/api/v1/invitations/accept` | Signed-in, matching email | `{token}` | 200 `{workspaceId, membershipId}` | 400 `INVITATION_INVALID`, 403 `INVITATION_EMAIL_MISMATCH`, 429 |
| `listTeams` | GET `/{workspaceId}/teams` | `teams.read` | — | 200 teams with members | — |
| `createTeam` | POST `/{workspaceId}/teams` | `teams.manage` | `{name}` | 201 | 400, 409 `DUPLICATE_NAME` |
| `renameTeam` | PATCH `/{workspaceId}/teams/{teamId}` | `teams.manage` | `{name}` | 200 | 400, 404, 409 |
| `deleteTeam` | DELETE `/{workspaceId}/teams/{teamId}` | `teams.manage` | — | 204 | 404 |
| `putTeamMember` | PUT `/{workspaceId}/teams/{teamId}/members/{membershipId}` | `teams.manage` | `{isManager}` | 200 | 400 `NOT_MANAGER_ROLE`, 400 `INACTIVE_MEMBER`, 404 |
| `removeTeamMember` | DELETE `/{workspaceId}/teams/{teamId}/members/{membershipId}` | `teams.manage` | — | 204 | 404 |
| `requestErasure` | POST `/{workspaceId}/erasure` | Owner role | `{password, confirmName}` | 202 `{erasureDueAt}` | 400, 403, 409 `ALREADY_REQUESTED`, 429 |
| `cancelErasure` | DELETE `/{workspaceId}/erasure` | Owner role | — | 204 | 404, 409 `NOT_REQUESTED`, 409 `ERASURE_STARTED` |

The invitation token travels in the URL fragment and is posted in the body, as verification does today. Initial rate limits, accepted with this specification (D30) and tunable from observed traffic: workspace creation 5 per hour per user; invitations 50 per hour per workspace and 50 per hour per inviting user across workspaces (BR-TEN-024); preview and accept 20 per 15 minutes per user; erasure requests 5 per hour per user. `requestErasure` and `cancelErasure` ship in the pre-customer erasure chore, not M03.

## H. Cross-module contracts

| Offered (`tenancy/public.ts`) | Used by | Behaviour |
|---|---|---|
| `resolveActor(userId, workspaceId) → ActorContext` | Request pipeline | Active membership in an `ACTIVE` workspace, else not found. `ActorContext = {workspaceId, membershipId, userId, role}` |
| `can(actor, permission) → boolean` | Pipeline, controllers | Pure function of the role matrix (section I) |
| `visibilityScope(actor)` → `{all: true}` or `{membershipIds}` | CUS, LEA, SAL, ENG, ANL | Owner/Admin: all. Manager: self plus members (any status) of teams where they are manager. Rep: self |
| `assertActiveMember(actor, membershipId, {inScopeOf?})` | CUS, LEA, SAL, ENG | Fails unless active, same workspace, and (if given) inside the actor's scope |
| `describeMembers(actor, ids)` | All | Names and roles; emails only for Owner and Admin |
| `lockCurrency(workspaceId)` | SAL, in its unit of work | Sets `currency_locked_at` if null; idempotent |
| `workspaceSettings(uow, workspaceId)` → `{name, currency, currencyLocked, timezone, defaultPhoneRegion, status}` | ENG, ANL, SAL, CUS | Read-only settings for time zones, money and phone defaults (V-05, D40) |
| `deliveryAddress(uow, membershipId)` | Registered delivery handlers only (ENG reminders) | Email of an Active member, nothing else; unreachable from controllers (V-06, D40) |
| `requestedErasure(workspaceId)`, purge registration, erasure-completion callback | PLT erasure runner | Pre-customer chore. The callback emails the requester through Identity, so Platform never calls Identity (V-07, D40) |

| Used | Purpose |
|---|---|
| IDN `authenticate`, `findUserByEmail`, `describeUsers` | Pipeline, invitations, member lists |
| AUD `append` | Every change (REQ-TEN-014) |
| PLT pool and unit of work (D22), idempotency (W3), delivery (D26) | Transactions, workspace creation, invitation email |

Events: `EVT-tenancy.invitation-issued.v1` from M07 ([event catalog](../../architecture/event-catalog.md#evt-tenancyinvitation-issuedv1)). The delivery handler mints the secret when it sends (D26, D88).

Prohibited: other modules reading Tenancy tables, caching a scope across requests, or taking role or workspace from the client.

## I. Authorization and security

**Permission catalogue (V-08, D40).** Tenancy holds the single role-to-permission table used by `can()`. It contains every permission below and every permission defined in the module specifications (`companies.*`, `contacts.*`, `leads.*`, `pipelines.*`, `deals.*`), with the grants those specifications state. A test fails if any controller uses a permission missing from the table (AC-TEN-057).

**Role matrix** (deny anything not listed; BR-TEN-030):

| Permission | Owner | Admin | Manager | Rep |
|---|---|---|---|---|
| `workspace.settings.read` | ✓ | ✓ | ✓ | ✓ |
| `workspace.settings.update` | ✓ | ✓ | | |
| `workspace.erase` | ✓ | | | |
| `members.read` | ✓ | ✓ | ✓ | ✓ |
| `members.email.read` | ✓ | ✓ | | |
| `members.role.update` | ✓ (any role) | ✓ (between Manager and Rep only; see note) | | |
| `members.deactivate` | ✓ | ✓ (not Owners) | | |
| `invitations.manage` | ✓ (Admin, Manager, Rep) | ✓ (Manager, Rep) | | |
| `teams.read` | ✓ | ✓ | ✓ | ✓ |
| `teams.manage` | ✓ | ✓ | | |
| `audit.read` | ✓ | ✓ | | |

Note on Admin role changes: requirements say only the Owner can appoint an Admin and an Admin cannot modify an Owner's membership. Whether an Admin may change or deactivate **another Admin** is not stated. *Settled by this specification (D30):* no; Admin-to-Admin changes need the Owner role.

**Abuse cases and controls**

| Case | Control | Criterion |
|---|---|---|
| Guess another workspace's ID | Membership check plus RLS; 404 | AC-TEN-020–022 |
| Forwarded or intercepted invitation link | Email match (BR-TEN-016); single use; fragment-only token | AC-TEN-031, 033 |
| Admin escalates to Owner | Role matrix; server-side check | AC-TEN-027 |
| Lock out every Owner | BR-TEN-001 under lock | AC-TEN-028, 029 |
| Mass workspace creation | Rate limit and cap (BR-TEN-022) | AC-TEN-006 |
| Invitation spam | Per-workspace rate limit | AC-TEN-034 |
| Pool connection keeps another tenant's context | Transaction-local setting; pool-reuse test | AC-TEN-023 |
| Another site forges a Tenancy request (CSRF) | CSRF token plus exact Origin on every unsafe operation | AC-TEN-050 |
| Script in a workspace, team or member name (stored XSS) | Rendered as text everywhere; no raw HTML | AC-TEN-051 |

Sensitive data: member emails (restricted), invitation secrets (never stored in plain text, never logged).

## J. UI and UX

| Page or element | Route (proposed) | Who | Notes |
|---|---|---|---|
| Create workspace | `/onboarding` | Verified user | Name, currency (searchable list of allowed codes), timezone (browser default), default phone country (suggested from the browser locale, optional). Submit disabled while pending |
| Workspace switcher | Header | Member | Lists active memberships with role; "Create workspace" |
| Settings → General | `/w/{workspaceId}/settings` | All read; Owner, Admin edit | Currency field disabled with explanation once locked; default phone country editable |
| Settings → Members | `/w/{workspaceId}/settings/members` | All | Table: name, role badge, status, teams; email column for Owner, Admin; role change and deactivate actions with confirmation dialogs |
| Settings → Invitations | Section of Members | Owner, Admin | Pending list with expiry, Resend, Revoke |
| Settings → Teams | `/w/{workspaceId}/settings/teams` | All read; Owner, Admin edit | Team list, member picker (active members), manager toggle shown only for Manager-role members |
| Accept invitation | `/invitations/accept#token` | Invitee | Workspace, inviter and role at once; Accept button when signed in; sign-in link when the address has an account; name and password form when it has none; mismatch message names the invited address only partly (`s***@example.test`) |
| Erase workspace | `/w/{workspaceId}/settings/erase` | Owner | Pre-customer chore |

States: loading skeletons, empty states with the next action (for example "No teams yet. Create one."), error with retry, success toast after server confirmation, 409 conflict messages that reload current data. Destructive actions (deactivate, revoke, delete team, demote) use a confirmation dialog naming the effect. Limits: names 200 code points with counter near the limit; long names truncate with full text in a tooltip and on the detail view. Accessibility and layout follow [UI/UX](../../ui-ux.md). Hidden actions are a convenience; the server enforces section I.

## K. Non-functional

| Item | Proposed target (not measured) |
|---|---|
| Actor resolution plus scope lookup per request | One indexed query each; under 10 ms p95 on the production server |
| Membership list | Cursor pages of 25 (max 100); stable under 50 members per workspace (requirements scale) |
| Isolation | Zero cross-workspace reads or writes under the M03 test suite and the release test suite (release gate) |

## L. Testing

| ID | Level | Covers |
|---|---|---|
| TC-TEN-001 | Unit | Role matrix: every permission × role, including Admin-on-Admin |
| TC-TEN-002 | Unit | Visibility scope for each role, including managers of several teams and deactivated team members |
| TC-TEN-003 | Integration (real PostgreSQL, app role) | Workspace creation atomicity, idempotency, concurrent duplicate keys |
| TC-TEN-004 | Integration | RLS on every Tenancy table: foreign IDs in path and body, direct SQL with app credentials, missing context fails closed, pool reuse |
| TC-TEN-005 | Integration | Last-Owner protection under concurrent demotions and deactivations on separate connections |
| TC-TEN-006 | Integration | Invitation lifecycle: issue, replace, revoke, expire, accept concurrently, email mismatch, reactivation |
| TC-TEN-007 | Integration | Team-manager rule on role change; team deletion leaves memberships |
| TC-TEN-008 | Contract | Every operation in section G validated against the bundle, success and each listed error |
| TC-TEN-009 | Browser (Chromium, 375–1440 px) | Onboarding, switcher data clearing, members, invitations, teams, acceptance |
| TC-TEN-010 | Integration | Audit entry per change, in the same transaction (rollback test) |

Mapping to criteria is in [acceptance-criteria.md](acceptance-criteria.md).

## M. Implementation plan

Matches the M03 and M11 chores in the [roadmap](../../MVP-IMPLEMENTATION-PLAN.md) and [prompt.md](../../prompt.md) (D41).

| Chore | Scope | Prerequisites |
|---|---|---|
| M03-C01 | `workspaces` and `workspace_memberships` schema with currency lock, status and version; PLT idempotency (W3); bootstrap operations; `createWorkspace`, `listMyWorkspaces`, `getWorkspace`, `updateWorkspace`, `getMyMembership`; onboarding, switcher, general settings UI | This spec approved; Platform idempotency section approved |
| M03-C02 | Shared pool and unit of work (D22); transaction-local tenant context; RLS on Tenancy tables; composite FK and pool-reuse tests; Identity moved to the shared pool | D22 accepted; threat model |
| M03-C03 | Request pipeline (D27); role matrix; visibility scope; `listMemberships`, `updateMembership`; Audit append and storage (Audit specification) | Audit specification approved |
| M03-C04 | Teams, team members, invitations (with local post-commit delivery under D26), deactivation, last-Owner protection; members, invitations, teams and acceptance UI | IDN `findUserByEmail`, `describeUsers` |
| M11-C01 (Tenancy), M11-C02 (Platform runner and purgers) | `requestErasure`, `cancelErasure`, erasure runner and ledger, module purgers | All MVP module specifications (each needs a purger) |

Risks: RLS mistakes leak data (mitigated by TC-TEN-004 in every later milestone); bootstrap operations becoming a general bypass (mitigated by one function per operation and review). Rollback: migrations are additive; a failed chore is reverted by a forward migration, never by dropping data.

## N. Readiness

**Ready** (D44, D45). Implementation of M03 may not start until each box is checked.

- [x] This specification approved, including REQ-TEN-003 settings rights, REQ-TEN-011 email visibility, BR-TEN-019 team deletion, the Admin-on-Admin rule and routes (D30)
- [x] D01 (shared schema and RLS), D02 (fixed roles) and D14 (bounded contexts) accepted (D44)
- [x] D22 (shared pool) accepted (D44)
- [x] Threat model for M03 accepted (D32)
- [x] Audit specification approved (D32)
- [x] Platform specification sections 1–6 approved, including idempotency (D32)
- [x] Per-user cap on owned workspaces set (W3): 10 (D45)
- [x] Initial rate-limit values accepted (D30)
- [x] Workflows WF-01, WF-02, WF-16 accepted (D29)
- [x] Domain model, registry and event contracts accepted (Phase 2)
