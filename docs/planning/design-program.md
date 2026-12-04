# Design program: plan and tracker

Status: Accepted plan (D15–D17, 2026-12-04). Phases 0–3 approved; Phase 4 in progress: Identity, Tenancy, Audit, Platform (M03 sections), Customers, Leads, Sales, Engagement and Platform §1–9 approved; Analytics approved (D36), completing the MVP specification set. Platform §10 (erasure) and Post-MVP charters drafted.
Purpose: how the full-product design for Folio is produced, in what order, where each output lives, and where the work stands. A new session starts here.
Depends on: [current-state.md](current-state.md) (Phase 0 findings `F01`–`F24`), [decisions](../decisions.md) D15–D23.
Not authoritative for: implementation status ([progress](../progress.md)), product rules ([requirements](../requirements.md)) or decisions ([decisions](../decisions.md)).

## In plain terms

The MVP is already planned and partly built. The design program adds what the plan lacks: a shared vocabulary, a domain model, end-to-end workflows, testable specifications per module, and a map of the full product beyond the MVP. It runs in nine phases (0–8). Each phase writes its results into the repository and stops for owner review at the marked gates.

Three rules keep it from stalling the build (accepted as D15–D17 on 2026-12-04):

1. **Depth follows release.** MVP modules get full, implementation-ready specifications. Post-MVP modules get a boundary charter: purpose, owned data, contracts and extension points. Advanced capabilities get a catalogue entry. Nothing beyond the MVP is implemented without a later approval.
2. **Each milestone waits only for its own specifications.** M03 can resume once Tenancy and Audit are specified and approved, instead of waiting for all 8 phases.
3. **Existing documents stay where they are.** New kinds of content get new files. Nothing is moved or duplicated during the design program.

## Phase tracker

Legend: ⬜ not started · 🟡 in progress · 🔵 in review · ✅ approved · ⛔ blocked.

| Phase | Output (all paths under `docs/`) | Gate | Status |
|---|---|---|---|
| 0 Repository assessment | `planning/current-state.md`, this file, D15–D23 in `decisions.md` | Owner answers gate questions 1–4 | ✅ 2026-12-04 (D20 still open) |
| 1 Product definition | `product/vision.md` (vision, problem, segments, personas, success measures), `product/scope.md` (full capability catalogue with release class and the feature attributes in brief §5), `product/glossary.md` | **Owner approves scope and MVP boundary** (gate decisions G1–G8 in `scope.md`) | ✅ 2026-12-04 (D24). Vision questions and D20 still open |
| 2 Global architecture | `architecture/domain-model.md` (entities, aggregates, lifecycles, invariants, ownership rules, relationship resolutions), `architecture/module-registry.md` (registry and dependency matrix), `architecture/event-catalog.md`, full records for D01–D12, updates to `architecture.md` and `database-design.md` | **Owner approves domain model and module boundaries; accepts or changes D01–D14 and D25–D28** | ✅ 2026-12-04 (D25–D28 accepted; D01–D14 still open) |
| 3 Business workflows | `workflows/README.md`, `workspace-lifecycle.md` (brief workflows 1, 2, 16, 17), `lead-lifecycle.md` (3–6, 9–11), `sales-lifecycle.md` (12–15), `engagement-lifecycle.md` (7–8 for MVP, logged communication only), `communication-lifecycle.md` (Post-MVP, boundary depth) | Owner approves MVP workflows | ✅ 2026-12-04 (D29) |
| 4 Module specifications | `modules/<module>/specification.md` and `acceptance-criteria.md`, in the order below. Operations are fixed in section G; their YAML is written at the start of each implementation chore ([module index](../modules/README.md)) | **Owner approves each MVP module before its milestone starts** | 🟡 started 2026-12-04 |
| 5 Cross-cutting standards | Threat model in `security.md` (F10), `standards/observability.md`, deployment and operations doc, merged UI guidance (F08), technology table fix (F09) | Security review of threat model | 🟡 threat model accepted for M03–M08 (D32, D34–D36); erasure section drafted |
| 6 Consistency review | `planning/design-validation-report.md` part 1: contracts, FKs, events, workflows and glossary cross-checked | — | ⬜ |
| 7 Implementation planning | Revised `MVP-IMPLEMENTATION-PLAN.md` and `prompt.md`, `planning/traceability-matrix.md`, Post-MVP roadmap in `product/scope.md` | **Owner approves revised roadmap** | ⬜ |
| 8 Governance and final validation | `governance/change-management.md` (conflict resolution, doc ownership), `governance/session-handoff.md`, `governance/readiness-checklist.md`, final `CLAUDE.md` and `AGENTS.md`, design-validation-report part 2 (eight reviewer perspectives) | **Owner accepts design readiness** | ⬜ |

### Critical path to resume implementation (D16)

```mermaid
flowchart LR
  P0[Phase 0 ✔] --> P1[Phase 1<br/>scope + glossary] --> P2[Phase 2<br/>domain model + registry]
  P2 --> P3a[Phase 3<br/>workspace lifecycle] --> P4a[Phase 4<br/>Identity, Tenancy, Audit specs<br/>+ threat model] --> M03[M03 may start]
  P2 --> P3b[Phase 3<br/>lead, sales, engagement] --> P4b[Phase 4<br/>remaining MVP specs] --> M04[M04+ may start]
  P4b --> P5[Phases 5–8]
```

Phases 5–8 continue in parallel with M03 and M04. Phase 5's threat-model part is pulled forward because security.md requires it before M03.

### Module specification order (Phase 4)

Dependency order, MVP first. The Identity specification documents behaviour that is already built and tested; it does not reopen it.

1. Identity (`auth`), retrospective
2. Tenancy: workspaces, memberships, roles, teams, invitations, settings
3. Audit
4. Customers: companies and contacts
5. Leads, including conversion orchestration
6. Sales: pipelines, stages, deals, board
7. Engagement: activities, tasks, reminders, timeline
8. Analytics: filters, search, metrics, reports, field registry
9. Platform reliability: idempotency, outbox, worker, delivery adapters. A specification for an infrastructure capability, not a business module

Post-MVP charters follow, in the order the approved scope ranks them.

## Preliminary capability triage

Input for Phase 1, **not a decision**. "Confirmed" rows match the Build now / Build later lists the owner gave on 2026-12-04. Every other row is a proposal for Phase 1 to settle.

| Brief candidates | Proposed module | Release | Basis |
|---|---|---|---|
| Authentication, user identity | Identity | MVP (built) | Confirmed |
| Workspaces, multi-tenancy, membership, fixed roles, teams, invitations, workspace settings | Tenancy | MVP | Confirmed (multi-tenancy, RBAC & teams) |
| Audit logging | Audit | MVP | Confirmed |
| Contacts, companies, duplicate *suggestion* | Customers | MVP | Confirmed |
| Manual leads, assignment, qualification, conversion, lead source *field* | Leads | MVP | Confirmed |
| Deals, pipelines, dynamic stages, Kanban | Sales | MVP | Confirmed |
| Activities, notes (as an activity type), tasks, reminders, timeline | Engagement | MVP | Confirmed |
| Dynamic filters, search, dashboard, reports | Analytics | MVP | Confirmed |
| Background jobs, transactional email | Platform reliability | MVP (supporting) | Confirmed by the plan, not a product feature |
| Custom fields, field definitions, dynamic forms, saved views | Customization | Post-MVP | Confirmed (custom fields deferred) |
| Email sync (Gmail, Outlook, Zoho, IMAP), shared inboxes, WhatsApp, Messenger, live chat, templates, delivery tracking | Conversations | Post-MVP / Advanced | Confirmed (email sync deferred); channel order is a Phase 1 question |
| Workflow automation, trigger-condition-action, scheduled rules, assignment rules | Automation | Post-MVP | Confirmed (workflow builder deferred) |
| Campaigns, attribution, capture forms, webhook ingestion, Meta/Google/TikTok lead ads, field mapping | Acquisition | Post-MVP | Confirmed (marketing and integrations deferred) |
| Provider registry, OAuth connections, webhooks, connection health | Integrations platform | Post-MVP | Required by Conversations and Acquisition |
| Tickets, customer support | Support | Post-MVP | Confirmed (deferred) |
| Subscription, entitlements | Billing | Post-MVP | Confirmed (deferred) |
| Lead scoring: rule-based / AI | Leads / Automation | Post-MVP / Advanced | Confirmed (AI scoring deferred) |
| Departments, custom roles, record sharing | Tenancy extension | Post-MVP | D21 |
| Duplicate merge, import, export, tags, attachments, in-app notifications | Owners of each record type | **Phase 1 decides** | Import and export may be adoption blockers for small businesses moving from spreadsheets. Not in the confirmed lists |
| Product catalog, quotations, targets, forecasting beyond weighted, approvals | Sales operations | Post-MVP / Advanced | Not in the confirmed lists |
| Segmentation, lifecycle stages, feedback | Customers extension | Post-MVP | Not in the confirmed lists |
| AI-assisted CRM features | Intelligence | Advanced | Confirmed (AI deferred) |
| Platform administration, usage monitoring | Operator console | **Phase 1 decides** | Workspace suspension (brief workflow 17) needs a platform-operator actor that the MVP role model does not have |
| Operational and integration-health monitoring | Operations | MVP (M09) for operations; Post-MVP for integrations | Plan |
| Invoicing, payments, accounting, telephony, e-signature, bulk email marketing | Outside the product boundary (integrate, do not build) | — | Proposed. Invoicing and payments are confirmed deferred; Phase 1 decides "never" versus "later" |

## Documentation reconciliation plan

Rule (D17): one canonical home per kind of information. Existing documents keep their paths. A target from the brief is created only when no equivalent exists. Physical moves, if ever wanted, happen in one dedicated change after Phase 8, with a link check.

| Brief target | Existing canonical home | Action | Phase |
|---|---|---|---|
| `CLAUDE.md`, `AGENTS.md` | Both exist | Keep. Add design-session rules and the session-start reading list | 8 |
| `docs/README.md` | Exists (owner overview and doc map) | Keep as the index. Add new docs as they appear | each |
| `product/vision.md`, `personas.md` | None (`[OPEN]` in requirements) | Create one `product/vision.md` with personas inside. Role ≠ persona | 1 |
| `product/scope.md`, `mvp.md`, `future-roadmap.md` | Scope table in the roadmap; out-of-scope list in requirements | Create one `product/scope.md` covering every release class. The roadmap and requirements link to it instead of repeating lists | 1 |
| `product/glossary.md` | None | Create | 1 |
| `product/requirements.md` | `requirements.md` | Keep. Remains the product-level R01–R15 list; module-level `REQ-*` live in module specifications | — |
| `architecture/system-overview.md` | `architecture.md` | Keep | — |
| `architecture/domain-model.md` | Partly in `database-design.md` | Create | 2 |
| `module-registry.md`, `dependency-matrix.md` | Context table in `architecture.md` | Create one `architecture/module-registry.md` containing both | 2 |
| `integration-contracts.md` | Rules in `architecture.md` | Not a separate file. In-process contracts live in each module's specification (section H). The registry links them | — |
| `event-catalog.md` | None | Create | 2 |
| `data-architecture.md` | `database-design.md` | Keep | — |
| `deployment.md`, `scalability.md` | Fragments in `architecture.md` and requirements | Create one deployment and operations document. Hosting is blocked on D08 | 5 |
| `decisions/README.md`, `decision-register.md`, `ADR-*.md` | `decisions.md` | Keep one file. Split full records into `decisions/Dnn-*.md` only if the file passes ~600 lines | — |
| `workflows/*` | None | Create (see Phase 3) | 3 |
| `modules/<m>/{specification, data-model, contracts, acceptance-criteria, implementation-plan}.md` | None | Create `specification.md` (template sections A–N) and `acceptance-criteria.md` per module. Data model stays in section F. HTTP contracts stay in OpenAPI YAML only. Implementation tasks stay in the roadmap and `prompt.md`. Split a section into its own file only when it passes ~400 lines | 4 |
| `standards/engineering.md` | `engineering-standards.md` | Keep | — |
| `standards/database.md` | Rules section of `database-design.md` | Keep | — |
| `standards/api.md` | `api-contracts.md`, `openapi/README.md` | Keep | — |
| `standards/security.md` | `security.md` | Keep. Add the threat model | 5 |
| `standards/frontend.md` | `ui-ux.md`, `ui-design.md`, `validation-standards.md` | Merge the overlap between the two UI docs (F08) | 5 |
| `standards/testing.md` | `testing.md` | Keep | — |
| `standards/observability.md` | None | Create | 5 |
| `api/openapi.yaml`, `paths/`, `schemas/`, `components/` | `openapi/openapi.yaml`, `openapi/modules/<m>/`, `openapi/shared/` | Keep. Do not create `docs/api/` | — |
| `planning/current-state.md` | — | Created in Phase 0 | 0 |
| `planning/roadmap.md`, `milestones.md` | `MVP-IMPLEMENTATION-PLAN.md` | Keep. Post-MVP roadmap goes in `product/scope.md` | 7 |
| `planning/progress.md` | `progress.md` | Keep as the only status source (F08) | — |
| `planning/traceability-matrix.md` | None | Create | 7 |
| `planning/implementation-prompts/` | `prompt.md` | Keep | 7 |
| `governance/*` | Fragments in `AGENTS.md`, decisions and the review log | Create three files (see Phase 8). The design review report lives in `planning/` | 8 |
| — | `review-log.md` | Keep. Implementation and design-review evidence | — |
| — | `docs/openapi.json` (legacy) | Remove at the D13 cutover | D13 |

## Identifier scheme (D18)

| Artifact | ID | Example | Note |
|---|---|---|---|
| Product requirement | `Rnn` | `R05` | Existing; unchanged |
| Milestone / chore | `Mnn` / `Mnn-Cnn` | `M03-C02` | Existing; serves as the brief's `MS-*` |
| Decision | `Dnn` | `D14` | Existing; serves as the brief's `ADR-*`. No renumbering |
| Finding (Phase 0) | `Fnn` | `F17` | Assessment only |
| Business objective | `OBJ-nn` | `OBJ-03` | New (Phase 1). Root of traceability; defined in `product/vision.md` |
| Persona | `P-nn` | `P-02` | New (Phase 1). Defined in `product/vision.md` |
| Capability | `CAP-nnn` | `CAP-030` | New (Phase 1). Defined in `product/scope.md`. Independent of module boundaries, so Phase 2 can regroup modules without renumbering |
| Workflow | `WF-nn`, criteria `WF-nn.ACn` | `WF-10.AC3` | New (Phase 3). Numbers match the design brief's workflow list. Module `AC-*` cite the workflow criteria they implement |
| Module | `MOD-<CODE>` | `MOD-TEN` | New. Codes assigned in the Phase 2 registry |
| Module requirement | `REQ-<CODE>-nnn` | `REQ-LEA-004` | New. Each one names its parent `Rnn` |
| User story | `US-<CODE>-nnn` | `US-SAL-012` | New |
| Acceptance criterion | `AC-<CODE>-nnn` | `AC-TEN-031` | New |
| Business rule | `BR-<CODE>-nnn` | `BR-CUS-002` | New |
| Domain event | `EVT-<context>.<name>.vN` | `EVT-sales.deal-won.v1` | New. Matches the `deal.won.v1` naming in architecture.md |
| Test case | `TC-<CODE>-nnn` | `TC-LEA-020` | New. Test names include the ID so the matrix can be checked by search |

IDs are never reused. A withdrawn item keeps its ID and is marked withdrawn.

## Working protocol

- One phase, or one module within Phase 4, per session. Write results to the repository before the session ends.
- Each phase report lists: completed work, files created or updated, decisions made, assumptions, risks, unresolved issues, review results and the next phase. Append the evidence to the [review log](../review-log.md) and update the tracker above.
- New decisions are appended to [decisions](../decisions.md) as Proposed. Anything touching business behaviour, security, cost, legal obligations or irreversible structure waits for the owner.
- Unknown business rules are marked `[OPEN]` in the owning document and listed in its readiness checklist. They are never invented. A module with an open implementation-critical item stays **Blocked**.
- Provider capabilities (Gmail, Meta, WhatsApp and others) are verified against official documentation, with the date and link recorded, before any adapter contract is written.
- No application code, migration or infrastructure change happens inside the design program.

## Brief completion checklist

Tracks the brief's definition of done. Each item names the phase that satisfies it.

- [ ] Complete product scope approved (1)
- [ ] MVP and future features separated (1). The MVP list is confirmed; the Post-MVP and Advanced split is not
- [ ] Global domain model approved (2)
- [ ] All module boundaries defined (2)
- [ ] Data ownership established (2). MVP ownership exists in database-design.md; the full product does not
- [ ] Cross-module dependencies validated (2, 6)
- [ ] Business workflows documented (3)
- [ ] Business rules resolved (4). Open items listed in F10–F12
- [ ] User stories documented (4)
- [ ] Testable acceptance criteria defined (4)
- [ ] Database relationships validated (4, 6)
- [ ] API and event contracts defined (2, 4)
- [ ] Authorization and tenant isolation specified (4, 5)
- [ ] Failure scenarios documented (3, 4)
- [ ] Engineering standards established (5). Mostly present; gaps are observability and deployment
- [ ] Requirements traceability established (7)
- [ ] Implementation milestones dependency-ordered (7). The MVP order exists; it must be re-checked against the specifications
- [ ] Claude Code and other agent instructions established (8). Present; design-session rules missing
- [ ] No unresolved implementation-critical decisions (all)
- [ ] Final architecture consistency review passed (6, 8)
