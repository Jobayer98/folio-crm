# Workspace lifecycle workflows

Status: Accepted 2026-12-04 (design program Phase 3, D29); WF-02 retry behaviour corrected 2026-12-05 (D47). Items marked open are settled in the module specifications.
Purpose: end-to-end behaviour for setting up a workspace, bringing people in, handling departures and erasing a workspace.
Depends on: [workflows index](README.md) (template, gate decisions W1–W11), [domain model](../architecture/domain-model.md), [module registry](../architecture/module-registry.md), [event catalog](../architecture/event-catalog.md), [requirements](../requirements.md) R01–R03, R14, decisions D02, D24–D27.
Authoritative for: workflows WF-01, WF-02, WF-16 and WF-17. Module specifications turn each step into requirements and acceptance criteria (`AC-*`) and may not contradict these flows.

## In plain terms

- **Start:** a person signs up, confirms their email and creates a workspace. They become its Owner in the same step, so a workspace can never exist without one.
- **Invite:** an Owner or Admin invites colleagues by email with a role. The colleague signs in with that same email address and accepts once.
- **Leave:** when someone leaves, their access stops at once, but everything they owned stays. Managers or admins then hand their records and tasks to someone else.
- **Erase:** an Owner can have the whole workspace permanently erased, after confirmation and a waiting period. This is the only permanent delete in Folio (D25).

Decisions these flows need are marked **W1–W11** and listed in the [index](README.md#decisions-needed-at-the-phase-3-gate).

---

## WF-01 · Registration and workspace onboarding

| | |
|---|---|
| Brief workflow | 1 |
| Release | MVP. Registration built (M02); workspace creation M03 |
| Actors | Visitor, then verified user (P-01) |
| Trigger | A verified user with no active membership signs in, or a user chooses "Create workspace" from the workspace switcher |
| Preconditions | Verified user with a valid session |
| Modules | IDN (session), TEN (workspace, membership), AUD (audit), PLT (idempotency, W3) |
| Authorization | Any verified user may create a workspace, subject to the creation limits in W3. Workspace creation is a bootstrap operation outside RLS, with explicit identity checks ([domain model §7](../architecture/domain-model.md#7-tenant-boundary)) |
| Transactions | One: workspace, Owner membership, audit entry, idempotency record |
| Events | None (D28) |
| Audit | `workspace.created` with name, currency and timezone; actor = the new Owner membership |
| Retry | Same `Idempotency-Key` returns the same workspace (W3) |

**Happy path**

1. The user registers, verifies their email and signs in ([R01](../requirements.md), built).
2. With no memberships, the web app shows "Create your workspace". It asks for a name, a currency (W2) and a timezone (suggested from the browser, editable).
3. On submit, the client sends a create request with a fresh idempotency key and disables the button.
4. Tenancy validates the input, checks the user's creation limits (W3), then creates the workspace and an Active membership with the Owner role, writes the audit entry and stores the idempotency result, all in one transaction.
5. After a first workspace, the web app offers three optional steps, each skippable: create a pipeline from the template, invite colleagues, add one lead (D99). Each is the ordinary create request. The client then switches to the new workspace. The board is empty and offers "Create your pipeline" with a suggested stage template the user can edit before saving (W1). The template only pre-fills the normal create form; the server receives an ordinary pipeline create request (WF-12 prerequisites).
6. The next step suggests inviting colleagues (WF-02).

**Switching workspaces.** The switcher lists the user's active memberships. Choosing one changes the workspace in the URL. The client cancels in-flight requests and clears every workspace-scoped cache before loading ([ui-design](../ui-ux.md#api-integration)). Every request re-checks the membership; a stale tab for a workspace the user has left gets 404 and returns to the switcher.

**Alternatives and failures**

| Case | Behaviour | User sees |
|---|---|---|
| Invalid name, currency or timezone | 400 with field errors; nothing created | Inline field errors; input kept |
| Double submit or network retry with the same key | Original workspace returned; no second workspace | One workspace |
| Same key with different input | 409 idempotency conflict | "This request was already used. Refresh and try again." |
| Creation limit reached (W3) | 429 with `Retry-After`, or 403 for a hard cap | Explanation and when to retry |
| Database unavailable | 503; transaction rolled back | Retry option |
| User has memberships already | Not routed to onboarding; switcher instead | Workspace list |

**Acceptance criteria**

- **WF-01.AC1** Given a verified user with no memberships, when they create a workspace with valid input, then exactly one workspace and one Active Owner membership exist, an audit entry records it, and the user lands in that workspace.
- **WF-01.AC2** Given a create request that fails after the workspace insert, when the transaction ends, then no workspace, membership, audit or idempotency row remains.
- **WF-01.AC3** Given two identical create requests with the same idempotency key, sent concurrently, when both finish, then one workspace exists and both responses carry its ID.
- **WF-01.AC4** Given a user with memberships in workspaces A and B, when they switch from A to B, then no data from A is shown or requested after the switch, and a request to A from a stale tab still succeeds only while their A membership is active.
- **WF-01.AC5** Given an unverified user, when they try to create a workspace, then the request fails with 401 and nothing is created.

**Open for the Tenancy specification:** allowed workspace name length and characters (default rules in [validation](../validation-standards.md)); whether the Owner may rename the workspace or change its timezone later (currency is fixed after the first deal, BR-TEN-005).

---

## WF-02 · Staff invitation and permission assignment

| | |
|---|---|
| Brief workflow | 2 |
| Release | MVP (M03; real email M07) |
| Actors | Inviter: Owner or Admin (P-01, P-04). Invitee: anyone with an email address |
| Trigger | Inviter submits an email address and role; invitee opens the link |
| Preconditions | Inviter has an Active membership with permission to invite |
| Modules | TEN (invitation, membership, teams), IDN (user lookup, sign-in), AUD, PLT (delivery) |
| Authorization | Owner and Admin may invite. Invitations grant Admin, Manager or Rep, never Owner (W4). Only the Owner role may invite or promote someone as Admin (BR-TEN-004). Accepting requires a signed-in user whose verified email matches the invitation (W4). An invitee with no verified account may create it from the link and join at once (D101) |
| Transactions | Issue: invitation row + audit. Delivery: separate, after commit (D26). Accept: consume invitation + create or reactivate membership + audit |
| Events | `EVT-tenancy.invitation-issued.v1` from M07; before M07 a post-commit local send ([event catalog](../architecture/event-catalog.md#evt-tenancyinvitation-issuedv1)) |
| Audit | `invitation.issued`, `invitation.resent`, `invitation.revoked`, `invitation.accepted`, `membership.role-changed` |
| Retry | Delivery retries per the event catalog. Accept is single-use; a repeated accept after success returns the invalid-link error (AC-TEN-033, D47) |

```mermaid
sequenceDiagram
  actor Inviter
  participant TEN as Tenancy
  participant PLT as Delivery
  actor Invitee
  participant IDN as Identity
  Inviter->>TEN: invite(email, role)
  TEN->>TEN: check permission, no active membership for email, upsert pending invitation, audit (one transaction)
  TEN-->>Inviter: 201 invitation pending
  TEN->>PLT: after commit: deliver(invitationId)
  PLT->>TEN: mint secret, store hash (D26)
  PLT-->>Invitee: email with link (secret in URL fragment)
  Invitee->>IDN: sign in or register with the invited email
  Invitee->>TEN: accept(secret)
  TEN->>TEN: lock invitation, check pending + not expired + email matches, create or reactivate membership, mark accepted, audit
  TEN-->>Invitee: 200, enter workspace
```

**Happy path**

1. The inviter opens Settings → Members, enters an email and a role.
2. Tenancy normalizes the email and checks the inviter's permission and the role rule. If the address already has an Active membership here, it stops with 409. If a Pending invitation exists for that address, it is replaced: the earlier link stops working (W4).
3. Tenancy saves the invitation (Pending, expires in 7 days) and the audit entry, then delivery sends the email (D26).
4. The invitee opens the link and sees the invitation. With an account they sign in; without one they set a name and password there (D101).
5. On "Accept invitation" or "Create account and join", Tenancy consumes the invitation and creates an Active membership with the invited role. If the address belongs to a Deactivated membership, that membership is reactivated with the new role instead (W5).
6. The member lands in the workspace with their role's view.

**Changing a member's role.** Owner and Admin change roles in Settings → Members within BR-TEN-004. Promoting to Owner is done only by an Owner, on an existing member. Demoting the last Active Owner fails. Removing the Manager role removes that member's team-manager flags in the same transaction (W6).

**Teams.** Owner and Admin create and rename teams, add or remove Active members, and set the team-manager flag on members with the Manager role (W6). Changes take effect on the next request; there is no cached visibility.

**Alternatives and failures**

| Case | Behaviour | User sees |
|---|---|---|
| Inviter is a Manager or Rep | 403 | Invite action not shown |
| Admin invites as Admin, or anyone invites as Owner | 403 / 400 | Role not offered |
| Address already an Active member | 409 | "Already a member" |
| Signed in with a different email | 403; invitation stays Pending | "This invitation is for another email address. Sign in with that address." |
| Link expired, revoked, replaced or already used | 400 generic invalid-link error | "This invitation is no longer valid. Ask for a new one." |
| Two accept requests at once | One succeeds; the other returns the invalid-link error (D47) | One membership |
| Invitation revoked (W4) | Pending → Revoked; link stops working | Removed from the pending list |
| Email delivery fails | Retried; inviter can resend | Pending invitation with "Resend" |
| Invitee's account does not exist yet | Name and password on the invitation page create a verified account and the membership (D101) | Join form with the invited email filled in |

**Acceptance criteria**

- **WF-02.AC1** Given an Admin, when they invite an address as Rep, then one Pending invitation exists, an audit entry is written, and the link reaches the local mail catcher.
- **WF-02.AC2** Given an Admin, when they invite as Admin or Owner, then the request is rejected and no invitation exists.
- **WF-02.AC3** Given a Pending invitation for `a@example.test`, when a user verified as `b@example.test` accepts it, then the request fails and no membership is created.
- **WF-02.AC4** Given a Pending invitation, when the matching user accepts it twice concurrently, then exactly one Active membership exists.
- **WF-02.AC5** Given a resent invitation, when the first link is used, then it is rejected and the second link works.
- **WF-02.AC6** Given no secret in any event, outbox row, queue entry or log line, when an invitation is delivered, then a search of those stores for the link secret finds nothing (D26).
- **WF-02.AC7** Given the last Active Owner, when anyone tries to change their role or deactivate them, then the change is rejected.

---

## WF-16 · Staff departure and record reassignment

| | |
|---|---|
| Brief workflow | 16 |
| Release | MVP: deactivation and per-record reassignment (M03, M04). Bulk reassignment Post-MVP W1 (W7) |
| Actors | Owner or Admin deactivates. Manager, Owner or Admin reassigns within scope |
| Trigger | A person leaves or changes job |
| Preconditions | Departing member is Active and not the last Active Owner |
| Modules | TEN (membership), CUS, LEA, SAL, ENG (records and tasks), AUD |
| Authorization | Owner and Admin deactivate (Admins cannot deactivate an Owner). Reassignment follows the visibility and editing rules ([domain model §4](../architecture/domain-model.md#4-ownership-and-visibility)) |
| Transactions | Deactivation: membership status + audit. Each reassignment: one record + audit |
| Events | None in the MVP (`tenancy.membership-deactivated` is a candidate, D28) |
| Audit | `membership.deactivated`; `<record>.reassigned` per record |
| Retry | Deactivation is idempotent (already Deactivated → no change) |

**Happy path**

1. An Owner or Admin opens the member and chooses Deactivate, confirming in a dialog that names what the member owns (counts by record type, visible to the actor).
2. Tenancy sets the membership to Deactivated and writes the audit entry. From the next request, the person cannot open this workspace. Their user account, and memberships in other workspaces, are unaffected.
3. Records stay owned by the Deactivated membership. The member stays in their teams, so their managers keep seeing those records until reassignment (W7).
4. Owners, Admins and the relevant managers filter lists by owner (the basic owner filter in M04, nested filters M08) and reassign records one at a time to an Active member within their scope.
5. Open tasks assigned to the departed member show "Assignee inactive". Their reminders are not sent: delivery skips them and marks them Cancelled with reason `assignee_inactive` (W7). A manager reassigns the task, which schedules fresh reminders.

**Alternatives and failures**

| Case | Behaviour | User sees |
|---|---|---|
| Deactivating the last Active Owner | 409 | "A workspace needs at least one active Owner" |
| Admin deactivating an Owner | 403 | Action not shown |
| Reassigning to a Deactivated member | 400 (BR-TEN-011) | Inactive members not offered |
| Departed member signs in | Workspace not listed; direct URL returns 404 | Their other workspaces only |
| Member is later re-invited | Original membership reactivated with the new role (W5); still owns what was not reassigned | Their old records reappear |

**Acceptance criteria**

- **WF-16.AC1** Given a Rep owning leads and tasks, when an Admin deactivates them, then the Rep's next request to the workspace fails, and every record they owned still exists with the same owner.
- **WF-16.AC2** Given a Deactivated assignee with a pending reminder, when the reminder falls due, then no email is sent and the reminder is Cancelled with reason `assignee_inactive`.
- **WF-16.AC3** Given a Manager of the departed Rep's team, when they open the team's lead list filtered by that Rep, then they see those leads and can reassign each to an Active member of their scope.
- **WF-16.AC4** Given a Manager outside the departed Rep's teams, when they request those records, then they receive 404.

---

## WF-17 · Workspace suspension and erasure

| | |
|---|---|
| Brief workflow | 17 |
| Release | Erasure: required before onboarding real customers (D24 G3, D25); needs a roadmap chore (Phase 7). Suspension: Post-MVP with the operator console (CAP-037, G4), not designed here |
| Actors | Owner (requests, can cancel); Platform erasure runner (system) |
| Trigger | Owner chooses "Erase workspace" in Settings |
| Preconditions | Active Owner membership; recent password re-entry (W10) |
| Modules | TEN (lifecycle, orchestration request), every owning module (purge capability), PLT (erasure runner, ledger, delivery), IDN (re-authentication) |
| Authorization | Owner role only (W10). The runner uses a dedicated erasure database role with DELETE on tenant tables, scoped by the workspace's RLS context |
| Transactions | Request: workspace state + audit. Execution: one transaction per module purge, in reverse layer order, each idempotent; ledger entry last |
| Events | `tenancy.workspace-erasure-requested` becomes an approved event when this chore is designed (D28) |
| Audit | `workspace.erasure-requested`, `workspace.erasure-cancelled` in the workspace's own audit (erased with it). The ledger keeps workspace ID and times only |
| Retry | Each purge step can be repeated safely; the runner resumes from the first unfinished module |

```mermaid
sequenceDiagram
  actor Owner
  participant TEN as Tenancy
  participant RUN as Erasure runner (PLT)
  participant MODS as Module purgers
  Owner->>TEN: request erasure (password, typed name)
  TEN->>TEN: state Erasure requested, block member access, audit
  TEN-->>Owner: confirmation email; erasure scheduled after waiting period
  alt Owner cancels during waiting period
    Owner->>TEN: cancel
    TEN->>TEN: state Active, audit
  else waiting period ends
    RUN->>MODS: purge(workspaceId) in reverse layer order: ANL → ENG → LEA → SAL → CUS → AUD → TEN
    MODS-->>RUN: done (each idempotent)
    RUN->>RUN: write erasure ledger entry
    RUN-->>Owner: completion email to the Owner's user address
  end
```

**Happy path**

1. The Owner opens Settings → Erase workspace. The page offers a data export first (CAP-032), and states what is erased, the waiting period, and that backups age out within 30 days.
2. The Owner re-enters their password and types the workspace name. Tenancy sets the workspace to Erasure requested and writes the audit entry. Every member, including the Owner, loses normal access. The Owner sees only a "Cancel erasure" page.
3. When the waiting period ends, the erasure runner calls each module's purge capability in reverse layer order. Modules register purgers with Platform, so Platform calls downward-registered ports rather than importing modules (D27).
4. After the last purge, the runner records the workspace ID and completion time in the erasure ledger and emails the requesting Owner's user address.
5. After any backup restore, the restore procedure re-applies every ledger entry before the system is reopened (D25).

**Alternatives and failures**

| Case | Behaviour | User sees |
|---|---|---|
| Non-Owner requests | 403 | Action not shown |
| Wrong password or name | 400; nothing changes | Field error |
| Owner cancels in time | Back to Active; audit | Normal access restored |
| A purge step fails | Runner retries with backoff; later steps wait; operator alerted after the retry limit | Nothing further (workspace already inaccessible) |
| Restore from an older backup | Ledger re-applied before reopening | — |

**Acceptance criteria**

- **WF-17.AC1** Given an erasure that completed, when the database is queried with the migration role, then no row carries that workspace ID in any tenant table, and the ledger holds one entry for it.
- **WF-17.AC2** Given an erasure interrupted after some modules purged, when the runner restarts, then it finishes the remaining modules without error.
- **WF-17.AC3** Given a backup taken before an erasure, when it is restored by the documented procedure, then the erased workspace is absent before the system accepts requests.
- **WF-17.AC4** Given a workspace in Erasure requested, when any member requests its data, then the response is 404, except the Owner's cancel page.

**Open (W10):** waiting-period length, whether export is mandatory or offered, and the legal wording. These depend on the jurisdiction answer.
