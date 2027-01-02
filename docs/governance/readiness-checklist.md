# Readiness checklist

Status: Approved 2026-12-05 (D42); design readiness accepted. Living: update it in the change that closes an item.
Purpose: one place that says whether the design is complete, what each milestone still waits for, and which owner decisions block what.
Depends on: [design program](../planning/design-program.md), each module specification's section N, [decisions](../decisions.md), [roadmap](../implementation-plan.md), [design validation report](../archive/design-validation-report.md).
Authoritative for: the consolidated readiness view. Each item's detail stays in its owning document; module checklists (section N) remain the source for their module.

## In plain terms

- **The MVP design is complete and accepted (D42).** Every MVP module is specified and approved, every requirement traces to tests and a chore, and the documents agree with each other (Phases 1–8).
- **Building is blocked by owner decisions, not by missing design.** The next chore, M03-C01, waits on accepting four baseline decisions (D01, D02, D14, D22) and setting one number (how many workspaces one person may own).
- **Real deployment and real customers wait on further decisions**: hosting and email provider, trusted-proxy handling, two Identity gaps, and the legal questions on retention and jurisdiction.
- **The post-MVP design is not complete.** Only the platform blocks and lead capture are specified and approved; the other sessions are tracked in the [post-MVP plan](../implementation-plan.md).

## 1. Design readiness

The design brief's definition of done (formerly the checklist in the [design program](../planning/design-program.md#brief-completion-checklist)). ✅ done · 🟡 done with recorded open items · ⬜ not done.

| Item | State | Evidence | Remaining |
|---|---|---|---|
| Complete product scope approved | ✅ | [scope](../product/scope.md), D24 | — |
| MVP and future features separated | ✅ | Release classes and Post-MVP roadmap in [scope](../product/scope.md#post-mvp-roadmap), D24, D41 | — |
| Global domain model approved | ✅ | [domain model](../architecture/domain-model.md), Phase 2 | — |
| All module boundaries defined | ✅ | [module registry](../architecture/module-registry.md), [charters](../modules/post-mvp-charters.md) (D37) | — |
| Data ownership established | ✅ | [database design](../database-design.md#who-owns-which-tables), section F of each specification | — |
| Cross-module dependencies validated | ✅ | Registry dependency matrix; [validation report part 1](../archive/design-validation-report.md) (D40); `pnpm architecture:check` for built code | — |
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
| Implementation milestones dependency-ordered | ✅ | [roadmap](../implementation-plan.md), D41 | — |
| Claude Code and agent instructions established | ✅ | [AGENTS.md](../../AGENTS.md), [CLAUDE.md](../../CLAUDE.md), [session handoff](session-handoff.md), [change management](change-management.md) (D42) | — |
| No unresolved implementation-critical decisions | ⬜ | §3 and §4 | Owner decisions in §4 |
| Final architecture consistency review passed | ✅ | [Validation report](../archive/design-validation-report.md) part 1 (D40) and part 2 (D42) | — |

## 2. Module readiness

From each specification's section N. A module is **Ready** when every box its next milestone needs is checked.

| Module | Specification | Readiness | Waiting on |
|---|---|---|---|
| Identity | Approved (D30), built in M02 | Built; changes planned in M03, M07 | D04, D11, D23; I-1 and I-2 before production; account deletion (legal) |
| Tenancy | Approved (D30) | Ready | — |
| Audit | Approved (D32) | Ready | — (built from M03-C03) |
| Platform | Approved (D32, D35, D37); post-MVP blocks §12–§19 approved (D117) | Ready for M03; post-MVP blocks built in M12 | For M11: W10 and backup location (D08) |
| Customers | Approved (D33) | Ready (2026-12-05) | — (D03 accepted, D52; M03 complete, D49) |
| Leads | Approved (D33) | Ready (2026-12-05) | — (D03 accepted, D52; M03 complete, D49) |
| Sales | Approved (D34) | Blocked | D05; M04 complete (D03 accepted, D52) |
| Engagement | Approved (D35) | Blocked | D06, D07; M05 complete |
| Analytics | Approved (D36) | Blocked | D05 confirmed; M07 complete |
| Integrations | Approved (D119, amended D123, D125, D127) | Ready for M13 once M12-C01 to C05 exist | API key lifetime and per-key limits (S8b) and provider brand marks are `[OPEN]`; neither blocks M13 |
| Acquisition | Approved (D121, amended D123, D125, D127) | Ready for M13-C05 to C07 once M12-C01 to C03 and M13-C01, C02 exist | Inbound payload retention (W10), not blocking |
| Customization | Proposed (D129) | Not ready: needs the owner to accept D129; then M14 | See [consistency review §5](../planning/post-mvp-consistency-review.md#5-still-open) |
| Data transfer | Proposed (D130) | Not ready: needs the owner to accept D130; then M15 | See [consistency review §5](../planning/post-mvp-consistency-review.md#5-still-open) |
| Files | Accepted (D132, D150) | M17-C02 built (D199) | See [consistency review §5](../planning/post-mvp-consistency-review.md#5-still-open) |
| Notifications | Proposed (D132) | Not ready: needs the owner to accept D132; then M17 | See [consistency review §5](../planning/post-mvp-consistency-review.md#5-still-open) |
| Conversations | Proposed (D133) | Not ready: needs the owner to accept D133; then M18 (Gmail and Microsoft adapters also need verification notes) | See [consistency review §5](../planning/post-mvp-consistency-review.md#5-still-open) |
| Automation | Accepted (D135, D150) | Built in M20 (D186 to D189); the runaway numbers, a daily limit for scheduled rules (D187), run history retention (90 days now, D188) and 100 members per routing rule (D189) are `[OPEN]` | See [consistency review §5](../planning/post-mvp-consistency-review.md#5-still-open) |
| Sales operations | Accepted (D136, D150) | M21-C01 to C04 built (D196 to D198, D201); spike S-B passed | See [consistency review §5](../planning/post-mvp-consistency-review.md#5-still-open) |
| Extensions to approved modules (Tenancy, Customers, Platform, Acquisition, Integrations, Leads) | Proposed sections (D131, D132, D134) | Not ready until accepted | As above |
| Billing | Accepted (D140, D150, D190) | M24 built with sample plans and Stripe in test mode (D191, D194, D195) | plans, prices, country of registration; see [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |
| Calendar | Proposed (D142) | Not ready: needs D142 accepted; then M26 | calendar verification notes; see [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |
| Marketing | Proposed (D143) | Not ready: needs D143 accepted; then M27 | consent law (W10), email provider; see [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |
| Support | Proposed (D144) | Not ready: needs D144 accepted; then M28 | none blocking; see [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |
| Assistant | Proposed (D147) | Not ready: needs D147 accepted; then M31 | AI provider data terms; see [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |
| Sites | Proposed (D148) | Not ready: needs D148 accepted; then M32 | pages domain (D08); see [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |
| Expansion sections (Identity MFA, Conversations WhatsApp, Sales operations invoices, Analytics team report, Integrations webhooks) | Proposed (D139, D141, D145, D146) | Not ready: needs D139, D141, D145, D146 accepted; then M23, M25, M29, M30 | WhatsApp verification; jurisdiction for invoices; see [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |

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
| M12 post-MVP foundation | M11 complete for M12-C01 and the chores that follow it (C02 to C04, C06); M12-C05 has no prerequisite; C07 before saved views (S2) | Inbound payload retention (W10) for the expiry step of C03; `SECRET_KEYS` in the deployment secrets for C04 |
| M13 lead capture | M12-C01 to C05 complete | Provider developer accounts and app approval for live adapter tests ([post-MVP plan §4](../implementation-plan.md#start-now-no-specification-needed)) |
| M14 customization | D129 accepted; M12 complete; spike S-A for custom values | See [consistency review §5](../planning/post-mvp-consistency-review.md#5-still-open) |
| M15 data transfer | D130 accepted; M14 | See [consistency review §5](../planning/post-mvp-consistency-review.md#5-still-open) |
| M16 workspace W1 | D131 accepted; M14; independent review of CAP-042 before its last chore | See [consistency review §5](../planning/post-mvp-consistency-review.md#5-still-open) |
| M17 files and notifications | D132 accepted; M12; spike S-E (scanner sizing) | See [consistency review §5](../planning/post-mvp-consistency-review.md#5-still-open) |
| M18 conversations | D133 accepted; M17; provider verification notes for M18-C04 and C05 | See [consistency review §5](../planning/post-mvp-consistency-review.md#5-still-open) |
| M19 capture and API | D134 accepted; M13, M18 | See [consistency review §5](../planning/post-mvp-consistency-review.md#5-still-open) |
| M20 automation | D135 accepted; M19 | See [consistency review §5](../planning/post-mvp-consistency-review.md#5-still-open) |
| M21 sales operations | C01 to C04 done (D196 to D198, D201), approved 2026-12-31 | See [consistency review §5](../planning/post-mvp-consistency-review.md#5-still-open) |
| M22 release readiness | C01 (D202) and C02 (D204) done, approved 2026-12-31; D137 accepted; M14 to M21 | See [consistency review §5](../planning/post-mvp-consistency-review.md#5-still-open) |
| M23 MFA | D139 accepted; M22 (or M12, by the owner's choice) | See [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |
| M24 billing (built right after M12, D149) | Built (D191, D194, D195); a trial run: Stripe test keys; real charging: prices, tax, country | See [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |
| M25 WhatsApp | D141 accepted; M23; verification note | See [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |
| M26 calendar | D142 accepted; M25; verification notes | See [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |
| M27 marketing | D143 accepted; M26; consent law, email provider | See [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |
| M28 support | D144 accepted; M27 | See [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |
| M29 invoices | D145 accepted; M28; jurisdiction | See [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |
| M30 team report and webhooks | D146 accepted; M29 | See [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |
| M31 assistant | D147 accepted; M30; AI provider terms | See [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |
| M32 sites | D148 accepted; M31; pages domain (D08) | See [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |
| M33 expansion release readiness | M32 done | See [consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |

## 4. Owner decisions, in the order they block

| # | Decision | Blocks | Where |
|---|---|---|---|
| 1 | Approve M02-C04. **Done 2026-12-05 (D44)** | Closing M02 | [review log](../review-log.md) |
| 2 | Accept or change D01 (shared schema and RLS), D02 (fixed roles), D14 (bounded contexts), D22 (shared pool). **Accepted 2026-12-05 (D44)** | M03-C01 | [decisions](../decisions.md) |
| 3 | Set the per-user cap on owned workspaces (W3). **Set to 10 on 2026-12-05 (D45)** | M03-C01 | [Tenancy BR-TEN-022](../modules/tenancy/specification.md) |
| 4 | Choose hosting, domain and budget (D08); accept D23. **Azure `Standard_B2ats_v2`, Singapore, `staging-f.jocode.live`, free credits; D23 accepted 2026-12-05 (D48). Backup storage and alert channel still open** | M03-C05 deploy, M10 | [deployment](../architecture/deployment.md) |
| 5 | Accept D03 (unique contact email, one currency). **Accepted 2026-12-05 (D52)** | M04 | [decisions](../decisions.md) |
| 6 | Accept D05 (current-state reports, stage probabilities). **Accepted 2026-12-07 with architectural constraints (D64)**; confirm the report definitions again before M08 | M05; confirmed again before M08 | [decisions](../decisions.md) |
| 6a | Accept D50 (a stage blocks archiving only while it holds open deals). **Accepted and applied 2026-12-05; open items decided 2026-12-07 (D64)**: `STAGE_HAS_DEALS` reports `openDealCount`; closed columns group by category, including archived stages. How per-stage reports show archived stages is decided by D94 | M08-C04 | [Sales §J](../modules/sales/specification.md#j-ui-and-ux), [Analytics §E](../modules/analytics/specification.md) |
| 7 | Accept D06 (onboarding task) and D07 (outbox and queue); choose the email provider (D11) | M07 | [decisions](../decisions.md) |
| 8 | Decide Identity gaps I-1 and I-2 | M10 production | [Identity §I](../modules/identity/specification.md#i-authorization-and-security) |
| 9 | Jurisdiction, data retention, account deletion; erasure waiting period (W10) | M11 and real customers | [security](../security.md), [workflows W10](../workflows/README.md) |
| 9a | `[OPEN]` Owner-approved privacy policy and terms of service for the public site. See item 21 for pricing | Publication of the policies | [D221](../decisions.md) |
| 10 | Review D13 cutover; accept D04, D09–D12, D18, D19, D21 | Nothing immediately; the build already follows them | [decisions](../decisions.md) |
| 11 | Target segments (D20); vision targets and business model | Post-MVP prioritization, billing | [vision](../product/vision.md#open-questions-for-the-owner) |
| 12 | Accept or reject D51 (configurable lead statuses inside fixed categories) as a Post-MVP capability; if accepted, choose its transition model, limits and wave | Post-MVP only; the MVP keeps BR-LEA-013 | [decisions](../decisions.md) |
| 13 | Accept or reject D58 (sign-up inside the invitation), including its forwarded-link risk; if accepted, place its chore | Nothing blocked; the invitation onboarding fix waits on it | [decisions](../decisions.md) |
| 14 | Whether contact list search should also match phone numbers (D59 was accepted 2026-12-06) | Nothing; decide by M04-C04 (basic filters) | [review log](../review-log.md) |
| 15 | Accept or reject D60 (one input-field table per write operation, Customers table applied) and decide how a form marks a group rule such as "first or last name" | Leads, Sales, Engagement and Tenancy input tables; the contract drift test and form helper | [decisions](../decisions.md#d60--one-input-field-table-per-write-operation--2026-12-06), [Customers §G](../modules/customers/specification.md#input-fields) |
| 17 | Complete or remove the records created before D62 (one contact and one lead in the local database), then add the D62 database checks for contacts and leads | Nothing blocked; the API already enforces D62 | [decisions](../decisions.md), [Customers §F](../modules/customers/specification.md#f-database-design) |
| 18 | Inbound payload retention for webhooks and forms (W10; recommendation 7 days) | M12-C03's payload expiry step only | [Platform §18](../modules/platform/specification.md#18-inbound-ledger-b7-req-plt-026) |
| 19 | Accept or change the post-MVP batch D129 to D137 (D128), including the recommendations applied in its §4 | M14 to M22 | [Consistency review](../planning/post-mvp-consistency-review.md) |
| 20 | Accept or change the expansion batch D139 to D149 (billing now right after M12) | M23 to M33 | [Consistency review §7](../planning/post-mvp-consistency-review.md#7-expansion-batch-d138) |
| 21 | **Prices decided 2027-01-02 (D254):** 0, 15 and 29 USD per seat a month. Still open: limits (also on records), yearly prices, how the free plan starts after a trial, trial and grace; the country the business is registered in (the provider is Stripe, D192) | M24 | [Billing](../modules/billing/specification.md) |
| 22 | **Lead lists of about 90,000 visible leads (D159). Solved 2026-12-24:** spike S-A passes, every p95 under 200 ms on the same laptop (before: up to about 480 ms). JIT is off now (D204) | Nothing any more | [D204](../decisions.md), [review log](../review-log.md) |
| 23 | Tags per workspace: built as 500, archived ones included (D160, BR-CFG-009 `[OPEN]`). Confirm or set another limit | Nothing blocked | [D160](../decisions.md) |
| 24 | Files (D199). **Scanner decided 2026-12-23:** ClamAV on the same host. Still to confirm: 25 MiB for one file and 5 GiB for one workspace; the release server now needs about 4 GiB of memory | Nothing blocked | [D199](../decisions.md) |
| 25 | Google app for Gmail (D177): register the app, then pass Google's review and its yearly third-party security assessment for reading mail. Until then only test users can connect, for 7 days at a time | Customers connecting Gmail; no chore | [Gmail note](../integrations/providers/gmail.md) |
| 26 | Microsoft app for Outlook mail (D178): register the app and become a verified publisher. Without it, members of many organizations cannot approve Folio themselves | Customers connecting Microsoft 365; no chore | [Microsoft note](../integrations/providers/microsoft.md) |
| 27 | **Private mail and conversations (D202, High). Decided and built 2026-12-24 (D203):** a personal mailbox matches only records its owner can see, and a new record gets an existing conversation as a suggestion, not a link | Nothing any more | [D203](../decisions.md) |
| 28 | API keys of a member who left or is no longer Admin keep working (D181). Recommended: keep them, and list them for the Owner when that member is deactivated or demoted | M22-C03 | [D202](../decisions.md) |
| 29 | An import's dry run says "already in Folio" also for leads and companies the importer cannot see (BR-DAT-007). Recommended: keep, as it prevents duplicates and names nothing | Nothing blocked | [D202](../decisions.md) |
| 30 | Seats reduced on Stripe's page below the number of active members. Recommended: the workspace keeps working and nobody can be added until seats fit | Nothing blocked | [D202](../decisions.md) |
| 31 | Large imports miss their targets on the development laptop: 10,000 rows take about 4.5 minutes to check (target 1) and 5 to commit (target 3). Each row needs about 16 short trips to the database, and none is slow by itself. Recommended: measure on the production host first; then, if needed, work on rows in groups | Nothing blocked | [D204](../decisions.md) |
| 32 | The header's search takes up to 0.6 s with 200,000 emails (target 0.3 s). It reads the words of every email, because row security keeps PostgreSQL from using a text index. Choose: accept it, search emails only in the Inbox, or let a narrow database function use an index (touches tenant isolation) | Nothing blocked | [D204](../decisions.md) |
| 33 | **Platform admin (D205). Accepted 2026-12-24** with every recommended answer; phase 1 (M34-C01 to C07) approved 2026-12-26, phase 2 (C08 to C11, with D232) approved 2026-12-31 after `pnpm billing:stripe-check` passed, phase 3 (C12 to C15) approved the same day. Decided 2026-12-29 (D229): add-ons and online changes, pauses, disputed payments (built and approved: D233, with the notices to staff, D234 and D235), the unused columns of `billing_plans`. Still open: your real plans and prices (needed before real charging); retention (O9, with item 9) | M34 | [Operator console §N](../modules/operator-console/specification.md#n-readiness) |
| 34 | Google app for calendars (D242): its own settings, apart from Gmail. The free and busy scope and Folio's own calendar are enough | Members linking a Google calendar; no chore | [D242](../decisions.md) |
| 35 | Microsoft app for calendars (D242): its permission covers the whole calendar, because no narrower one was found. Accept it, or offer Google only | Members linking an Outlook calendar; no chore | [D242](../decisions.md) |
| 36 | Open points of two-step sign-in, calendar, booking pages, tickets and webhooks (D240 to D248). Each has a working default | Nothing blocked | [Decisions](../decisions.md) |
