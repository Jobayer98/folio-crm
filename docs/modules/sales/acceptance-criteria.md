# MOD-SAL Sales: acceptance criteria

Status: Approved 2026-12-04 (D34); AC-SAL-042 added by D42 (V-38); AC-SAL-006 amended and AC-SAL-043 and AC-SAL-044 added by D50; AC-SAL-006, 010, 026 and 034 amended and AC-SAL-045 to AC-SAL-051 added by D64; AC-SAL-012 amended by D80.
Purpose: testable criteria for the Sales specification.
Depends on: [specification](specification.md), [sales lifecycle workflows](../../workflows/sales-lifecycle.md).
Authoritative for: `AC-SAL-*`. Categories as in the [Tenancy criteria](../tenancy/acceptance-criteria.md).

## In plain terms

These checks prove that pipelines always stay usable, that deals only move along valid paths, that concurrent drags never corrupt the board or its history, that money is exact, and that board totals only count what the viewer may see.

## Pipelines and stages

| ID | Criterion (Given / When / Then) | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-SAL-001 | Given an Owner, when they create a pipeline from the template, then it has six stages in order with the template probabilities and is audited | 001 | — | TC-SAL-001 | S |
| AC-SAL-002 | Given stages without a Lost stage, when a pipeline is created, then 400 and nothing is saved | 001 | — | TC-SAL-001 | V |
| AC-SAL-003 | Given a Won stage with probability 90, or an Open stage with 101 or −1, then 400; given an Open stage with 0 or 100, it is accepted | 002 | — | TC-SAL-001 | B |
| AC-SAL-004 | Given a stage, when its category change is attempted through any operation or directly in SQL with the app role, then it is refused | 002 | — | TC-SAL-001 | X |
| AC-SAL-005 | Given a Manager or Rep, when they create, edit or archive a pipeline or stage, then 403 | 001–003 | — | TC-SAL-001 | A |
| AC-SAL-006 | Given a stage holding one open, non-archived deal, when it is archived, then 409 `STAGE_HAS_DEALS` with `openDealCount` 1 (D64); given the only active Won stage, then 409 `LAST_STAGE_OF_CATEGORY` (D50) | 002 | — | TC-SAL-001 | X |
| AC-SAL-043 | Given a Won stage holding only closed deals and another active Won stage in the pipeline, when an Admin archives it, then it is archived, the deals keep their stage and close fields, their history is unchanged, and `listDeals` with `state=won` returns the same deals as before (D50) | 002 | — | TC-SAL-001 | S |
| AC-SAL-007 | Given a pipeline with one open deal, when it is archived, then 409 `PIPELINE_HAS_OPEN_DEALS`; with only closed deals, it is archived and those deals remain readable | 003 | — | TC-SAL-001 | X |
| AC-SAL-008 | Given 20 active pipelines, when a 21st is created, then 409 `LIMIT_REACHED`; likewise a 31st active stage | 001, 002 | — | TC-SAL-001 | B |
| AC-SAL-009 | Given two Admins editing the same pipeline from version 4, then one succeeds and the other gets 409 | 002 | — | TC-SAL-001 | C |

## Deals

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-SAL-010 | Given valid input, when a deal is created, then it exists with one history entry (sequence 1, kind `CREATED`, from no stage) and appears at the end of its column | 004, 008 | WF-12.AC1 | TC-SAL-002 | S |
| AC-SAL-011 | Given a Won or Lost stage, when a deal is created in it, then 400 `STAGE_NOT_OPEN` | 004 | — | TC-SAL-002 | X |
| AC-SAL-012 | Given amounts `-1`, `1.234`, `1e3`, `NaN` or `10000000000000000.00`, then 400; given `0` and `9999999999999999.99`, then they are stored exactly. Given an expected close date of `1999-12-31`, then 400; `2000-01-01` is accepted | 004 | WF-12.AC3 | TC-SAL-002 | B |
| AC-SAL-013 | Given two primary contacts, or 51 contacts, then 400 and nothing is saved | 004 | WF-12.AC2 | TC-SAL-002 | V |
| AC-SAL-014 | Given a contact or company the member cannot see, when it is attached, then 404 | 004 | — | TC-SAL-005 | A |
| AC-SAL-015 | Given the workspace's first deal, when it is created, then the currency is locked; when two first deals are created concurrently, both succeed and the lock is set once | 011 | WF-12.AC4 | TC-SAL-002 | C |
| AC-SAL-016 | Given a Rep, when they create a deal owned by another member, then 403 | 004 | — | TC-SAL-005 | A |
| AC-SAL-017 | Given an Admin and an unassigned deal, when they assign it to themselves, then 403 | 005 | — | TC-SAL-005 | A |
| AC-SAL-018 | Given a closed deal, when its amount is edited, then 409 `DEAL_CLOSED`; its title can still be edited | 005 | WF-14.AC3 | TC-SAL-003 | X |
| AC-SAL-019 | Given an archived deal, when the board, default lists and reports are loaded, then it is absent; `archived=true` lists it | 005 | — | TC-SAL-005 | S |

## Moves, closes, reopens

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-SAL-020 | Given a deal at version 3, when two members move it concurrently with version 3, then exactly one succeeds, the other gets 409, and history gains exactly one entry | 006 | WF-13.AC1 | TC-SAL-003 | C |
| AC-SAL-021 | Given a stage of another pipeline, when a deal is moved there, then 400 `STAGE_NOT_IN_PIPELINE`; a direct SQL update with the app role is rejected by the foreign key | 006 | WF-13.AC2 | TC-SAL-003 | X |
| AC-SAL-022 | Given neighbours that have since moved, when a reorder names them, then 409 `STALE_NEIGHBOUR` and the order is unchanged | 006 | — | TC-SAL-004 | C |
| AC-SAL-023 | Given 50 concurrent reorders in one stage, including forced rebalances, when they finish, then every deal has a distinct position and none is lost | 006 | WF-13.AC3 | TC-SAL-004 | C, L |
| AC-SAL-024 | Given 20 concurrent clients moving, reordering and configuring stages in one pipeline for one minute, then no request fails with a deadlock error after the bounded retry | 006 | — | TC-SAL-004 | C |
| AC-SAL-025 | Given a move to a Lost stage without a reason, or with a 501-code-point reason, then 400; with a reason, the deal closes with that reason, the closing amount and a history snapshot | 007 | WF-14.AC1 | TC-SAL-003 | B |
| AC-SAL-026 | Given a closed deal, when it is moved to another stage, then 409 `DEAL_CLOSED`; when reopened into an Open stage, then close fields are cleared, history gains a `REOPENED` entry, and earlier snapshots are unchanged | 007 | WF-14.AC3 | TC-SAL-003 | X |
| AC-SAL-027 | Given a stage with 10 deals of which a Rep can see 3, when the Rep loads the board, then the stage shows 3 deals and the count and sum of those 3 only | 012 | — | TC-SAL-005 | A |
| AC-SAL-028 | Given an open deal, when it is reopened, then 409 `DEAL_NOT_CLOSED`; given a reopen to a Won stage, then 400 `STAGE_NOT_OPEN` | 007 | — | TC-SAL-003 | X |
| AC-SAL-029 | Given a reorder within a stage, then no history entry and no audit entry are written; given a stage change, both are written | 008, 013 | — | TC-SAL-003 | S |
| AC-SAL-044 | Given an archived Open stage, when a deal is created in it, moved to it or reopened into it, then the request is refused with 400 `STAGE_ARCHIVED` and nothing changes (D50, D64) | 004, 006, 007 | — | TC-SAL-003 | X |
| AC-SAL-045 | Given a Won stage, when `updateStage` sets its probability to 99, or a Lost stage to 1, then 400 and nothing changes; given an Open stage, when its probability is set to 0, 37 or 100, then it is saved, and 101, −1 or 2.5 are 400 (D64) | 002 | — | TC-SAL-001 | B |
| AC-SAL-046 | Given a pipeline and a stage referenced by deals and history, when a direct `DELETE` on either is run with the application role, then it is refused; no API operation deletes a pipeline or stage; the stage's category cannot change (D64) | 002, 003 | — | TC-SAL-009 | X |
| AC-SAL-047 | Given history entries, when a direct `UPDATE` or `DELETE` on `deal_history` is run with the application role, then it is refused and the entries are unchanged; no API operation edits or removes one (D64) | 008 | — | TC-SAL-009 | X |
| AC-SAL-048 | Given a deal created at amount 100 in an Open stage of probability 25, when its amount is changed to 150, it is moved to a stage of probability 50, closed as Won with closing amount 140 and reopened into another Open stage, then its history has entries 1–5 of kinds `CREATED`, `AMOUNT_CHANGED`, `STAGE_CHANGED`, `WON`, `REOPENED`, each with the workspace, acting member, time, request ID, pipeline, stage, category, probability and amount after the change (`previous_amount` 100 on entry 2; closing amount 140 on entry 4); when the first stage's probability is then changed to 30, entry 1 still shows 25 (D64) | 008 | — | TC-SAL-003 | S |
| AC-SAL-049 | Given a deal change (create, amount change, move, close or reopen) whose history insert fails, then the deal, its audit entry, any outbox row and the history are all unchanged; given a title-only edit or an in-stage reorder, then no history entry is written (D64, BR-SAL-018) | 008 | — | TC-SAL-003 | R |
| AC-SAL-050 | Given deals closed as Won and Lost in stages that are then archived, when the board loads within 30 days of the close, then they appear in the Won and Lost columns with the stage name marked "Archived"; `listDeals` with `state=won` or `state=lost` returns them (D64) | 002, 012 | — | TC-SAL-005 | S |
| AC-SAL-051 | Given an archived stage, or an active stage of an archived pipeline, when `createDeal` or `createDealForConversion` targets it, then 400 `STAGE_ARCHIVED` and nothing is created; existing deals in it keep their stage (D64) | 004, 010 | — | TC-SAL-002 | X |

## Events and conversion

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-SAL-030 | Given a deal closed as Won, reopened and Won again, then exactly two `deal-won` outbox rows exist, each committed with its close | 009 | WF-14.AC2 | TC-SAL-006 | S |
| AC-SAL-031 | Given a close as Won that fails after the outbox write, then neither the close nor the outbox row exists | 009 | — | TC-SAL-006 | R |
| AC-SAL-032 | Given `createDealForConversion` inside a conversion that later fails, then no deal, history or currency lock remains | 010 | WF-10.AC2 | TC-SAL-002 | R |
| AC-SAL-033 | Given `createDealForConversion` with a Lost stage, then the conversion fails with 400 `STAGE_NOT_OPEN` | 010 | — | TC-SAL-002 | X |

## Lists, history, UI

| ID | Criterion | REQ | Workflow | Test | Cat. |
|---|---|---|---|---|---|
| AC-SAL-034 | Given a deal with 120 history entries, when its history is paged, then every entry appears once in sequence order | 008 | — | TC-SAL-007 | L |
| AC-SAL-035 | Given a deal in workspace B, when a member of A reads, moves, reorders, closes, reopens or archives it by ID, then 404 and nothing changes | 004–007 | — | TC-SAL-005 | T |
| AC-SAL-036 | Given a move that returns 409 on the board, then the card returns to its server position and the message explains the refresh | 006 | WF-13.AC4 | TC-SAL-008 | R |
| AC-SAL-037 | Given a keyboard-only user, when they move a card to another stage and reorder it, then both work and the result is announced | 006 | — | TC-SAL-008 | S |
| AC-SAL-038 | Given a 320 px viewport, then the board scrolls horizontally inside its region and the page itself does not | 012 | — | TC-SAL-008 | B |
| AC-SAL-039 | Given a deal title with HTML or script, when shown on cards, lists, detail and history, then it renders as text | 004 | — | TC-SAL-008 | V |
| AC-SAL-040 | Given a pipeline with no open deals, when its board opens, then each Open column shows an empty state and a "New deal" action for members who can create deals | 012 | — | TC-SAL-008 | E |
| AC-SAL-041 | Given a workspace with no pipeline, when an Owner opens the board, then it offers "Create your pipeline"; when a Rep opens it, then it says to ask an Owner or Admin and offers no create action (D40) | 001 | WF-01 | TC-SAL-008 | E |
| AC-SAL-042 | Given each unsafe Sales operation, when it is sent without the CSRF token, with a wrong token, or with a foreign `Origin`, then the response is 403 and nothing changes (V-38, D42) | 001–007 | — | TC-SAL-007 | A |
