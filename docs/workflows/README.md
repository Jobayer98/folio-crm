# Business workflows

Status: Accepted 2026-12-04 (design program Phase 3, D29). Items marked open are settled in the module specifications.
Purpose: index of the end-to-end workflows that cross modules, the template they follow, and the decisions they need.
Depends on: [domain model](../architecture/domain-model.md), [module registry](../architecture/module-registry.md), [event catalog](../architecture/event-catalog.md), [glossary](../product/glossary.md), [scope](../product/scope.md).
Authoritative for: workflow IDs (`WF-nn`), workflow-level acceptance criteria (`WF-nn.ACn`) and the Phase 3 gate decisions W1–W11. Module specifications turn each workflow step into `REQ-*` and `AC-*` and cite the workflow they implement.

## In plain terms

These documents describe what happens from start to finish when someone does something that touches several parts of Folio: who does it, what is checked, what is saved together, what can go wrong and what the user sees. They cover all 17 workflows the design brief listed. Two are Post-MVP and are described at charter depth only.

Writing them out exposed eleven questions the requirements never answered. Each has a recommendation below. The owner's answers unblock the module specifications, starting with Tenancy for M03.

## Index

| ID | Workflow (brief number) | Document | Release |
|---|---|---|---|
| WF-01 | Registration and workspace onboarding (1) | [workspace lifecycle](workspace-lifecycle.md#wf-01--registration-and-workspace-onboarding) | MVP (M02–M03) |
| WF-02 | Staff invitation and permission assignment (2) | [workspace lifecycle](workspace-lifecycle.md#wf-02--staff-invitation-and-permission-assignment) | MVP (M03, M07) |
| WF-03 | Manual lead creation (3) | [lead lifecycle](lead-lifecycle.md#wf-03--manual-lead-creation) | MVP (M04) |
| WF-04 | Third-party lead ingestion (4) | [lead lifecycle](lead-lifecycle.md#wf-04--third-party-lead-ingestion-post-mvp-charter) | Post-MVP W3, charter |
| WF-05 | Lead and contact deduplication (5) | [lead lifecycle](lead-lifecycle.md#wf-05--duplicate-detection-leads-and-contacts) | MVP (M04) |
| WF-06 | Lead assignment (6) | [lead lifecycle](lead-lifecycle.md#wf-06--lead-assignment) | MVP (M04) |
| WF-07 | Customer communication (7) | [engagement lifecycle](engagement-lifecycle.md#wf-07--customer-communication-mvp-logged-interactions); [communication lifecycle](communication-lifecycle.md) for Post-MVP | MVP logged; Post-MVP W2 charter |
| WF-08 | Follow-up activity and task creation (8) | [engagement lifecycle](engagement-lifecycle.md#wf-08--follow-up-task-and-reminder) | MVP (M06–M07) |
| WF-09 | Lead qualification (9) | [lead lifecycle](lead-lifecycle.md#wf-09--lead-qualification) | MVP (M04) |
| WF-10 | Lead conversion (10) | [lead lifecycle](lead-lifecycle.md#wf-10--lead-conversion) | MVP (M05) |
| WF-11 | Contact and company association (11) | [lead lifecycle](lead-lifecycle.md#wf-11--contact-and-company-association) | MVP (M04) |
| WF-12 | Deal creation (12) | [sales lifecycle](sales-lifecycle.md#wf-12--deal-creation) | MVP (M05) |
| WF-13 | Pipeline stage progression (13) | [sales lifecycle](sales-lifecycle.md#wf-13--pipeline-stage-progression) | MVP (M05) |
| WF-14 | Deal won or lost (14) | [sales lifecycle](sales-lifecycle.md#wf-14--deal-won-or-lost-and-reopening) | MVP (M05, M07) |
| WF-15 | Customer history and reporting (15) | [sales lifecycle](sales-lifecycle.md#wf-15--customer-history-and-reporting) | MVP (M06, M08) |
| WF-16 | Staff departure and record reassignment (16) | [workspace lifecycle](workspace-lifecycle.md#wf-16--staff-departure-and-record-reassignment) | MVP (manual); bulk Post-MVP W1 |
| WF-17 | Workspace suspension and erasure (17) | [workspace lifecycle](workspace-lifecycle.md#wf-17--workspace-suspension-and-erasure) | Erasure before real customers; suspension Post-MVP |

## Template

Every MVP workflow states: brief number, release, actors, trigger, preconditions, participating modules, authorization, transaction boundaries, events, audit, retry; then the happy path, a sequence diagram where several modules interact, alternatives and failures with what the user sees, Given/When/Then acceptance criteria, and items left open for a module specification. State transitions refer to the [domain model lifecycles](../architecture/domain-model.md#3-lifecycles) instead of repeating them.

## Decisions needed at the Phase 3 gate

All eleven were accepted as recommended on 2026-12-04 (D29). W3's ownership cap was set to 10 on 2026-12-05 (D45); W10's waiting period is still to be set.

| # | Question | Recommendation (accepted) | Alternatives and why not |
|---|---|---|---|
| W1 | Does a new workspace get a default pipeline? | No server-created pipeline. The empty board offers an editable stage template that pre-fills the normal create form. Template stage names are set in the Sales specification | Creating it inside workspace creation would make Tenancy call Sales, breaking the accepted layer order (D27). Creating it by event adds an event and a brief empty board for little gain |
| W2 | Which currencies can a workspace use? | ISO 4217 currencies with exactly two minor units | Money is stored with two decimals (`numeric(18,2)`). Zero-decimal currencies (such as JPY) would display false decimals; three-decimal ones (such as KWD) cannot be stored exactly |
| W3 | How is workspace creation protected against double submits and abuse? | Required `Idempotency-Key` on creation, which moves the `idempotency_keys` table from M05 to M03. A per-user creation rate limit, and a cap on workspaces one user can own (value chosen by the owner) | UI-only protection leaves duplicate workspaces that can then only be removed by erasure |
| W4 | Invitation rules | Invitations grant Admin, Manager or Rep, never Owner; Owner is granted by promoting an existing member. Accepting requires a signed-in user whose verified email matches. One pending invitation per address per workspace (resending replaces it). Owners and Admins can revoke a pending invitation | Allowing Owner invitations risks handing a workspace to a mistyped address. Accepting with any account lets a forwarded link admit the wrong person. Revocation is not in R02 but closes the mistyped-address case |
| W5 | What happens when a former member is invited again? | Their original membership is reactivated with the new role, keeping records they still own | A second membership is impossible while one-membership-per-user holds (BR-TEN-002) |
| W6 | Who can be a team manager? | Only members with the Manager role. Changing their role away from Manager removes their team-manager flags in the same step | Allowing any role makes the flag meaningless for Reps and redundant for Owners and Admins |
| W7 | Staff departure details | A deactivated member stays in their teams, so their managers keep seeing their records. Reminders to inactive assignees are cancelled. In the MVP, records are reassigned one at a time using the owner filter; bulk reassignment becomes a Post-MVP W1 capability | Removing them from teams would hide their records from managers until an Owner or Admin acts. Bulk reassignment spans every module and needs its own design |
| W8 | Duplicate hints for leads | Extend R04's suggestions to leads: match on normalized email or phone across visible leads and contacts. Accept that workspace-wide contact email uniqueness reveals that an address is in use, without any details | R04 covers contacts only, so lead duplicates would go unnoticed. Hiding the conflict entirely would require dropping D03 |
| W9 | Lead conversion details | Created records are owned by the lead's owner. Field mapping as in [WF-10](lead-lifecycle.md#wf-10--lead-conversion); reused records are never changed | Making the converter the owner would move responsibility away from the lead owner whenever a manager converts |
| W10 | Workspace erasure mechanics | Owner only; password re-entry and the typed workspace name; a waiting period during which the Owner can cancel and members have no access (length `[OPEN]`, set with the jurisdiction answer); export offered first; purge through module purgers in foreign-key order (Platform §10) under a dedicated erasure database role. Needs a roadmap chore before real customers | Immediate erasure leaves no way to undo a mistake or a stolen-session attack |
| W11 | Which activities appear on a timeline? | Contact: its own plus its converted lead's. Company: its own plus its contacts' and deals'. Deal: its own plus its originating lead's. Every item visibility-checked and shown once | R09 only says converted lead history is included. A company page that omits its contacts' calls would hide most of the history |

## Open items routed to module specifications

All answered by the module specifications (D33–D35); see the [design validation report §3](../planning/design-validation-report.md#3-open-items-answered-elsewhere-for-v-18).

These are smaller defaults. Each is answered and approved with its module's specification; none needs a decision before then.

| Specification | Items |
|---|---|
| Tenancy | Workspace name rules; whether Owners can rename the workspace or change its timezone |
| Leads | Required fields; whether New may skip to Qualified and Contacted return to New; disqualification reason format; lead source values |
| Customers | Effect of archiving a company on its contacts (proposed in WF-11); who may restore archived records |
| Sales | Deal created directly as Won or Lost; amount required; closing amount default; whether in-column reorders are audited; template stage names (W1); loss reason format; deal-contact roles |
| Engagement | Logging needs see or edit rights; editing or deleting activities; reminder recipient; onboarding task assignee, title and due date; reopening finished tasks; task visibility beyond the assignee |
| Platform | Purge periods for expired tokens, idempotency keys and processed events |

## Roadmap impact (input to Phase 7)

- W3 moves `idempotency_keys` and the idempotency infrastructure from M05 to M03.
- WF-17 and CAP-032 need a chore before any real customer is onboarded. The current roadmap has none.
- W7 added bulk reassignment to Post-MVP W1 in the [scope](../product/scope.md) as CAP-043.
- W2 restricts the currency list in M03-C01.
- WF-02 delivery under D26 changes how the M03 local mailer sends invitations.
