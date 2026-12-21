# Design validation report

> **Archived 2026-12-21 (D149).** Kept as a record. Do not plan or build from it: the [implementation plan](../implementation-plan.md) and the module specifications are current.

Status: Part 1 (consistency review, design program Phase 6) approved 2026-12-04; packages A–D applied (D40). Part 2 (eight reviewer perspectives, design program Phase 8) approved 2026-12-05; packages E and F applied (D42).
Purpose: evidence that the approved documents agree with each other, and a list of the corrections needed where they do not.
Depends on: every approved document listed in the [documentation map](../README.md#document-map), decisions D15–D39.
Authoritative for: Phase 6 and Phase 8 findings (`V-*`) and the proposed correction packages. The corrections themselves are applied to their owning documents after approval.

## In plain terms

Thirty-odd documents were checked against each other: by script where a rule can be checked mechanically (IDs, links, references, coverage), and by reading where it needs judgement (who calls whom, what each screen needs). The design holds together. No business rule contradicts another, every requirement maps to a module, and the modules depend on each other in one direction. The review found 24 items to correct. Most are bookkeeping: questions answered later are still marked open in older documents. Seven are real design gaps: missing capabilities, one layering violation, one status-code inconsistency and one screen nobody can reach. None changes an approved business rule, but each changes an approved document, so the corrections need your approval.

## 1. Automated checks

Run on commit `4d773f1` across `docs/`, `CLAUDE.md`, `AGENTS.md` and the root README.

| Check | Result |
|---|---|
| Relative links and heading anchors resolve | 0 problems |
| Every table row has the same number of cells as its header | 0 problems |
| Every `AC-*` cited anywhere is defined in its module's criteria | 0 undefined |
| Every `TC-*` cited in criteria is defined in its specification | 0 undefined |
| Operation IDs unique across all specifications | 100 operations, 0 duplicates |
| Every error code has one HTTP status | 1 conflict: `INVALID_TRANSITION` (V-04) |
| Every capability a module uses is offered by its owner | 3 gaps (V-01 to V-03) |
| Every functional requirement has at least one criterion | 6 without a direct criterion (V-15 to V-17; three covered elsewhere and only need citing) |
| Every workflow criterion is cited by a module criterion | 6 of 63 uncited (V-15 to V-17) |
| `[OPEN]` markers still in accepted documents | About 30 already answered by later decisions (V-18); the rest are genuinely open (§3) |

## 2. Findings

Severity: **High** blocks the milestone named; **Medium** must be fixed before its milestone; **Low** is wording or bookkeeping.

### Contracts between modules

| ID | Severity | Finding | Proposed correction |
|---|---|---|---|
| V-01 | High (M06) | Engagement calls `assertVisible` on Leads to check activity and task targets, but the Leads specification offers no `assertVisible` | Add `assertVisible(uow, actor, leadIds)` to Leads section H |
| V-02 | Low | Engagement offers `taskCountsFor` and activity aggregates "for Analytics", which never uses them | Remove them (no speculative contracts, as D28 does for events) |
| V-03 | Medium (M07) | Platform §9 calls each owner's `purgeExpired`, but Identity, which owns sessions and tokens, does not offer it | Add `purgeExpired` to Identity section H |
| V-04 | Medium (M04) | `INVALID_TRANSITION` is 400 in Leads and 409 in Engagement | Use **409** everywhere: whether a transition is allowed depends on the record's current state, which is a conflict, not malformed input. Update Leads section G and AC-LEA-008, AC-LEA-010 |
| V-05 | High (M06) | Engagement, Analytics and Sales need the workspace's timezone, currency and phone region, but Tenancy offers no capability to read settings | Add `workspaceSettings(uow, workspaceId)` to Tenancy section H |
| V-06 | High (M07) | Reminder delivery must email the assignee, but `describeMembers` shows emails only to Owners and Admins (REQ-TEN-011); no capability gives a system delivery job the address | Add `deliveryAddress(uow, membershipId)` to Tenancy section H, callable only from registered delivery handlers, returning the address of an Active member and nothing else; covered by a test that controllers cannot reach it |
| V-07 | High (erasure chore) | Platform §10 emails the requester "with the address from Identity", but Platform sits below Identity and may not call it (D27) | Tenancy registers an erasure-completion callback with the runner (same pattern as purgers); Tenancy, which may use Identity, sends the email |
| V-08 | Medium (M03) | Each module lists its own permissions, but Tenancy's single `can(actor, permission)` needs the complete role-to-permission table, and Tenancy may not import other modules | Tenancy holds the complete table as data (D02 makes Tenancy the owner of permission decisions); module specifications reference its IDs; a test fails if a controller uses a permission missing from the table |
| V-09 | Low | The registry's dependency matrix lacks the TA-2 rows (Engagement → Customers `contactIdsForCompany`, Engagement → Sales `dealIdsFor`) and the Analytics query, search and aggregate rows from D36 | Add the rows |

### Behaviour and screens

| ID | Severity | Finding | Proposed correction |
|---|---|---|---|
| V-10 | High (erasure chore) | `listMyWorkspaces` hides workspaces awaiting erasure (AC-TEN-009), but their Owners must reach the cancel page (BR-TEN-023). An Owner who closes the tab can no longer cancel | List them for Owners only, flagged `erasureRequested` with the due time; the switcher opens the cancel page. Amend AC-TEN-009 |
| V-11 | Low | A new workspace's empty board invites the user to "Create your pipeline" (WF-01), but only Owners and Admins may create one | Managers and Reps see "No pipeline yet. Ask an Owner or Admin to set one up." Add a criterion to Sales |
| V-12 | Low | The glossary leaves open whether completing a task logs an activity; the Engagement specification never settles it | Settle: no. Timelines show activities only (BR-ENG-023) and the task panel shows completed tasks |
| V-13 | Low | User-scoped idempotency rows keep a workspace-creation response, including the workspace name, for up to 24 hours after that workspace is erased | Accept: rows expire within 24 hours (Platform §9). State it in the erasure section |
| V-14 | Low | The event catalog still lists `tenancy.workspace-erasure-requested` as a candidate event consumed by purge handlers; Platform §10 instead uses a scheduled job and registered purgers | Remove the candidate; point to Platform §10 |

### Coverage

| ID | Severity | Finding | Proposed correction |
|---|---|---|---|
| V-15 | Medium (erasure chore) | REQ-TEN-015 (request and cancel erasure) has no Tenancy criteria for password re-entry, the typed name, the confirmation email or member access while pending (WF-17.AC4) | Add AC-TEN-053 to AC-TEN-056 |
| V-16 | Medium (M06) | REQ-ENG-010 (audit every change) has no criterion; Leads lacks the Manager case of WF-06.AC3 (self-assigning an unassigned lead) | Add AC-ENG-037 (audit entries without description text, rollback) and AC-LEA-033 |
| V-17 | Low | Covered elsewhere but uncited: REQ-PLT-014 (by AC-ANL-003 to 006 and 012), REQ-CUS-009 (by AC-LEA-022, 025), REQ-LEA-010 (by AC-ENG-008), WF-15.AC3 (AC-ANL-024), WF-16.AC4 (AC-TEN-018, AC-CUS-010), WF-17.AC2 and AC3 (AC-PLT-028, 030) | Add the citations |

### Documents describing the same thing twice

| ID | Severity | Finding | Proposed correction |
|---|---|---|---|
| V-18 | Low | About 30 `[OPEN]` markers in the accepted domain model, glossary, workflows, event catalog and Identity specification were answered by later decisions (D29, D30, D33–D35) but still read as open | Replace each with the answer and a pointer, as listed in §3 |
| V-19 | Medium (M03) | The [database design](../database-design.md#columns) field table now disagrees with the module specifications: `relationship_role` vs `relationship_label`, `created_by` vs `author_membership_id`, `assigned_to` vs `assignee_membership_id`, `changed_by` vs `changed_by_membership_id`; its table list lacks `event_handler_failures` and `erasure_ledger` and still places idempotency in M05 | Make module specifications section F the single source for columns; the database design keeps conventions, the ownership table (updated) and index rules, and links to section F |
| V-20 | Low | The [API contracts](../api-contracts.md#planned-routes) "Planned routes" table repeats, in less detail, what module specifications section G now fix | Replace the table with links to each module's section G |
| V-21 | Low | The workflows index (W10) says purges run in "reverse layer order"; the correct rule is foreign-key order (Platform §10) | Fix the wording |
| V-22 | Low | The glossary calls the deal-contact label a "relationship role" with open values; Sales settled a free-text "relationship label" | Rename the term and close it |
| V-23 | Low | The domain model's invitation and workspace lifecycles still mark revocation and erasure states as proposals; both were accepted (D29, D25, TA-4) | Update the lifecycle table |
| V-24 | Low | The [current-state assessment](current-state.md) still lists findings later fixed or decided (F05 records, F09 tech table, F10 threat model, F11–F15) | Leave it unchanged as a Phase 0 snapshot; add one line pointing to this report for their status |

## 3. Open items answered elsewhere (for V-18)

| Item | Where still marked open | Answered by |
|---|---|---|
| Disqualified status spelling | Glossary, domain model | `DISQUALIFIED` (Leads §F, D33) |
| New → Qualified skip; steps back | Domain model | BR-LEA-013 (D33) |
| Disqualification reason format; lead source values; lead required fields | Glossary, workflows | BR-LEA-014, 012, 010 (D33) |
| Lead-to-contact field mapping | Glossary | W9 (D29), BR-LEA-018 |
| Inviting an address that already has a user | Glossary | WF-02 (D29): sign in and accept |
| Team manager must hold the Manager role | Glossary | W6 (D29) |
| Deactivated member stays in teams; membership reactivation | Domain model | W7, W5 (D29) |
| Default pipeline seeded at workspace creation | Domain model §6 | W1 (D29): no |
| Restoring archived records | Glossary, domain model | BR-CUS-018 (D33) and the restore operations in Leads and Sales |
| Deal created directly as Won or Lost | Domain model, workflows | BR-SAL-014 (D34): no |
| Closing amount default; reorders audited | Workflows | BR-SAL-016, 018 (D34) |
| Deal-contact roles | Glossary | BR-SAL-017 (D34) |
| Task visibility; task reopening; activity editing; logging rights | Glossary, domain model, workflows | BR-ENG-014, 016, 012, 011 (D35) |
| Reminder recipient; onboarding task details | Glossary, workflows, event catalog | BR-ENG-018, 020 (D35) |
| Purge periods | Domain model, event catalog, Identity | Platform §9 (D35) |
| Lead duplicate hints | Domain model §9 | W8 (D29) |

Items that remain genuinely open: data retention and jurisdiction, user account deletion, success-measure targets and business model (vision), MVP segments (D20), the owned-workspace cap (W3), the erasure waiting period (W10), hosting and email provider (D08, D11), and the Post-MVP charters' own questions.

## 4. What was checked and found consistent

- Every MVP requirement R01–R14 maps to at least one module requirement; R15 maps to the deployment document and CI.
- The dependency order (D27) holds in every section H except V-07.
- Every domain invariant in the domain model has an enforcing module and at least one criterion.
- Every event in the catalog has a producer and an approved consumer (D28); every consumer deduplicates.
- Visibility rules in the domain model §4 match every module's permission matrix, including the corrected self-claim rule (D33).
- Money, dates, phone and email rules in module specifications match the validation standards.
- Threat-model sections 3–3e cite criteria that exist.

## 5. Proposed correction packages

| Package | Contains | Changes a rule? |
|---|---|---|
| **A — bookkeeping** | V-02, V-09, V-14, V-17, V-18, V-21, V-22, V-23, V-24 | No |
| **B — contracts and behaviour** | V-01, V-03 to V-08, V-10 to V-13 | No business rule changes; adds capabilities, fixes one status code, one layering fix, two screen states |
| **C — coverage** | V-15, V-16 | Adds criteria only |
| **D — single source** | V-19, V-20 | Moves column and route detail to module specifications; no rule changes |

All four packages were approved and applied on 2026-12-04 (D40). Phase 6 is closed; Phase 7 (implementation planning) follows.

---

# Part 2: Reviewer perspectives (design program Phase 8)

## In plain terms

The whole design was read again from eight points of view, each asking one question: would this person find what they need, and would it work for them? The design passes. Fourteen findings (V-25 to V-38) remain. Two matter before any server exists: staging and production must also wait for the trusted-proxy decision (D23), and the documents disagree on whether "production" means "demo" or "real customers". Five feature modules also lack a written CSRF criterion although their specifications require the protection. The rest are stale statuses, missing screen rows, and check scripts that live outside the repository. Nothing changes a business rule.

The design brief that named the eight perspectives is not in the repository. The set below is the conventional one and is an assumption the owner can change.

| # | Perspective | Question asked |
|---|---|---|
| 1 | Product owner | Can I see what I am getting, what it costs and what I must decide? |
| 2 | End user (UX and accessibility) | Is every screen a user needs specified, with its states? |
| 3 | Architect | Do boundaries, dependencies and decisions hold together? |
| 4 | Security | Is every gate in place before the exposure it guards? |
| 5 | Data | Is every table owned, specified once and scheduled? |
| 6 | QA | Can every claim be checked, repeatably, by someone else? |
| 7 | Operations | Can it be deployed, observed, restored and erased safely? |
| 8 | Implementing agent | Can a session with no memory start, do one chore correctly and hand off? |

## 6. Method

Automated, over `docs/`, `CLAUDE.md`, `AGENTS.md` and `README.md` (scripts outside the repository, see V-31): links and anchors (60 files, 0 problems); `[OPEN]` markers (all remaining ones are genuine open questions except V-27); status lines of every document; readiness checklists (section N) of every module; the traceability check from Phase 7 (288 criteria, 0 orphans). By reading: each perspective's question against the documents a person in that role would open first.

## 7. Findings

| ID | Perspective | Severity | Finding | Proposed correction |
|---|---|---|---|---|
| V-25 | Security, Operations | High | D23 (trusted-proxy list) is "required before any deployment", but the staging chore M03-C05 lists only D08 as its prerequisite (roadmap M03, prompt.md). Staging without it would rate-limit every client as the proxy's address (finding F18) | Add D23 to M03-C05 and M10 prerequisites |
| V-26 | Security, Product owner | Medium | "Production" means two things. The [deployment](../architecture/deployment.md) document says production is "Real customers, M10"; the roadmap says M10 is a demonstrable MVP and real customers come only after M11. The Identity specification puts I-1 and I-2 "before production"; the roadmap's release checklist puts them "before real customers" | Production is the deployed MVP from M10 (demo data only); real customers only after the M11 gate. I-1, I-2 and D23 are decided before M10-C04, as the Identity specification says. Update the deployment environment table and the roadmap M10 prerequisites |
| V-27 | Product owner | Low | [vision](../product/vision.md) and [glossary](../product/glossary.md) still say "Draft for owner review" although Phase 1 was approved (D24); [requirements](../requirements.md) calls the vision "in review" | Status lines: approved (D24), open questions remain `[OPEN]` |
| V-28 | Product owner | Low | The README's "Waiting on you" list repeats items (D01–D14 twice, hosting twice) and is ordered differently from the decision log | Replace with the top items and link the single ordered list in [readiness checklist §4](../governance/readiness-checklist.md#4-owner-decisions-in-the-order-they-block) |
| V-29 | End user | Low | The [screen map](../ui-design.md#screens) omits invitation acceptance (M03), the unassigned onboarding tasks tab (M07), header search and the filter builder (M08), and the erase-workspace and cancel pages (M11). Each is specified in its module's section J | Add the rows |
| V-30 | Data | Low | [Database design](../database-design.md) says "4 of 24 tables" but lists 26; `erasure_ledger` is scheduled "Before real customers" instead of M11 | Correct the count and milestone |
| V-31 | QA | Medium | The link and traceability checks that Phases 6–8 rely on, and that the [matrix](../planning/traceability-matrix.md) and [change management](../governance/change-management.md#5-checks-after-any-documentation-change) cite, exist only in an agent's scratch space. Nobody else can rerun them | Add a dependency-free `scripts/check-docs.mjs` (links, anchors, criterion ownership, test citations) and a `pnpm docs:check` command, as a separate tooling change after Phase 8 (the design program writes no code). Adding it to CI needs separate approval |
| V-32 | QA | Low | The M02 tests predate the test-ID rule ([testing](../testing.md#traceability)); their titles carry no `TC-IDN-*` IDs, so Identity's matrix rows cannot be checked by search | Accept; add the IDs to test titles when a chore next edits those files. Renaming does not change what a test checks |
| V-33 | Implementing agent | Medium | [AGENTS.md](../../AGENTS.md)'s required reading names `ui-design.md` (now a summary), omits the module specifications, registry, standards index and governance, and makes every chore read the whole 490-line decision log | Replace with the task-based reading order in [session handoff](../governance/session-handoff.md#what-to-read). Drafted in this phase |
| V-34 | Implementing agent, Architect | Low | [CLAUDE.md](../../CLAUDE.md) sends readers to architecture.md and database-design.md for module ownership (the registry is now authoritative), lists outdated open decisions, and has no rules for design sessions or for document conflicts | Update; drafted in this phase |
| V-35 | Architect | Low | The design program's "brief completion checklist" is entirely unchecked although Phases 1–7 are approved | Replace with a link to [readiness checklist §1](../governance/readiness-checklist.md#1-design-readiness) |
| V-36 | Data | Low | The Platform criteria header still says "Criteria for sections 7–10 are added when those sections are specified"; they were added (D35, D37) | Correct the header |
| V-37 | Architect | Medium (risk, not defect) | D01, D02, D14 and D22 remain Proposed although every specification and the built code rest on them, and they block M03 | Owner decision; first in [readiness §4](../governance/readiness-checklist.md#4-owner-decisions-in-the-order-they-block). No document change |
| V-38 | Security, QA | Medium | Every workspace operation requires a CSRF token and exact Origin (section G of each specification; [security gate](../security.md#security-gate-for-every-chore)), but only Identity (AC-IDN-008) and Tenancy (AC-TEN-050, from threat-model P-1) have a criterion. Customers, Leads, Sales, Engagement and Analytics have none, so the requirement has no named test in their chores | Add one criterion per module in the AC-TEN-050 form (missing token, wrong token, foreign Origin → 403, nothing changes), owned by the first chore with an unsafe operation: M04-C01, M04-C03, M05-C01, M06-C01, M08-C01. Adds criteria only |

## 8. What each perspective found sound

| Perspective | Checked and consistent |
|---|---|
| Product owner | Every MVP capability traces to an objective and a chore ([matrix](../planning/traceability-matrix.md)); estimate and pre-customer gate stated in the roadmap; Post-MVP order and entry conditions in [scope](../product/scope.md#post-mvp-roadmap) |
| End user | Every MVP module with screens has section J; empty, error, loading and conflict states have criteria (categories E, X, C); the 320–1440 px and keyboard checks apply to every screen through the [ui-ux.md](../ui-ux.md#performance-and-memory-acceptance) acceptance rules, with explicit criteria for the riskiest layouts (Customers lists, Sales board, Analytics keyboard); the frontend standard is one document |
| Architect | Dependency direction (D27) and the registry agree after V-07; cross-module writes stay with owners, including conversion; every event has a producer and consumer; no Post-MVP module is a dependency of an MVP chore |
| Security | Every threat-model section is accepted and cites existing criteria; every module that displays user text has a stored-XSS criterion; tenant isolation is tested at API, RLS and pool-reuse level; erasure is gated before real customers. CSRF criteria are missing outside Identity and Tenancy (V-38) |
| Data | Every table has one owner and one column definition (section F); idempotency, outbox, failure and ledger tables are scheduled in the milestone that first needs them; nothing is hard-deleted except by erasure |
| QA | 288 criteria, each naming a test case and owned by one chore; only two test cases (TC-PLT-011, TC-ANL-006) have no criterion, and both are assigned; tests run against real PostgreSQL, Redis and Chromium |
| Operations | Environments, secrets inventory, backup, restore with erasure re-application, alerts and runbooks are in [deployment](../architecture/deployment.md) and [observability](../standards/observability.md); staging precedes production |
| Implementing agent | Every chore line in [prompt.md](../implementation-plan.md) names its specification sections, criteria and prerequisites; generated files are listed; the one-chore review boundary is consistent across AGENTS.md, CLAUDE.md and prompt.md |

## 9. Proposed correction package

| Package | Contains | Changes a rule? |
|---|---|---|
| **E — readiness corrections** | V-25, V-26 (gates), V-27, V-28, V-29, V-30, V-35, V-36 (bookkeeping), V-32 (accepted as stated) | No business rule. V-25 and V-26 add decision prerequisites to chores, as the cited documents already require |
| **F — coverage** | V-38 | Adds five criteria (AC-CUS, AC-LEA, AC-SAL, AC-ENG, AC-ANL; next free numbers) and their chore assignments; re-run the traceability check |
| **Phase 8 drafts** | V-33, V-34: the AGENTS.md and CLAUDE.md changes in this phase | Agent instructions only |
| **Later tooling change** | V-31 | Adds a script and a package command; outside the design program |
| **Owner decision** | V-37 | — |
All part 2 packages were approved on 2026-12-05 (D42). Packages E and F and the Phase 8 drafts were applied; V-38's criteria are owned by the last chore that adds an unsafe operation in each module (the D41 ownership rule), not the first as proposed, with earlier chores testing their own operations. V-31 follows as a separate tooling change. The design program is closed.
