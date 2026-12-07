# Readiness checklist

Status: Approved 2026-12-05 (D42); design readiness accepted. Living: update it in the change that closes an item.
Purpose: one place that says whether the design is complete, what each milestone still waits for, and which owner decisions block what.
Depends on: [design program](../planning/design-program.md), each module specification's section N, [decisions](../decisions.md), [roadmap](../MVP-IMPLEMENTATION-PLAN.md), [design validation report](../planning/design-validation-report.md).
Authoritative for: the consolidated readiness view. Each item's detail stays in its owning document; module checklists (section N) remain the source for their module.

## In plain terms

- **The MVP design is complete and accepted (D42).** Every MVP module is specified and approved, every requirement traces to tests and a chore, and the documents agree with each other (Phases 1–8).
- **Building is blocked by owner decisions, not by missing design.** The next chore, M03-C01, waits on accepting four baseline decisions (D01, D02, D14, D22) and setting one number (how many workspaces one person may own).
- **Real deployment and real customers wait on further decisions**: hosting and email provider, trusted-proxy handling, two Identity gaps, and the legal questions on retention and jurisdiction.

## 1. Design readiness

The design brief's definition of done (formerly the checklist in the [design program](../planning/design-program.md#brief-completion-checklist)). ✅ done · 🟡 done with recorded open items · ⬜ not done.

| Item | State | Evidence | Remaining |
|---|---|---|---|
| Complete product scope approved | ✅ | [scope](../product/scope.md), D24 | — |
| MVP and future features separated | ✅ | Release classes and Post-MVP roadmap in [scope](../product/scope.md#post-mvp-roadmap), D24, D41 | — |
| Global domain model approved | ✅ | [domain model](../architecture/domain-model.md), Phase 2 | — |
| All module boundaries defined | ✅ | [module registry](../architecture/module-registry.md), [charters](../modules/post-mvp-charters.md) (D37) | — |
| Data ownership established | ✅ | [database design](../database-design.md#who-owns-which-tables), section F of each specification | — |
| Cross-module dependencies validated | ✅ | Registry dependency matrix; [validation report part 1](../planning/design-validation-report.md) (D40); `pnpm architecture:check` for built code | — |
| Business workflows documented | ✅ | [workflows](../workflows/README.md), D29 | — |
| Business rules resolved | 🟡 | `BR-*` in the domain model and specifications | Owner values W3, W10; D05, D06 confirmations; legal items (§4) |
| User stories documented | ✅ | `US-*` in each MVP specification | — |
| Testable acceptance criteria defined | ✅ | 293 criteria, each naming a test, including CSRF criteria for every module with unsafe operations (D42) ([matrix](../planning/traceability-matrix.md#5-checks)) | — |
| Database relationships validated | ✅ | Section F, composite FK rules, part 1 checks | — |
| API and event contracts defined | ✅ | Section G operation IDs (YAML written per chore, D13); [event catalog](../architecture/event-catalog.md) | D13 cutover in review |
| Authorization and tenant isolation specified | ✅ | Tenancy permission table, Platform §1–§4, [threat model](../architecture/threat-model.md) | — |
| Failure scenarios documented | ✅ | Criteria categories I, R and C in every module; workflow failure paths | — |
| Engineering standards established | ✅ | [standards index](../standards/README.md), D38, D39 | Formatter `[OPEN]` (tooling, not design) |
| Requirements traceability established | ✅ | [traceability matrix](../planning/traceability-matrix.md), D41; checked by `pnpm docs:check` (D42) | — |
| Implementation milestones dependency-ordered | ✅ | [roadmap](../MVP-IMPLEMENTATION-PLAN.md), D41 | — |
| Claude Code and agent instructions established | ✅ | [AGENTS.md](../../AGENTS.md), [CLAUDE.md](../../CLAUDE.md), [session handoff](session-handoff.md), [change management](change-management.md) (D42) | — |
| No unresolved implementation-critical decisions | ⬜ | §3 and §4 | Owner decisions in §4 |
| Final architecture consistency review passed | ✅ | [Validation report](../planning/design-validation-report.md) part 1 (D40) and part 2 (D42) | — |

## 2. Module readiness

From each specification's section N. A module is **Ready** when every box its next milestone needs is checked.

| Module | Specification | Readiness | Waiting on |
|---|---|---|---|
| Identity | Approved (D30), built in M02 | Built; changes planned in M03, M07 | D04, D11, D23; I-1 and I-2 before production; account deletion (legal) |
| Tenancy | Approved (D30) | Ready | — |
| Audit | Approved (D32) | Ready | — (built from M03-C03) |
| Platform | Approved (D32, D35, D37) | Ready for M03 | For M11: W10 and backup location (D08) |
| Customers | Approved (D33) | Ready (2026-12-05) | — (D03 accepted, D52; M03 complete, D49) |
| Leads | Approved (D33) | Ready (2026-12-05) | — (D03 accepted, D52; M03 complete, D49) |
| Sales | Approved (D34) | Blocked | D05; M04 complete (D03 accepted, D52) |
| Engagement | Approved (D35) | Blocked | D06, D07; M05 complete |
| Analytics | Approved (D36) | Blocked | D05 confirmed; M07 complete |

## 3. Milestone readiness

| Milestone | Can start when | Owner decisions it needs |
|---|---|---|
| M02 close | Done: M02-C04 approved 2026-12-05 (D44) | — |
| M03-C01 to C04 | M02 approved (done, D44) | — (D01, D02, D14, D22 accepted, D44; W3 set to 10, D45) |
| M03-C05 staging | Done 2026-12-05 on the local rehearsal (D49) | First Azure deploy: a provisioned VM, the DNS record and the owner's approval, before M10 |
| M04 | M03 complete (done, D49) | — (D03 accepted 2026-12-05, D52) |
| M05 | M04 complete | D05 |
| M06 | M05 complete | — |
| M07 | M06 complete | D06, D07, D11 (email provider) |
| M08 | M07 complete | D05 confirmed |
| M09 | M08 complete | — |
| M10 production | M09 complete | D08, D11, D23; I-1 and I-2 decided (D42) |
| M11 and real customers | M10 complete | W10; backup location (D08); legal review of jurisdiction and retention |

## 4. Owner decisions, in the order they block

| # | Decision | Blocks | Where |
|---|---|---|---|
| 1 | Approve M02-C04. **Done 2026-12-05 (D44)** | Closing M02 | [review log](../review-log.md) |
| 2 | Accept or change D01 (shared schema and RLS), D02 (fixed roles), D14 (bounded contexts), D22 (shared pool). **Accepted 2026-12-05 (D44)** | M03-C01 | [decisions](../decisions.md) |
| 3 | Set the per-user cap on owned workspaces (W3). **Set to 10 on 2026-12-05 (D45)** | M03-C01 | [Tenancy BR-TEN-022](../modules/tenancy/specification.md) |
| 4 | Choose hosting, domain and budget (D08); accept D23. **Azure `Standard_B2ats_v2`, Singapore, `staging-f.jocode.live`, free credits; D23 accepted 2026-12-05 (D48). Backup storage and alert channel still open** | M03-C05 deploy, M10 | [deployment](../architecture/deployment.md) |
| 5 | Accept D03 (unique contact email, one currency). **Accepted 2026-12-05 (D52)** | M04 | [decisions](../decisions.md) |
| 6 | Accept D05 (current-state reports, stage probabilities). **Accepted 2026-12-07 with architectural constraints (D64)**; confirm the report definitions again before M08 | M05; confirmed again before M08 | [decisions](../decisions.md) |
| 6a | Accept D50 (a stage blocks archiving only while it holds open deals). **Accepted and applied 2026-12-05; open items decided 2026-12-07 (D64)**: `STAGE_HAS_DEALS` reports `openDealCount`; closed columns group by category, including archived stages. Still open: how per-stage reports show archived stages (before M08-C04) | M08-C04 | [Sales §J](../modules/sales/specification.md#j-ui-and-ux), [Analytics §E](../modules/analytics/specification.md) |
| 7 | Accept D06 (onboarding task) and D07 (outbox and queue); choose the email provider (D11) | M07 | [decisions](../decisions.md) |
| 8 | Decide Identity gaps I-1 and I-2 | M10 production | [Identity §I](../modules/identity/specification.md#i-authorization-and-security) |
| 9 | Jurisdiction, data retention, account deletion; erasure waiting period (W10) | M11 and real customers | [security](../security.md), [workflows W10](../workflows/README.md) |
| 10 | Review D13 cutover; accept D04, D09–D12, D18, D19, D21 | Nothing immediately; the build already follows them | [decisions](../decisions.md) |
| 11 | Target segments (D20); vision targets and business model | Post-MVP prioritization, billing | [vision](../product/vision.md#open-questions-for-the-owner) |
| 12 | Accept or reject D51 (configurable lead statuses inside fixed categories) as a Post-MVP capability; if accepted, choose its transition model, limits and wave | Post-MVP only; the MVP keeps BR-LEA-013 | [decisions](../decisions.md) |
| 13 | Accept or reject D58 (sign-up inside the invitation), including its forwarded-link risk; if accepted, place its chore | Nothing blocked; the invitation onboarding fix waits on it | [decisions](../decisions.md) |
| 14 | Whether contact list search should also match phone numbers (D59 was accepted 2026-12-06) | Nothing; decide by M04-C04 (basic filters) | [review log](../review-log.md) |
| 15 | Accept or reject D60 (one input-field table per write operation, Customers table applied) and decide how a form marks a group rule such as "first or last name" | Leads, Sales, Engagement and Tenancy input tables; the contract drift test and form helper | [decisions](../decisions.md#d60--one-input-field-table-per-write-operation--2026-12-06), [Customers §G](../modules/customers/specification.md#input-fields) |
| 17 | Complete or remove the records created before D62 (one contact and one lead in the local database), then add the D62 database checks for contacts and leads | Nothing blocked; the API already enforces D62 | [decisions](../decisions.md), [Customers §F](../modules/customers/specification.md#f-database-design) |
