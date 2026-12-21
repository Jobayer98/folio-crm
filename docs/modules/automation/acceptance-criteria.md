# MOD-AUT Automation and routing: acceptance criteria

Status: Accepted 2026-12-21 (D135, D150).
Purpose: testable criteria for every Automation requirement.
Depends on: [specification](specification.md).
Authoritative for: `AC-AUT-*`. Test IDs (`TC-AUT-*`) are defined in specification section L.

## In plain terms

These checks prove that a rule does exactly what its author could do, once per trigger, explains every effect, and stops itself before it can loop or flood the workspace; and that routing gives each new lead to one eligible person, fairly, even under load.

Categories: **S** success, **V** invalid input, **A** unauthorized, **T** cross-tenant, **D** duplicate request, **C** concurrency, **M** missing record, **X** invalid state, **I** integration failure, **E** empty, **L** large data, **B** boundary, **R** recovery.

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-AUT-001 | Given a trigger or action not in the catalogue, a parameter outside its schema, more than 10 steps, or a 201st rule, when a rule is saved, then 400 `RULE_INVALID` naming the path or 409 `RULE_LIMIT` | 001 | TC-AUT-001, TC-AUT-002 | V, B |
| AC-AUT-002 | Given a saved version, then it never changes; a new save creates the next version, and a run started on the old version finishes on it | 001 | TC-AUT-002 | S |
| AC-AUT-003 | Given a Manager or Rep, when they create, change or activate a rule, then 403; a Manager can read rules and runs | 001 | TC-AUT-002 | A |
| AC-AUT-004 | Given an active rule on `lead.created` and the same event delivered twice, then exactly one run exists for that rule version and event | 002 | TC-AUT-003 | D |
| AC-AUT-005 | Given a condition that matched when the event was produced but not when the run starts, then the run is `SKIPPED`; given a condition referring to an archived field, then the run is `SKIPPED_INVALID`, the rule pauses with `CONDITION_INVALID`, and its author and Admins are notified | 003 | TC-AUT-003 | X |
| AC-AUT-006 | Given a matching record, then each step runs in order through the owner's command as an `AUTOMATION` principal and is audited with the rule and run IDs | 004 | TC-AUT-003 | S |
| AC-AUT-007 | Given a step that fails, then later steps do not run, the run is `FAILED` with the step's code, earlier effects stay, and a retry runs only the steps not recorded | 004 | TC-AUT-003 | I, R |
| AC-AUT-008 | Given a step needing a permission outside the version's ceiling, then it fails with `NOT_PERMITTED`; given an author deactivated or demoted, then the rule pauses with `AUTHOR_INACTIVE` and no further runs start | 005 | TC-AUT-003 | A, X |
| AC-AUT-009 | Given two rules that trigger each other, then runs stop at depth 3 with `DEPTH_LIMIT`; repeated triggers on one record within 60 seconds are `COOLDOWN`; a rule over 300 runs in an hour pauses with `RATE_EXCEEDED` and Admins are notified | 006 | TC-AUT-004, TC-AUT-007 | L, B |
| AC-AUT-010 | Given a dry run on a visible record, then the response lists whether it matches and each step's planned effect or failure, and no record, run, audit entry or event is written; a record the caller cannot see returns 404 | 007 | TC-AUT-003, TC-AUT-008 | S, A |
| AC-AUT-011 | Given runs, then the history lists trigger, record, outcome and step results to members with `automation.read`, and a record's audit shows "By rule" with the run | 008 | TC-AUT-003 | S |
| AC-AUT-012 | Given a `relative-date` trigger of 3 days before `expectedCloseDate`, then each matching deal runs once on the right day in the workspace time zone, across pages of 500, and not again in the same period | 002 | TC-AUT-005 | S, L |
| AC-AUT-013 | Given routing rules, then a captured lead matching the second rule goes to that rule's member by its strategy; with no eligible member it goes to the fallback; the submission records `ROUTED` and the rule | 009 | TC-AUT-006 | S |
| AC-AUT-014 | Given round robin and 20 leads created concurrently, then turns are taken in order with no member skipped or repeated out of turn, and no lead goes to an inactive member | 009 | TC-AUT-006 | C |
| AC-AUT-015 | Given a public API create with `owner: "route"`, then the lead is created already assigned by routing in the same unit of work | 009 | TC-AUT-006 | S |
| AC-AUT-016 | Given the automation list, builder and run history, then loading, empty, error, paused and success states render at 390 and 1440 px, keyboard only | 008 | TC-AUT-008 | S |
| AC-AUT-017 | Given an erased workspace, then its rules, versions, runs, steps, routing rules and states are gone | 010 | TC-AUT-002 | R |
| AC-AUT-018 | Given the lead routing tab, then reorder, test with a lead and fallback render at 390 and 1440 px, keyboard only | 009 | TC-AUT-008 | S |
