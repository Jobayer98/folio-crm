# MOD-TEN Tenancy: specification

Status: Approved 2026-12-04 (D30), including every item it proposed; amended 2026-12-04 by D31 and threat-model proposals P-1 to P-3 (D32), by TA-1 (D33), and by TA-4 (D37); corrected 2026-12-05 by D43; audit actions added by D46 (BR-TEN-025); team and invitation actions, the Admin-invitation resend rule and flag clearing on reactivation added by D47. Readiness: **Ready** (section N): D01, D02, D14 and D22 accepted 2026-12-05 (D44); owned-workspace cap set to 10 (D45).
Non-member principals and delegable permissions added 2026-12-20 by D117 (Platform §12).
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
| BR-TEN-022 | Workspace creation needs an `Idempotency-Key`, a per-user creation rate limit, and the per-user cap on Owner memberships: at most 10 workspaces in which the user holds an Owner membership (W3, set by the owner 2026-12-05, D45). Operators can set another cap, and close creation with 403 `REGISTRATION_CLOSED` ([BR-OPS-042](../operator-console/specification.md)) | W3, D45 |
| BR-TEN-023 | A workspace in Erasure requested is reachable only by its Owners, and only to cancel; all other workspace requests return 404 | W10 |
| BR-TEN-024 | Invitations are also limited per inviting user across all workspaces: 50 per hour initially (D32, threat-model P-3) | TM-12 |
| BR-TEN-025 | Audited actions and their change-set allowlist (BR-AUD-002): `workspace.created` {name, currency, timezone, defaultPhoneRegion}; `workspace.updated` {each changed settings field, old and new}; `membership.role-changed` {role, old and new}; `membership.deactivated` {status, old and new}. A request that changes nothing writes no entry. Added by D47: `membership.role-changed` also carries `managerFlagsCleared` (team IDs) when a Manager leaves the role; `invitation.issued` {email, role, replaced}; `invitation.resent` {expiresAt, old and new}; `invitation.revoked` {status, old and new}; `invitation.accepted` {status old and new, membershipId, role, reactivated, managerFlagsCleared when flags were cleared}, with the new or reactivated membership as actor; `team.created` {name}; `team.renamed` {name, old and new}; `team.deleted` {name}; `team.member-added` {membershipId, isManager}; `team.manager-changed` {membershipId, isManager old and new}; `team.member-removed` {membershipId, isManager}. From M23: `workspace.mfa-required-changed` {requireMfa, old and new} | D46, D47 |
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
| | `suspended_at`, `suspension_category`, `suspension_note`, `suspended_by` | timestamptz, text, text, uuid | yes | | All or none; set and cleared by the platform admin (BR-OPS-014, D210) |
| | `reactivated_at` | timestamptz | yes | | End of the last suspension; work due before it is not done late |
| | `require_mfa` | boolean | no | `false` | Members need two-step sign-in (BR-IDN-011). Changing it leaves `version` alone |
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
| `getWorkspaceMfaPolicy` | GET `/{workspaceId}/settings` | `workspace.mfa.manage` | — | 200 `{requireMfa, ownMfa, memberCount, missingCount, missing[]}`, at most 20 names | 403, 404 |
| `setWorkspaceMfaPolicy` | PATCH `/{workspaceId}/settings` | `workspace.mfa.manage` | `{requireMfa}` | 200, the same shape | 400, 403, 404, 409 `OWNER_MFA_NEEDED`, 409 `DEMO_MEMBER` |
| `getMyMembership` | GET `/{workspaceId}/me` | Active member | — | 200 `{membershipId, role, permissions[], billingEnabled, readOnly, modules[], features[]}` (D195, D224). `permissions` leaves out those of a module the workspace does not have | 404 |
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
| `getWorkspaceSuspension` | GET `/{workspaceId}/suspension` | Any member, only while suspended | — | 200 name, since when, own role, names of the Owners, support address; never category or note | 404 |

**While a workspace is suspended** (BR-OPS-014, D210) every other operation answers 403 `WORKSPACE_SUSPENDED`, except these.

| Who | Still open |
|---|---|
| Owner | `getWorkspace`, `getMyMembership`, billing, checkout, portal and invoices, `getFieldDescriptors`, exports, `requestErasure`, `cancelErasure` |
| Everyone | `listMyWorkspaces` (flagged `suspended`), `getWorkspaceSuspension` |

**While a workspace requires two-step sign-in** ([Identity BR-IDN-011](../identity/specification.md#rules)) every operation in it answers 403 `MFA_SETUP_REQUIRED` to a member without it, before the suspension is looked at. `listMyWorkspaces` still lists it.

The invitation token travels in the URL fragment and is posted in the body, as verification does today. Initial rate limits, accepted with this specification (D30) and tunable from observed traffic: workspace creation 5 per hour per user; invitations 50 per hour per workspace and 50 per hour per inviting user across workspaces (BR-TEN-024); preview and accept 20 per 15 minutes per user; erasure requests 5 per hour per user. `requestErasure` and `cancelErasure` ship in the pre-customer erasure chore, not M03.

## H. Cross-module contracts

| Offered (`tenancy/public.ts`) | Used by | Behaviour |
|---|---|---|
| `resolveActor(userId, workspaceId) → ActorContext` | Request pipeline | Active membership in an `ACTIVE` workspace, else not found. `ActorContext = {workspaceId, membershipId, userId, role}` |
| `can(actor, permission) → boolean` | Pipeline, controllers | Pure function of the role matrix (section I) |
| `Principal` (from M12) | Commands a non-member may call | `MEMBER` (= `ActorContext`), `SYSTEM`, `INTEGRATION`, `AUTOMATION` ([Platform §12](../platform/specification.md#12-principal-kinds-b1-req-plt-020)). `can(principal, permission)`: role matrix for members; for `INTEGRATION` and `AUTOMATION`, the permission must be in the ceiling and delegable; `SYSTEM` never goes through `can`. `visibilityScope(principal)` is workspace-wide or none for non-members |
| `principal-resolver` participant kind (from M12) | Implemented by INT and AUT | `resolve` from a verified credential or persisted row, `reconfirm` in every unit of work |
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

**Modules** (D224). Each permission belongs to a module or to the core (settings, members, teams, roles, invitations, audit, export, integrations, billing). A route without a permission of its own module says it with `@PartOf(module)`. The pipeline refuses a closed module before it looks at the role. Roles keep the permissions of a closed module. Custom fields, option sets and tags stay readable without Customization, because records use them.

**Role matrix** (deny anything not listed; BR-TEN-030):

| Permission | Owner | Admin | Manager | Rep |
|---|---|---|---|---|
| `workspace.settings.read` | ✓ | ✓ | ✓ | ✓ |
| `workspace.settings.update` | ✓ | ✓ | | |
| `workspace.erase` | ✓ | | | |
| `workspace.mfa.manage` (from M23, Identity BR-IDN-011) | ✓ | | | |
| `support.access.decide` (Operator console BR-OPS-040) | ✓ | | | |
| `members.read` | ✓ | ✓ | ✓ | ✓ |
| `members.email.read` | ✓ | ✓ | | |
| `members.role.update` | ✓ (any role) | ✓ (between Manager and Rep only; see note) | | |
| `members.deactivate` | ✓ | ✓ (not Owners) | | |
| `invitations.manage` | ✓ (Admin, Manager, Rep) | ✓ (Manager, Rep) | | |
| `teams.read` | ✓ | ✓ | ✓ | ✓ |
| `teams.manage` | ✓ | ✓ | | |
| `audit.read` | ✓ | ✓ | | |
| `integrations.read` (from M13, D119) | ✓ | ✓ | | |
| `integrations.manage` (from M13, D119) | ✓ | ✓ | | |
| `customization.manage` (from M14, Customization BR-CFG-015) | ✓ | ✓ | | |
| `tags.manage` (from M14, Customization BR-CFG-015) | ✓ | ✓ | ✓ | |
| `views.share` (from M14, Customization BR-CFG-015) | ✓ | ✓ | ✓ | |
| `data.import` (from M15, Data transfer BR-DAT-015) | ✓ | ✓ | ✓ | |
| `data.export` (from M15, Data transfer BR-DAT-015) | ✓ | ✓ | ✓ | |
| `products.manage` (from M21, Sales operations BR-SOP-013) | ✓ | ✓ | | |
| `targets.manage` (from M21, Sales operations BR-SOP-013) | ✓ | ✓ | Teams they manage | |
| `consent.write` (from M25, Conversations BR-COM-024): on records they can see | ✓ | ✓ | ✓ | ✓ |
| `segments.read`, `segments.manage` (from M27, Marketing BR-MKT-010) | ✓ | ✓ | ✓ | |
| `meetings.read`, `meetings.write` (from M26, Calendar BR-CAL-009; within BR-CAL-002) | ✓ | ✓ | ✓ | ✓ |
| `booking-pages.manage` (from M26, Calendar BR-CAL-009): own page; a team's page for who leads the team | ✓ | ✓ | ✓ | ✓ own |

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

**Delegable permissions (owner decision, D117).** Only these may appear in the ceiling of an integration or automation principal (Platform §12): `leads.create`, `leads.read`, `leads.update`, `leads.assign`, `contacts.create`, `contacts.read`, `contacts.update`, `companies.create`, `companies.read`, `companies.update`, `deals.create`, `deals.read`, `deals.update`, `activities.log`, `activities.read`, `activities.update`, `tasks.create`, `tasks.read`, `tasks.update`. Every other permission, in this matrix or in a module specification, is not delegable unless its own specification says so. A ceiling is also limited to the creator's own permissions when it is set.

Sensitive data: member emails (restricted), invitation secrets (never stored in plain text, never logged).

## J. UI and UX

| Page or element | Route (proposed) | Who | Notes |
|---|---|---|---|
| Create workspace | `/onboarding` | Verified user | Name, currency (searchable list of allowed codes), timezone (browser default), default phone country (suggested from the browser locale, optional). Submit disabled while pending |
| Workspace switcher | Header | Member | Lists active memberships with role; "Create workspace" |
| Settings → General | `/w/{workspaceId}/settings` | All read; Owner, Admin edit | Currency field disabled with explanation once locked; default phone country editable |
| Settings → General, two-step sign-in | Section of General | Owner | Switch with a confirmation that names how many members it closes the workspace to, and who they are. Off and explained while the Owner has none |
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

Matches the M03 and M11 chores in the [implementation plan](../../implementation-plan.md) (D41).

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

## Post-MVP W1 extensions: proposed (D131, session S4)

Status: **Proposed 2026-12-21 (D131, written under D128). Accepted 2026-12-21 (D150).** Everything above this heading is unchanged. Covers CAP-043 bulk reassignment and CAP-042 departments, custom roles and record sharing ([architecture §6.3](../../architecture/post-mvp-architecture.md#63-extensions-inside-existing-modules)). CAP-042 is kept in W1 as its last item and needs an **independent security review** before it is accepted (D131, architecture §13 question 10).

### In plain terms

When someone leaves, an Owner or Admin moves all their leads, contacts, companies, deals and open tasks to a colleague in one step, and can watch it finish. Larger organizations can group teams into **departments**, define **custom roles** by choosing what each role may do and over whose records, and **share** a single record with a colleague or team who could not otherwise see it. All three change who may see what, so they extend the one scope rule every list and search already uses, and nothing else.

### Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-TEN-016 | Owners and Admins (Managers within their teams) reassign a member's active leads, contacts, companies and deals, and open tasks, to another active member in one resumable job | M16 |
| REQ-TEN-017 | A reassignment job shows progress and final counts, can be cancelled between batches, resumes after a failure, and audits each moved record with the job | M16 |
| REQ-TEN-018 | Owners and Admins group teams into departments with an optional head; a department scope covers records owned by members of its teams | M16 |
| REQ-TEN-019 | Owners and Admins define custom roles by choosing permissions from the catalogue, each with a scope (own, team, department, all); the four built-in roles stay as they are; a custom role never holds Owner-only permissions | M16 |
| REQ-TEN-020 | A member who may edit a record shares it with a member or team for reading or editing, and revokes the share; shares never grant archive, delete, reassign or share | M16 |
| REQ-TEN-021 | `visibilityScope(actor)` returns one scope description covering roles, teams, departments and shares; the query compiler and every `assertVisible` use only it | M16 |

### Stories

| ID | Story | REQs |
|---|---|---|
| US-TEN-011 | As an Owner, I want to hand everything Marcus owned to Hana when he leaves, so that no customer waits | 016, 017 |
| US-TEN-012 | As an Owner of a school with admissions and corporate training, I want each department to see its own pipeline, so that the teams don't step on each other | 018, 021 |
| US-TEN-013 | As an Owner, I want a "Sales assistant" role that can see and edit the team's records but not delete or export, so that I give exactly the access needed | 019 |
| US-TEN-014 | As a rep, I want to share a contact with a colleague for a joint visit, so that they can see the history | 020 |

### Rules

| ID | Rule |
|---|---|
| BR-TEN-031 | **Reassignment scope.** Source: any member, active or not. Target: an active member, different from the source, within the actor's scope, whose role may own each chosen entity. Entities chosen from leads, contacts, companies, deals and open tasks; optionally only open deals. Leads move only while open (`NEW`, `CONTACTED`, `QUALIFIED`): converted and disqualified leads keep their owner (BR-LEA-013, D165). A Manager may reassign only between members of teams they manage |
| BR-TEN-032 | **Reassignment job.** States `QUEUED → RUNNING → COMPLETED`, `RUNNING → CANCELLED` (after the current batch), `RUNNING → FAILED` (resumable to `RUNNING`). Each B2 `reassign` participant moves records in batches of 200 in its own unit of work through its own assign rule, with a cursor stored on the job, so a resume never moves a record twice. One running job per source member |
| BR-TEN-033 | **Reassignment audit.** Each moved record is audited by its owner as `*.reassigned` with the job ID; the job itself as `reassignment.started`, `.completed`, `.cancelled`, `.failed` with counts. Reminders follow the task rules already in Engagement |
| BR-TEN-034 | **Departments.** Name 1–60, unique case-insensitive; contains whole teams, and a team is in at most one department; an optional head who is an active member. Deleting a department is allowed when it has no teams. The head is a label: it grants nothing (`[OPEN]`, D167). For a custom-role grant, `TEAM` scope means records owned by members (any status) of every team the holder belongs to, and `DEPARTMENT` scope the same for every team in the departments of those teams; a holder in teams of two departments gets both. Manager scope is unchanged (teams they manage) (D167) |
| BR-TEN-035 | **Custom roles.** Name 1–40, unique, different from the built-in names. Each grant is a catalogue permission with, where the permission is record-scoped, one scope of `OWN`, `TEAM`, `DEPARTMENT`, `ALL`. Grantable is an allow-list: the record permissions of Customers, Leads, Sales and Engagement, `pipelines.read`, `members.read`, `teams.read`, `workspace.settings.read`, `tags.manage`, `views.share`, `data.import`, `data.export`, `records.share`. Everything else, including `roles.manage`, `members.*` writes, `invitations.manage`, `teams.manage`, `departments.manage`, `workspace.*` writes, `integrations.*`, `audit.read`, `customization.manage` and `workspace.erase`, is never grantable (`[OPEN]` for the owner to widen, D167). Only Owners and Admins create, edit, delete and assign custom roles; an Admin only within their own grants; nobody changes their own role. A grant is never wider than the person assigning the role holds. Grants are read in the request's transaction, never cached. Built-in roles are not editable. A member has exactly one role, built-in or custom. Custom roles cannot be invited into directly. Custom roles per workspace `[OPEN]`, shipped as `CUSTOM_ROLES_MAX`, default 20 (409 `ROLE_LIMIT`, D169). Scopes rank `OWN` < `TEAM` < `DEPARTMENT` < `ALL` for the ceiling; a holder whose teams have no department reaches as `TEAM` (D169) |
| BR-TEN-036 | **Changing or deleting a custom role** takes effect on the next request of every holder. A role an active member holds cannot be deleted: 409 `ROLE_IN_USE` with the holder count. Deactivated holders move to Rep when it is deleted, listed in the audit entry (D169) |
| BR-TEN-037 | **Shares** (D131, D167; semantics `[OPEN]` for the owner's confirmation, see N). Grantee: an active member or a team; access `READ` or `EDIT`. Creating a share needs `records.share` and an edit right on the record (through the role, not a share), at most at the sharer's own access; `records.share` holders may revoke others' shares on records they can edit. A share exposes the record's own fields and its own activities and tasks (BR-ENG-013), never related records. A share never grants archive, restore, delete, reassign, convert, merge or re-share. Shares on leads, contacts, companies and deals only; at most 50 per record. A share ends when revoked; when the record is archived, merged, converted or purged; when the record changes owner (single or bulk reassignment); when the grantee or the sharer is deactivated; or when the grantee team is deleted. Creating a share locks the record row (`FOR SHARE`) in the same unit of work. Built as D170: converted leads count as closed (409 `RECORD_CLOSED`); a restore does not revive a share |
| BR-TEN-038 | **Scope description** (D167). Tenancy alone computes it. `recordScope(actor, permission)` gives, for the permission the operation needs (such as `deals.read`, `contacts.update` or `companies.reassign`; D168), all, none (the role lacks that permission) or a set of owners plus, from M16-C05, the actor's shares. Every list, get, count, search, report, export, timeline, import match and `assertVisible` builds its condition from it through Tenancy's one compiler. Commands shares may not perform use the role-only scope, and return 403 on a record the actor can open (D170). Reports, the dashboard, conversion, import matching and merges stay role-only, so shares never change a figure (D170). `memberScope(actor, permission)` gives the members an actor may assign, target or report on; shares never widen it. No module compares role names or builds an owner condition itself (`pnpm architecture:check`). Combined reads (search, dashboard, timeline, summaries) apply each entity's own scope. Long jobs re-resolve the actor and scope in every batch or page |
| BR-TEN-039 | **New permissions** (catalogue additions, none delegable): `members.reassign` (Owner, Admin, Manager for their teams), `departments.manage` (Owner, Admin), `roles.manage` (Owner, Admin within BR-TEN-035), `records.share` (Owner, Admin, Manager; grantable to custom roles) |

Audited actions: those of BR-TEN-033; `department.created`, `.updated`, `.deleted`; `role.created`, `.updated`, `.deleted`, `member.role-changed` (existing, now with custom roles); `record.shared`, `record.unshared` (entity, record ID, grantee, access).

### Database

| Table | Columns (all with `workspace_id`, composite keys, RLS) |
|---|---|
| `reassignment_jobs` | `id`, `source_membership_id`, `target_membership_id`, `entities` (text[]), `open_only`, `status`, `cursors` (jsonb per participant), `preview_counts`, `moved_counts`, `skipped_counts` (jsonb), `failure_code`, `created_by_membership_id`, `created_at`, `updated_at`, `finished_at`, `version`; one `QUEUED` or `RUNNING` job per source (partial unique index) (D165) |
| `departments` | `id`, `name`, `head_membership_id` (nullable, composite FK to memberships), `created_at`, `updated_at`, `version`; `teams.department_id` added (nullable, composite FK) |
| `custom_roles` | `id`, `name`, `description` (≤ 200), `created_by_membership_id`, `created_at`, `updated_at`, `version`; `memberships.custom_role_id` added (nullable, composite FK, set exactly when `role = 'CUSTOM'`; the role check widened; invitations keep built-in roles only) |
| `custom_role_grants` | PK `(workspace_id, role_id, permission)`, `scope` (nullable for non-record permissions); FK to the role `ON DELETE CASCADE` |
| `record_shares` | `id`, `entity`, `record_id`, `grantee_membership_id` or `grantee_team_id` (exactly one, composite FKs; team `ON DELETE CASCADE`), `access`, `created_by_membership_id`, `created_at`; unique `(workspace_id, entity, record_id, grantee…)`; index `(workspace_id, grantee_membership_id, entity)` and `(workspace_id, grantee_team_id, entity)` |

`record_id` has no foreign key (polymorphic, like the audit target); each owner calls Tenancy's `recordShareEnded` when it archives, merges, converts, purges or reassigns a record, which deletes its shares (D167).

### API

| Operation ID | Method and path | Permission | Notes |
|---|---|---|---|
| `previewReassignment` | POST `/{workspaceId}/reassignments/preview` | `members.reassign` | Counts per entity, no change |
| `createReassignment`, `getReassignment`, `listReassignments`, `cancelReassignment`, `resumeReassignment` | `/{workspaceId}/reassignments…` | `members.reassign` | 202 job; 400 `TARGET_NOT_ALLOWED`; 409 `JOB_RUNNING`, `VERSION_CONFLICT`, `INVALID_TRANSITION`. Resume added by D165 |
| `listDepartments`, `createDepartment`, `updateDepartment`, `deleteDepartment` | `/{workspaceId}/departments…` | read: any member; write: `departments.manage` | 409 `DEPARTMENT_HAS_TEAMS` |
| `listRoles`, `getRole`, `createRole`, `updateRole`, `deleteRole` | `/{workspaceId}/roles…` | read: `members.read`; write: `roles.manage` | 400 `GRANT_NOT_ALLOWED` naming the permission; 409 `ROLE_IN_USE` |
| `updateMemberRole` (existing) | | | Accepts `{role: "CUSTOM", customRoleId}` |
| `listRecordShares`, `shareRecord`, `revokeRecordShare` | `/{workspaceId}/shares/{entity}/{recordId}…` (D170) | Edit right on the record; `records.share` to revoke others' | 409 `SHARE_LIMIT` |

### Cross-module contracts

| Contract | Kind | Notes |
|---|---|---|
| B2 kind `reassign` (defined here): `allowed(actor)`, `count(uow, actor, from, options)`, `reassign(uow, actor, from, to, options, cursor, limit) → {moved, skipped, next}` (D165) | Registered by CUS, LEA, SAL, ENG | Each uses its own assign rule and audit |
| Tenancy public `recordShareEnded(uow, entity, ids)` | Called by CUS, LEA, SAL in their archive, merge, convert, purge and reassign units of work | Ends the records' shares (owners call down into Tenancy) |
| `recordScope(actor, permission)`, `memberScope(actor, permission)` and the scope compiler (replace `visibilityScope`, BR-TEN-038) | CUS, LEA, SAL, ENG, ANL, CFG, DAT, COM, FIL | Ship in M16-C03 with departments, before custom roles |

### Security

**Threats** (threat-model section 3k on acceptance):

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-113 | E | An Admin creates or assigns a custom role stronger than their own, or holds Owner-only permissions through it | BR-TEN-035: allow-list, ceiling at create, update and assignment, no self-change, Owner/Admin only | AC-TEN-064, AC-TEN-072 | Medium until M16-C04 is verified |
| TM-114 | I | A share, department or custom scope leaks records through lists, search, reports, exports or timelines | One scope description per entity and access, one compiler, no role-name branches (BR-TEN-038); permission tests per operation and entity; independent review (D167) | AC-TEN-067, AC-TEN-068, AC-TEN-073 | Low: verified by TC-TEN-014 (D170) |
| TM-198 | I | A share outlives the reason for it (reassignment, sharer leaving) or revives on restore | BR-TEN-037 end conditions; record lock on share | AC-TEN-067 | Low |
| TM-199 | I | A combined read (search, dashboard, timeline) returns an entity whose read permission the role lacks | Per-entity scope "none" (BR-TEN-038) | AC-TEN-073 | Low |
| TM-115 | E | A share is used to archive, reassign or re-share | Shares carry only read and edit; those commands check the role, not the share | AC-TEN-066 | Low |
| TM-116 | T | Bulk reassignment moves records outside the actor's scope or to an ineligible member | Target and records checked per batch against the actor's scope | AC-TEN-058 | Low |
| TM-117 | D | A reassignment of a large book blocks other work | Batches of 200 on their own queue; one job per source member | AC-TEN-060 | Low |

### UI and UX

Mockups: [settings-reassign.html](../../../design/mockups/settings-reassign.html) (reassignment), [settings-roles.html](../../../design/mockups/settings-roles.html) (custom roles, existing), [settings-departments.html](../../../design/mockups/settings-departments.html), and the **Share** dialog on [contact-merge.html](../../../design/mockups/contact-merge.html).

| View | Where | Content |
|---|---|---|
| Reassign records | Settings → Members, member menu "Reassign records", and offered after deactivation | From, to (eligible members only), what to move with counts from the preview, open-only option; then progress per entity and the result |
| Departments | Settings → Teams, a "Departments" section | Departments with head and teams; add, rename, move teams |
| Roles | Settings → Roles & permissions | Built-in roles read-only; custom roles with grants per area and scope; people per role; compare |
| Share | Record page, "Share" in the header menu | Current shares with access and who shared; add member or team; access; revoke |

### Tests

| ID | Level | Covers |
|---|---|---|
| TC-TEN-011 | Integration | Reassignment: eligibility, scope, participants, batches, cancel, resume, audit, concurrency |
| TC-TEN-012 | Integration | Departments: membership of teams, head, scope compilation |
| TC-TEN-013 | Integration | Custom roles: grants, non-grantable permissions, Admin ceiling, in-use deletion, effect on next request |
| TC-TEN-014 | Integration | Shares and the scope description: every list, search, report, export, timeline and `assertVisible` per entity, with and without shares, departments and custom scopes |
| TC-TEN-015 | Browser | Reassignment, departments, roles and share dialog; states; 390 and 1440 px; keyboard |

Criteria: AC-TEN-058 to AC-TEN-071 in [acceptance criteria](acceptance-criteria.md#post-mvp-w1-extensions-proposed-d131).

### Plan (milestone M16; chores in the [roadmap](../../implementation-plan.md#m16--merge-reassignment-and-organization))

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M16-C01 | Bulk reassignment with participants in Customers, Leads, Sales and Engagement; UI | AC-TEN-058–062, 071 | M15 done, M12-C02 |
| M16-C03 | Departments; `recordScope`, `memberScope` and the one compiler in every module; role-name branches removed; export per-page re-resolve | AC-TEN-074, 075 | M16-C02; independent security review of CAP-042 (done, D167) |
| M16-C04 | Custom roles with team and department scopes | AC-TEN-063–065, 069, 072, 073 | M16-C03 |
| M16-C05 | Record sharing | AC-TEN-066–068, 070 | M16-C04; share semantics confirmed |

### Readiness

**Proposed.** M16-C01 is ready once accepted and M15 is done. The independent security review of CAP-042 is done; its findings are in BR-TEN-034 to 038 (D167). M16-C05 also needs the owner's confirmation of the share semantics.

`[OPEN]`: share semantics (BR-TEN-037: read or edit, who may share, team grantees, what a share exposes, reassignment ending shares); the grantable allow-list (BR-TEN-035); the department head granting nothing (BR-TEN-034); custom roles per workspace (proposed 20).
