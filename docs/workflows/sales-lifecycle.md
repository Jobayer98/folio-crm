# Sales lifecycle workflows

Status: Accepted 2026-12-04 (design program Phase 3, D29). Items marked open are settled in the module specifications.
Purpose: end-to-end behaviour for deals, from creation through the board to won or lost, and how customer history and reports are assembled.
Depends on: [workflows index](README.md), [domain model](../architecture/domain-model.md) (deal lifecycle, BR-SAL-*), [event catalog](../architecture/event-catalog.md#evt-salesdeal-wonv1), [requirements](../requirements.md) R07–R09, R13, [API contracts](../api-contracts.md#deal-movement-m05), decisions D05, D06, D27.
Authoritative for: WF-12, WF-13, WF-14, WF-15.

## In plain terms

A deal is created directly or by converting a lead. It moves across the board from stage to stage; every move is recorded, and two people moving the same deal at once can never corrupt it. Closing as lost needs a reason. The first time a deal is won, Folio creates one onboarding task. Reports and timelines only ever count what the viewer is allowed to see.

Pipelines and stages are configured first by an Owner or Admin. That configuration (CAP-011) is detailed in the Sales specification, not as a workflow here.

---

## WF-12 · Deal creation

| | |
|---|---|
| Brief workflow | 12 |
| Release | MVP (M05-C02) |
| Actors | Any Active member; ownership rules as for leads (WF-03) |
| Preconditions | At least one active pipeline exists (WF-01 step 5) |
| Modules | SAL, CUS (company and contacts visible), TEN (owner, currency lock), AUD |
| Transactions | Deal + deal contacts + first history entry + currency lock (if first deal) + audit |
| Events | None |
| Audit | `deal.created` |
| Retry | No idempotency key in the MVP; submit disabled while pending |

**Behaviour.** The member enters title, amount (workspace currency), pipeline, an Open stage, an optional company, optional contacts with at most one primary, owner and an optional expected close date. Sales appends history entry 1 (from no stage to the chosen stage) and places the card at the end of its column.

**Acceptance criteria**

- **WF-12.AC1** Given valid input, when a deal is created, then the deal, its contacts and exactly one history entry exist, and it appears at the end of its stage column.
- **WF-12.AC2** Given two primary contacts in one request, when it is submitted, then it fails and nothing is saved.
- **WF-12.AC3** Given an amount with three decimals or in exponent form, when it is submitted, then it fails with a field error and nothing is rounded.
- **WF-12.AC4** Given the workspace's first deal, when it is created, then the currency is locked and a later currency change is rejected.

**Open for the Sales specification:** whether a deal can be created directly in a Won or Lost stage; whether amount is required.

---

## WF-13 · Pipeline stage progression

| | |
|---|---|
| Brief workflow | 13 |
| Release | MVP (M05-C04, M05-C05) |
| Actors | Anyone who may edit the deal |
| Modules | SAL, AUD |
| Transactions | Lock order pipeline → stages sorted by ID → deal. Deal stage, sort order, version, history entry, audit commit together |
| Retry | Every move carries `expectedVersion`; a stale move gets 409 and changes nothing |
| Audit | `deal.moved` (stage changes); reorders within a stage are not audited (`[OPEN]` for the Sales specification) |

```mermaid
sequenceDiagram
  actor Member
  participant Board as Web board
  participant SAL as Sales
  Member->>Board: drag card to another stage
  Board->>Board: optimistic move (reversible)
  Board->>SAL: move(dealId, targetStageId, expectedVersion, before/after neighbour)
  SAL->>SAL: lock pipeline, stages, deal; check version, stage in pipeline, edit right
  alt valid
    SAL->>SAL: set stage and sort order, version + 1, append history, audit
    SAL-->>Board: 200 new version and position
  else stale version or stale neighbour
    SAL-->>Board: 409
    Board->>Board: roll back card, refresh column, explain
  end
```

**Behaviour.** Moving within the Open category changes stage and position. A move into a Won or Lost stage is a close (WF-14). Reordering inside a column uses the neighbours sent by the client; the server computes the position and rebalances when gaps run out. Keyboard users move cards with the same commands ([ui-design](../ui-design.md#interaction-rules)).

**Acceptance criteria**

- **WF-13.AC1** Given a deal at version 3, when two members move it concurrently with `expectedVersion` 3, then one move succeeds, the other gets 409, and history has exactly one new entry.
- **WF-13.AC2** Given a stage from another pipeline, when a deal is moved to it, then the request fails.
- **WF-13.AC3** Given 50 concurrent reorders in one column, when they finish, then every card has a distinct position and none is lost.
- **WF-13.AC4** Given a move that fails with 409, when the board updates, then the card returns to its server position and the member is told why.

---

## WF-14 · Deal won or lost, and reopening

| | |
|---|---|
| Brief workflow | 14 |
| Release | MVP (M05-C04; onboarding task M07) |
| Actors | Anyone who may edit the deal |
| Modules | SAL, ENG (onboarding task via event), AUD |
| Transactions | Close: stage, closed time, closing amount, loss reason, version, history snapshot, audit, and `EVT-sales.deal-won.v1` in the outbox when won. Reopen: Open stage, clear close fields, version, history, audit |
| Events | `EVT-sales.deal-won.v1` on every close as Won. The consumer creates the task only once per deal (D06, BR-ENG-003) |
| Audit | `deal.won`, `deal.lost`, `deal.reopened` |

**Behaviour.**

1. Dropping a card on a Won or Lost stage, or choosing "Close", opens a dialog. Lost requires a loss reason. The closing amount defaults to the current amount and can be edited (`[OPEN]` for the Sales specification: confirm the default).
2. Sales records the close and appends a history entry with the category, closing amount and reason as a snapshot.
3. If won, Engagement later creates the onboarding task (`[OPEN]` for the Engagement specification: its assignee, title and due date; the event catalog lists the question).
4. A closed deal is changed only by reopening it into an Open stage. Reopening clears the current close fields; history keeps the earlier snapshot. Reports drop it from won or lost totals until it closes again (D05).

**Acceptance criteria**

- **WF-14.AC1** Given an open deal, when it is closed as Lost without a reason, then the request fails.
- **WF-14.AC2** Given a deal won, reopened and won again, when the consumer has processed both events, then exactly one onboarding task exists for it.
- **WF-14.AC3** Given a closed deal, when its stage or closing amount is edited without reopening, then the request fails.
- **WF-14.AC4** Given the worker is stopped when a deal is won, when it restarts, then the onboarding task is created.

---

## WF-15 · Customer history and reporting

| | |
|---|---|
| Brief workflow | 15 |
| Release | MVP (timeline M06; reports M08) |
| Actors | Any Active member |
| Modules | ENG (timeline), LEA (converted lead history), ANL (reports), every owner (visibility) |
| Authorization | Every item is filtered by the viewer's visibility before display or aggregation (BR-TEN-010) |
| Transactions | Read only |

**Timeline composition (W11, proposed).**

| Timeline of | Includes |
|---|---|
| Contact | Its activities, plus activities on the lead it was converted from |
| Company | Its activities, plus activities on its contacts and its deals |
| Deal | Its activities, plus activities on the lead that created it |
| Lead | Its activities |

Each item is shown only if its own target record is visible to the viewer. An item reachable by two paths appears once. Converted lead history is labelled as such.

**Reporting.** Metrics follow the [report definitions](../requirements.md#report-definitions) and D05. Every metric uses the deals and leads the viewer can see now, so two members may see different totals; the dashboard states whose scope it shows.

**Acceptance criteria**

- **WF-15.AC1** Given a contact converted from a lead with two activities, when a member who can see both opens the contact, then both lead activities appear once, marked as lead history.
- **WF-15.AC2** Given a company whose deal belongs to a Rep the viewer cannot see, when the viewer opens the company timeline, then that deal's activities are absent and nothing reveals their number.
- **WF-15.AC3** Given fixture data with known totals, when a Manager opens the dashboard, then each metric equals the hand-computed value for their scope.
