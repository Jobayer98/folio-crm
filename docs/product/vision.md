# Product vision, segments and personas

Status: Approved 2026-12-04 with Phase 1 (D24); status line corrected by D42. Items marked `[OPEN]` remain open questions for the owner.
Purpose: why Folio exists, for whom, and how success is judged. Scope decisions in [scope.md](scope.md) trace back to the objectives here.
Depends on: [requirements](../requirements.md), [decisions](../decisions.md) D02, D08, D15, D20, D21.
Authoritative for: problem statement, business objectives (`OBJ-*`), target segments, personas (`P-*`), product principles and success measures. Not for: features ([scope](scope.md)), terms ([glossary](glossary.md)) or rules ([requirements](../requirements.md)).

## In plain terms

Folio is a CRM for small businesses that sell through a few people and lose deals because leads, conversations and follow-ups live in spreadsheets, chat apps and memory. The MVP gives one team a shared, private place to capture leads, turn them into customers and deals, follow up on time and see how sales are going, without needing an administrator or integrations to get started.

Nothing in this document comes from user research; none has been recorded. The problem, segments and personas are **hypotheses** to validate with real customers. Targets for every success measure are `[OPEN]` until the owner sets them.

## 1. Problem (hypothesis)

Small sales teams, typically 2 to 50 people, track prospects in spreadsheets, inboxes and messaging apps. The assumed consequences:

1. **Leads go missing.** Nobody owns a new enquiry, so it gets no reply or two people reply.
2. **Follow-ups slip.** Promised calls and next steps depend on memory.
3. **Managers cannot see the pipeline.** Forecasting means asking each person.
4. **History leaves with the employee.** When someone leaves, their conversations and context go too.
5. **Enterprise CRMs do not fit.** They cost too much, take too long to configure and assume a dedicated administrator.

`[OPEN]` Validate with at least a handful of target businesses before Post-MVP prioritization. The owner decides how.

## 2. Vision

> Every small business can run a disciplined sales process, from first enquiry to won deal and follow-up, in one shared workspace that is safe, simple to start and honest about its numbers.

## 3. Business objectives

Each objective is the root of the traceability chain (objective → requirement → story → criterion → test).

| ID | Objective | MVP requirements | Candidate measure (target `[OPEN]`) |
|---|---|---|---|
| OBJ-01 | No enquiry is lost: every lead has an owner and a status | R05, R03 | Share of leads still NEW and unassigned after a set number of days |
| OBJ-02 | Qualified leads become customers and deals in one step, without retyping | R06, R04 | Lead conversion rate, as already defined in [report definitions](../requirements.md#report-definitions) |
| OBJ-03 | Follow-ups happen on time | R09, R10, R11 | Share of tasks completed by their due date; reminders sent versus due |
| OBJ-04 | Managers see pipeline and results without asking | R07, R08, R12, R13 | Workspaces where a Manager or Owner views the dashboard weekly (needs usage measurement; see §7) |
| OBJ-05 | Each business's data is private and its history is kept | R01, R02, R03, R14 | Cross-workspace exposure incidents. The requirement is zero; this is a release gate, not a target to trade off |
| OBJ-06 | A small team can operate Folio cheaply and reliably | R15, D08 | Monthly hosting cost; restore drill passes; RPO 24 h and RTO 2 h met |

## 4. Target segments

D20 (segments) is blocked on the owner. Until it is answered, this document uses D20's recommended default: the MVP serves the segments already in the requirements; the segments added by the design brief are design inputs for Post-MVP, served in the MVP only through configurable pipelines and standard fields.

| Segment | Typical sales motion (assumed) | Fit with MVP | Status |
|---|---|---|---|
| Agencies (marketing, creative, digital) | Enquiry → proposal → retainer or project deal | Strong: lead, deal, pipeline, tasks | MVP (requirements) |
| Retailers with considered or B2B purchases | Walk-in or phone enquiry → quote → order | Partial: no product catalog or quotes in MVP | MVP (requirements) |
| Small B2B sales teams | Outbound and inbound leads → multi-contact deals | Strong | MVP (requirements) |
| Service businesses (consulting, maintenance, clinics) | Enquiry → booking or contract | Partial: no scheduling or recurring contracts | Post-MVP input (D20 default) |
| Education consultancies | Student enquiry → counselling → application stages → enrolment | Partial: stages fit a pipeline; documents, intakes and per-student applications do not | Post-MVP input (D20 default) |
| Travel and overseas agencies | Enquiry → itinerary or visa case → booking | Partial: messaging-app enquiries need Conversations (Post-MVP) | Post-MVP input (D20 default) |
| Multi-department organizations | Several teams, routing between departments | Teams only (D21) | Post-MVP (D21) |

Industry-specific objects, such as student applications, visa cases or bookings, are **not** planned. Phase 2 checks whether custom fields and configurable pipelines (Post-MVP) cover them.

## 5. Personas

A persona is a kind of person with goals. A role (Owner, Admin, Manager, Rep) is a permission set in a workspace. One persona may hold different roles in different businesses. All personas are hypotheses.

| ID | Persona | Usual role | Goals | Frustrations today (assumed) | MVP jobs |
|---|---|---|---|---|---|
| P-01 | **Founder-seller.** Runs a business of 2–15 people and still sells | Owner | Know what is coming in; keep the business's data when people leave | Pipeline lives in their head and in staff phones | Create the workspace, invite the team, set pipeline stages, read the dashboard, sell |
| P-02 | **Sales manager.** Leads a team of 3–10 sellers | Manager | Hit targets; coach; balance workload | Status meetings to learn the pipeline; dropped follow-ups | Reassign leads within their teams, review the team's deals and tasks, run reports |
| P-03 | **Seller.** Sales rep, account manager, counsellor or consultant | Rep | Reply fast, never forget a follow-up, close | Re-typing details; no reminder system | Capture and qualify leads, convert, move deals, log calls, manage tasks |
| P-04 | **Operations coordinator.** Office or sales-ops administrator | Admin | Keep the team set up and the data tidy | Onboarding and offboarding staff by hand | Invite and deactivate members, manage teams and pipelines, check the audit log |
| P-05 | **Prospect or customer.** The person a record describes | Not a user | Be contacted appropriately; have their data handled lawfully | — | None in the MVP. Matters for data retention and deletion (`[OPEN]`) |
| P-06 | **Platform operator.** Runs the Folio service | Not a workspace role | Keep the service up, secure and affordable | — | Deploy, back up, restore and respond to incidents. Whether operators also suspend or delete workspaces is a [scope question](scope.md#decisions-needed-at-the-phase-1-gate) |

## 6. Product principles

These settle scope arguments. A feature that breaks one needs an explicit decision.

1. **Manual first, automate later.** The MVP makes the manual process reliable. Automation, integrations and AI build on records that are already trustworthy.
2. **One workspace per business, private by default.** Every query, count, export, job and report is limited to the workspace and the user's visibility (OBJ-05).
3. **The server decides.** Hiding a button is a convenience; permissions and validation are enforced by the API and the database.
4. **No silent data changes.** Nothing is merged, truncated, rounded or hard-deleted without an explicit, audited action.
5. **Configurable, not programmable.** In the MVP workspaces configure pipelines and stages, not fields, scripts or workflows.
6. **Honest numbers.** Every metric has one written definition, and the dashboard shows it.
7. **Small to run.** One server, few moving parts, until measured load says otherwise (D01, D08).

## 7. Success measures

| Kind | Measure | How it could be measured | Target |
|---|---|---|---|
| Adoption | Workspaces that create a deal within N days of signup | Aggregate operator query (see note) | `[OPEN]` |
| Adoption | Workspaces with 2 or more active members | Aggregate operator query | `[OPEN]` |
| Value | OBJ-01 to OBJ-04 measures above | Mostly from in-product reports | `[OPEN]` |
| Retention | Workspaces active in month 2 and month 3 | Needs a definition of "active" and usage events | `[OPEN]` |
| Quality | Cross-workspace exposure incidents | Security tests, incident log | 0 (requirement) |
| Quality | API p95 under 300 ms at the documented load | M09 load test | Proposed target in [requirements](../requirements.md#non-functional-targets) |
| Cost | Hosting cost per month | Provider bill | `[OPEN]` (budget is part of D08) |

Note: aggregate operator measures read tenant data across workspaces. They need an approved, audited operator capability that returns counts only, and must respect the privacy rules still `[OPEN]`. Product usage analytics (events, funnels) are not in the MVP. If wanted, it is a Post-MVP capability with its own privacy review ([scope](scope.md)).

## 8. Constraints

| Constraint | Source | Effect on scope |
|---|---|---|
| Small engineering team, one chore at a time with human review | D10 | Favour few modules done well; avoid parallel workstreams |
| Single server, no high availability | D08 | No features that need always-on real-time infrastructure in the MVP |
| Hosting, domain, email provider and budget not chosen | D08, D11 | Blocks deployment and real email |
| Data retention and legal jurisdiction not decided | [security](../security.md) | May make data export and deletion release-gating before real customers |
| Business model and pricing not decided | `[OPEN]` here | Decides when billing and entitlements are needed |

## Open questions for the owner

1. **Business model.** Is Folio a commercial SaaS for paying businesses, an internal tool, or a portfolio and learning project? This decides the priority of billing, the operator console and legal work.
2. **D20 segments.** Confirm or change the default in §4.
3. **Validation.** Who will be interviewed or onboarded first, and when, to test the problem hypothesis?
4. **Targets.** Set targets for the §7 measures, or accept "measure first, set targets after launch".
5. **Jurisdiction.** Where will the first customers and their contacts be? This is needed for retention, export and deletion rules.
