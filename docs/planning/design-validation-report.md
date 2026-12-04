# Design validation report

Status: Part 1 (consistency review, design program Phase 6) drafted for owner review, 2026-12-04. Part 2 (eight reviewer perspectives) follows in Phase 8.
Purpose: evidence that the approved documents agree with each other, and a list of the corrections needed where they do not.
Depends on: every approved document listed in the [documentation map](../README.md#document-map), decisions D15–D39.
Authoritative for: Phase 6 findings (`V-*`) and the proposed correction packages. The corrections themselves are applied to their owning documents after approval.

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
| V-19 | Medium (M03) | The [database design](../database-design.md#fields-beyond-common-ids) field table now disagrees with the module specifications: `relationship_role` vs `relationship_label`, `created_by` vs `author_membership_id`, `assigned_to` vs `assignee_membership_id`, `changed_by` vs `changed_by_membership_id`; its table list lacks `event_handler_failures` and `erasure_ledger` and still places idempotency in M05 | Make module specifications section F the single source for columns; the database design keeps conventions, the ownership table (updated) and index rules, and links to section F |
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

Approving all four would let the corrections be applied in one reviewed change, after which Phase 6 closes and Phase 7 (implementation planning) starts.
