# Glossary

Status: Approved 2026-12-04 with Phase 1 (D24); status line corrected by D42; identifier legend added by D43.
Purpose: one meaning per word across product, documents, code, API and UI. Modules use these terms and do not redefine them.
Depends on: [requirements](../requirements.md), [database design](../database-design.md), [decisions](../decisions.md) D02, D03, D05, D06, D21.
Authoritative for: term definitions and preferred wording. Entity relationships, cardinalities and invariants are specified in the domain model (Phase 2, `architecture/domain-model.md`); business rules stay in [requirements](../requirements.md) and module specifications.

## How to use this glossary

- **Bold** words are canonical. Use them in UI text, docs, API names (camelCase) and code.
- "Avoid" lists words that mean something else in Folio or are ambiguous.
- **MVP** marks terms in the MVP. **Reserved** marks Post-MVP terms: defined now so later modules don't take the name for something else, refined in their charters.
- `[OPEN]` marks a definition that depends on an unmade decision. It is listed again at the end.

## Identifiers

Every ID family used in the documents, and where each one is defined (D18, D43). IDs are never renumbered or reused.

| ID | Meaning | Defined in |
|---|---|---|
| `Rnn` | Product requirement | [requirements](../requirements.md) |
| `OBJ-nn` | Business objective | [vision](vision.md) |
| `P-nn` (two digits) | Persona | [vision](vision.md) |
| `CAP-nnn` | Capability, independent of modules | [scope](scope.md) |
| `G1`–`G4` | Scope gate question (Phase 1) | [scope](scope.md) |
| `Post-MVP Wn` | Post-MVP release wave. Always written with "Post-MVP" | [scope](scope.md) |
| `WF-nn`, `WF-nn.ACn` | Workflow and workflow-level criterion | [workflows](../workflows/README.md) |
| `Wn` (bare) | Workflow gate decision W1–W11 (D29) | [workflows](../workflows/README.md) |
| `MOD-<CODE>` | Module | [module registry](../architecture/module-registry.md) |
| `REQ-`, `US-`, `BR-`, `TC-<CODE>-nnn` | Module requirement, user story, business rule, test case | The [module specification](../modules/README.md); global `BR-*` in the [domain model](../architecture/domain-model.md#5-invariants) |
| `AC-<CODE>-nnn` | Acceptance criterion | The module's acceptance-criteria.md |
| `EVT-<context>.<name>.vN` | Domain event | [event catalog](../architecture/event-catalog.md) |
| `TM-nn` | Threat | [threat model](../architecture/threat-model.md) |
| `threat-model P-n` | Proposal from the threat model (P-1 to P-3). Always written with "threat-model" | [threat model §4](../architecture/threat-model.md#4-proposals-from-this-analysis) |
| `TA-n` | Amendment one specification made to another: TA-1 phone region (D33), TA-2 timeline reads (D35), TA-3 query compiler (D36), TA-4 erasure (D37) | The amending specification and its decision |
| `I-n` | Identity gap awaiting an owner decision | [Identity specification](../modules/identity/specification.md) |
| `Mnn`, `Mnn-Cnn` | Milestone and chore | [roadmap](../MVP-IMPLEMENTATION-PLAN.md), [prompt.md](../prompt.md) |
| `Dnn` | Decision | [decisions](../decisions.md) |
| `Fnn` | Phase 0 finding (snapshot) | [current state](../planning/current-state.md) |
| `V-nn` | Consistency-review finding (snapshot) | [design validation report](../planning/design-validation-report.md) |

Two families share a letter. A bare `P-nn` with two digits is a persona and a bare `Wn` is a workflow decision; threat-model proposals and release waves always carry their qualifier. Inside the threat model and scope documents the qualifier is implied.

## Platform and access

| Term | Definition | Notes | Scope |
|---|---|---|---|
| **User** | A person's global sign-in identity: email, password, name. Exists once across all of Folio | Avoid "account" for this in UI text ("Account" is ambiguous; see below). A user has no role by itself | MVP |
| **Session** | A signed-in period for one user on one browser, renewed by refresh and ended by sign-out, expiry or password reset | — | MVP |
| **Workspace** | One business's private, isolated CRM space. The tenant. Has a name, one currency and an IANA timezone | Avoid "organization", "tenant" in UI text, "account" and "company" for this. "Tenant" is fine in engineering docs | MVP |
| **Membership** | A user's participation in one workspace, with exactly one role and a status (active or deactivated) | A user can have memberships in several workspaces. Records belong to memberships, not users | MVP |
| **Member** | A user acting through an active membership in the current workspace | "Staff", "employee" and "seat" are informal; avoid them in the product | MVP |
| **Role** | One of four fixed permission sets on a membership: **Owner**, **Admin**, **Manager**, **Rep** (D02) | Always write "the Owner role" when it could be confused with record owner | MVP |
| **Invitation** | A single-use, expiring offer for an email address to join a workspace with a given role | Accepting creates a membership, or reactivates a former one (W5). An existing user signs in to accept; a new address registers first (WF-02) | MVP |
| **Deactivate** | Ending a membership's access while keeping it and every record it owns | Not "delete" or "remove". The last active Owner cannot be deactivated | MVP |
| **Team** | A named group of members within a workspace | Not a department. Used for manager visibility | MVP |
| **Team manager** | A team member flagged as managing that team. A member with the Manager role sees records owned by members of the teams they manage | Only members with the Manager role can be team managers (W6) | MVP |
| **Department** | An organizational unit above or across teams, used for routing and policy | D21: not in the MVP; model departments as teams until then | Reserved |
| **Permission** | A named action a role may perform on a resource type, such as `deals.move` | Exact identifiers are defined in the Tenancy specification (Phase 4) | MVP |
| **Visibility scope** | The set of records a member may see: all (Owner, Admin), own plus managed teams (Manager), own (Rep) | Applied before any filter, search, count or report | MVP |
| **Actor** | The membership, or the system, that performed an action | Used in audit entries and events | MVP |
| **Audit entry** | An append-only, redacted record of who did what to which record, and when | Not the timeline: audit is for accountability, the timeline is for selling | MVP |
| **Workspace settings** | Workspace-level configuration: name, currency (fixed after the first deal), timezone, pipelines | — | MVP |
| **Platform operator** | A person running the Folio service. Not a workspace member and has no role in any workspace | Operator capabilities are a scope gate (CAP-037) | Reserved |
| **Account** | Avoid in product text. In engineering, "user account" (Identity) only. It never means a customer company | Customer organizations are **companies** | — |

## Customer records

| Term | Definition | Notes | Scope |
|---|---|---|---|
| **CRM record** (record) | A business record in a workspace: company, contact, lead, deal, activity or task | — | MVP |
| **Record owner** | The membership responsible for a company, contact, lead or deal (`owner_membership_id`) | Write "record owner", or "owner" only where the Owner role cannot be meant | MVP |
| **Unassigned** | A record with no record owner. Visible only to Owner and Admin | No one may claim an unassigned record for themselves | MVP |
| **Assign / reassign** | Set or change the record owner | For leads, "assignment" means setting the record owner, not adding a second person | MVP |
| **Company** | A customer organization: business, school or agency the workspace sells to | Never the workspace itself. Avoid "account" and "organization" | MVP |
| **Contact** | A person the workspace deals with. Optionally belongs to one company | An active contact's email is unique in the workspace (D03) | MVP |
| **Customer** | Umbrella word for companies and contacts (the Customers module) | No "customer" status exists in the MVP. Prospects and buyers are both contacts and companies. A lifecycle stage is Post-MVP (CAP-101) | MVP |
| **Archive** | Hide a record from default lists while keeping it and its history | Never a hard delete. Restore rights equal archive rights (BR-CUS-018) | MVP |
| **Duplicate suggestion** | A possible match shown when creating or editing a record. Never merged automatically | Only records the member may see are suggested | MVP |
| **Merge** | Combine two duplicate records into one | Not in the MVP (CAP-034) | Reserved |

## Leads

| Term | Definition | Notes | Scope |
|---|---|---|---|
| **Lead** | An unqualified enquiry or prospect, kept separately until it is qualified and converted | A lead is not a contact. It holds its own name, email, phone and company name | MVP |
| **Lead status** | **New → Contacted → Qualified → Converted**, or **Disqualified** (with a reason) from any of the first three | Converted and Disqualified are final; only authorized archiving changes a finished lead. Disqualified is spelled `DISQUALIFIED` (D33) | MVP |
| **Qualify** | Move a lead to Qualified: it is worth pursuing | — | MVP |
| **Disqualification reason** | Why a lead was disqualified. Required | Free text, 1–500 code points (BR-LEA-014) | MVP |
| **Lead source** | Where a lead came from, recorded on the lead | One of a fixed list (BR-LEA-012). Attribution to campaigns is Post-MVP (CAP-064) | MVP |
| **Conversion** | The one-time, all-or-nothing command that turns a Qualified lead into a contact (new or reused), an optional company (new or reused) and an optional deal, and marks the lead Converted | The lead is kept and points to what it produced. Field mapping in BR-LEA-018 (W9) | MVP |
| **Converted lead history** | Activities logged on a lead before conversion, shown on the resulting records' timeline if the member may see the lead | — | MVP |

## Sales

| Term | Definition | Notes | Scope |
|---|---|---|---|
| **Pipeline** | A workspace-configured sequence of stages for one sales process | A deal belongs to one pipeline for life | MVP |
| **Stage** | A named step in a pipeline, with a position, a category and a win probability | Stage names are workspace data, never fixed values in code | MVP |
| **Stage category** | **Open**, **Won** or **Lost**. Fixed by the system | Each pipeline needs at least one active stage of each category | MVP |
| **Win probability** | Integer 0–100 on a stage. Won stages are 100, lost stages 0 | Used by the weighted forecast (D05) | MVP |
| **Deal** | An opportunity to sell to a company and/or contacts, with an amount, a record owner and a current stage | Avoid "opportunity" in UI text; same thing | MVP |
| **Deal contact** | A contact attached to a deal, with an optional free-text **relationship label** such as "Decision maker". At most one is **primary** | Label up to 100 code points (BR-SAL-017) | MVP |
| **Amount** | The expected value of an open deal, in the workspace currency | Decimal; never floating point | MVP |
| **Close** | Move a deal to a Won or Lost stage. Records closing time and **closing amount**; Lost needs a **loss reason** | — | MVP |
| **Reopen** | Move a closed deal back to an Open stage. Clears current close fields; history keeps the snapshot | A closed deal must be reopened before its stage or closing amount can change | MVP |
| **Stage history** | Append-only list of every stage a deal entered, in order | Basis for stage-duration reports | MVP |
| **Board** (Kanban board) | The pipeline view with one column per stage and deals as cards | "Kanban" is fine in docs; prefer "board" in UI | MVP |
| **Open deal / closed deal** | A deal currently in an Open-category stage, or in a Won or Lost stage | "Open" as a category and "open" as a state agree by definition | MVP |

## Engagement

| Term | Definition | Notes | Scope |
|---|---|---|---|
| **Activity** | Something that happened, logged against exactly one lead, contact, company or deal. Type: **Call**, **Email**, **Meeting** or **Note** | Records the past. A "Note" is an activity type, not a separate feature. An email activity is logged by hand, not synced | MVP |
| **Task** | Work someone must do by a due date: assignee, priority (**Low**, **Normal**, **High**), state (**Pending**, **Completed**, **Cancelled**), linked to exactly one lead, contact, company or deal | Describes the future. "Overdue" is calculated, never stored. Visible to its assignee and to anyone who can see its target (BR-ENG-014) | MVP |
| **Assignee** | The member who must do a task | Not the record owner of the task's target | MVP |
| **Reminder** | A scheduled email about a task, sent at a set time (recipient rule confirmed in the Engagement specification). Can be rescheduled or cancelled | Rechecked just before sending | MVP |
| **Onboarding task** | The single task created automatically when a deal is first won (D06) | The only automation in the MVP | MVP |
| **Timeline** | The chronological view of activities, and other events defined by the Engagement specification, for a record and its related records | Only shows what the member may see; no duplicates | MVP |

## Insight

| Term | Definition | Notes | Scope |
|---|---|---|---|
| **Filter** | A nested AND/OR condition tree on allowlisted standard fields | Visibility scope is always applied outside the user's filter | MVP |
| **Field descriptor** | Server-provided metadata about a filterable field: key, label, type, operators | — | MVP |
| **Search** | Free-text lookup across record types the member may see | — | MVP |
| **Dashboard** | The page of key metrics for a period | — | MVP |
| **Report** | A defined metric or breakdown. Definitions are in [requirements](../requirements.md#report-definitions) | Current-state reporting (D05) | MVP |
| **Weighted forecast** | Sum of open deal amount × stage win probability | — | MVP |

## Platform reliability (engineering terms)

| Term | Definition | Scope |
|---|---|---|
| **Domain event** | A versioned, persisted fact that something happened in a module (for example `deal.won.v1`), consumed by other modules | MVP |
| **Outbox** | Table where events are saved in the same transaction as the change that caused them | MVP |
| **Idempotency key** | A client-supplied key that makes a retried command return the original result | MVP |
| **Job** | Background work run by the worker, derived from an event or schedule | MVP |
| **Transactional email** | System email triggered by a user's own action or task: verification, reset, invitation, reminder | MVP |

## Reserved Post-MVP terms

| Term | Working definition | Distinguish from |
|---|---|---|
| **Conversation** | A thread of messages with one or more external people on one channel | An activity (a logged summary) |
| **Message** | One inbound or outbound item in a conversation | An email activity (manual log) |
| **Channel** | A medium: email, WhatsApp, Messenger, live chat | — |
| **Communication account** | A connected external mailbox, number or page that sends and receives messages | A user (sign-in identity) |
| **Shared inbox** | A workspace queue of conversations from one or more communication accounts, routed to a team or members | A communication account (the source) |
| **Integration / connection** | A workspace's authorized link to an external provider | — |
| **Provider** | An external service (Gmail, Outlook, Meta) behind an adapter | — |
| **Custom field definition** | Workspace-defined field: key, type, validation, entity | Custom field value (the data on a record) |
| **Custom field value** | The value of a custom field on one record | Standard field |
| **Saved view** | A stored filter, column set and sort | A report |
| **Tag** | A workspace-defined label on records | A stage or status |
| **Campaign** | A marketing effort that leads can be attributed to | Lead source (a field on the lead) |
| **Ticket** | A customer support request | A task |
| **Plan / entitlement** | What a workspace pays for and may use | A role (what a member may do) |

## Distinctions the brief asked to resolve

Short answers; the domain model (Phase 2) gives cardinalities and invariants.

| Pair | Resolution |
|---|---|
| User vs membership | A user is one global identity. A membership is that user's role and status in one workspace. Permissions and record ownership attach to memberships |
| Lead vs contact | A lead is an unqualified enquiry held separately. A contact is a known person. Conversion creates or reuses a contact; the lead remains as history |
| Contact vs company | A contact is a person; a company is an organization. A contact belongs to at most one company in the MVP |
| Lead conversion vs deal creation | Conversion optionally creates a deal as part of one atomic step. Deals can also be created directly without any lead |
| Deal vs pipeline and stage | A deal sits in exactly one stage of one pipeline and cannot move between pipelines. Stage category decides open, won or lost |
| Activity vs task | An activity records what happened; a task is what must happen. Completing a task does not create an activity in the MVP (BR-ENG-024) |
| Conversation vs message | A conversation is the thread; messages are its items. Both Post-MVP |
| Communication account vs shared inbox | The account is the connected source; the inbox is where its conversations are worked. One inbox may draw from several accounts. Post-MVP |
| Department vs team | MVP has teams only (D21). Departments are a later layer for routing and policy |
| Record owner vs assigned staff | Record owner is the one responsible member for a lead, contact, company or deal. A task has an assignee instead. There are no co-owners in the MVP |
| Customer vs contact or company | "Customer" is an umbrella term with no stored status in the MVP. A lifecycle stage arrives with CAP-101 |
| Custom field definition vs value | Definition describes the field for a workspace; value is the data on one record. Post-MVP (CAP-040) |

## Open items raised by this glossary

All resolved by the module specifications (D29–D35); see the [design validation report §3](../planning/design-validation-report.md#3-open-items-answered-elsewhere-for-v-18).

Each goes to the module specification named, in Phase 4, and blocks that module until answered.

| Item | Owning specification |
|---|---|
| Inviting an address that already has a user | Tenancy |
| Whether a team manager must hold the Manager role | Tenancy |
| Who may restore an archived record, if anyone | Each record owner module |
| Disqualified status spelling; disqualification reason format; lead source values | Leads |
| Lead-to-contact and lead-to-company field mapping on conversion | Leads |
| Deal-contact relationship roles | Sales |
| Task visibility beyond the assignee; whether completing a task logs an activity | Engagement |
