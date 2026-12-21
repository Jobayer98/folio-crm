# MOD-ANL Analytics: acceptance criteria

Status: Approved 2026-12-04 (D36); AC-ANL-035 added by D42 (V-38).
Purpose: testable criteria for the Analytics specification.
Depends on: [specification](specification.md), [report definitions](../../requirements.md#report-definitions).
Authoritative for: `AC-ANL-*`. Categories as in the [Tenancy criteria](../tenancy/acceptance-criteria.md).

## In plain terms

These checks prove that no filter, search or report shows anything outside the viewer's records, that malformed or malicious filters are refused, that paging is stable, and that every dashboard number matches a hand-calculated answer.

## Filters and paging

| ID | Criterion (Given / When / Then) | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-ANL-001 | Given each entity, when its descriptors are requested, then they list exactly the registry's fields, types and operators | 001 | TC-ANL-007 | S |
| AC-ANL-002 | Given a filter `status in [NEW, CONTACTED] and createdAt gte 2026-01-01`, when leads are queried, then exactly the visible matching leads are returned | 002 | TC-ANL-002 | S |
| AC-ANL-003 | Given depth 4, 21 leaves, 101 `in` values, 3 sort fields or `limit` 101, then 400 `INVALID_FILTER` naming the offending path | 002 | TC-ANL-001 | B |
| AC-ANL-004 | Given an operator not allowed for a field (`contains` on `amount`), or a value of the wrong type, then 400 with the node path | 002 | TC-ANL-001 | V |
| AC-ANL-005 | Given a field key such as `owner_membership_id`, `password_hash` or `1=1`, then 400 and no SQL runs | 002 | TC-ANL-002 | V |
| AC-ANL-006 | Given text values `' OR 1=1 --`, `%` and `_`, then they match literally and no extra rows return | 002 | TC-ANL-002 | V |
| AC-ANL-007 | Given 250 deals with equal amounts, when sorted by amount in pages of 100, then each appears once, ordered by ID within equal amounts | 002 | TC-ANL-003 | L |
| AC-ANL-008 | Given deals with and without an expected close date, when sorted ascending, then nulls come last; descending, first | 002 | TC-ANL-003 | B |
| AC-ANL-009 | Given archived and active records, when queried with default `archived`, then only active ones return; with `all`, both | 002 | TC-ANL-002 | S |
| AC-ANL-010 | Given a Rep and a filter `owner eq <other member> or status eq NEW`, then only the Rep's own records are returned | 007 | TC-ANL-002 | A |
| AC-ANL-011 | Given a records filter by `company` naming a company the viewer cannot see, then no rows are returned and no error reveals the company | 007 | TC-ANL-002 | A |
| AC-ANL-012 | Given a cursor from workspace A used in B, or with a changed filter or sort, then 400 `INVALID_CURSOR`; an edited cursor still never returns records outside scope | 002 | TC-ANL-003 | T |
| AC-ANL-013 | Given a filter in the URL, when the link is opened by another member, then the same filter loads and results reflect that member's own scope | 002 | TC-ANL-008 | S |

## Search

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-ANL-014 | Given `q` "sam", when searching, then visible leads, contacts, companies and deals matching it are returned, at most 10 each, exact-start matches first | 003 | TC-ANL-004 | S |
| AC-ANL-015 | Given `q` of 1 or 101 characters, then 400 | 003 | TC-ANL-004 | B |
| AC-ANL-016 | Given 15 matching contacts of which the viewer can see 4, then exactly 4 return and no total or "more results" hint appears | 003 | TC-ANL-004 | A |
| AC-ANL-017 | Given archived matches, then they are not returned | 003 | TC-ANL-004 | S |

## Dashboard and reports

All metric criteria use a fixed fixture workspace on `America/New_York` with hand-computed expected values recorded next to the test.

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-ANL-018 | Given the fixture, when an Owner loads the dashboard for March, then open pipeline value, won value, win rate, lead conversion, average deal size, sales cycle and weighted forecast equal the recorded values exactly | 004 | TC-ANL-005 | S |
| AC-ANL-019 | Given a deal won at 23:30 local time on 31 March (03:30 UTC on 1 April), then it counts in March, not April | 004 | TC-ANL-005 | B |
| AC-ANL-020 | Given no closed deals in the period, then win rate and average deal size are `null`, and won value is `"0.00"` | 004 | TC-ANL-005 | B |
| AC-ANL-021 | Given a deal won in March and reopened in April, when March is reported in April, then it is no longer in March's won value (D05) | 004 | TC-ANL-005 | X |
| AC-ANL-022 | Given archived deals and archived leads in the fixture, then they are excluded from every metric | 004 | TC-ANL-005 | S |
| AC-ANL-023 | Given a won value whose exact sum needs all 18 digits, then the decimal string is exact with no floating-point error | 004 | TC-ANL-005 | B |
| AC-ANL-024 | Given a Manager, when they load the dashboard, then every metric is computed over their scope only and equals the fixture value for that scope | 007 | TC-ANL-005 | A |
| AC-ANL-025 | Given a Manager, when they pass `ownerMembershipId` of a member outside their scope, then 403 | 007 | TC-ANL-005 | A |
| AC-ANL-026 | Given a pipeline, when the funnel loads, then each Open stage shows the count and sum of visible open, non-archived deals currently in it | 005 | TC-ANL-005 | S |
| AC-ANL-027 | Given a deal that visited Proposal twice, when stage duration is computed, then both visits count separately and an unfinished visit ends at the report time | 006 | TC-ANL-005 | S |
| AC-ANL-028 | Given visits that started before the period, then they are excluded from that period's stage duration | 006 | TC-ANL-005 | B |
| AC-ANL-029 | Given a period of 367 days, or `from` after `to`, then 400 | 004, 006 | TC-ANL-007 | B |
| AC-ANL-030 | Given 31 report requests in a minute from one member, then the 31st gets 429 with `Retry-After` | 004–006 | TC-ANL-007 | A |
| AC-ANL-031 | Given a pipeline in another workspace, when its funnel is requested, then 404 | 005 | TC-ANL-007 | T |

## UI

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-ANL-032 | Given each dashboard chart, then a table with the same numbers is reachable by keyboard and screen reader | 004 | TC-ANL-008 | S |
| AC-ANL-033 | Given a workspace with no deals, then the dashboard shows empty states with a "Create a deal" action, not zero-filled charts | 004 | TC-ANL-008 | E |
| AC-ANL-034 | Given the keyboard only, when using global search, then results can be reached, moved through and opened without a mouse | 003 | TC-ANL-008 | S |
| AC-ANL-035 | Given each unsafe Analytics (query and search use POST) operation, when it is sent without the CSRF token, with a wrong token, or with a foreign `Origin`, then the response is 403 and nothing changes (V-38, D42) | 002, 003 | TC-ANL-007 | A |

## Coverage provided elsewhere (D40)

WF-15.AC3 (Manager dashboard against fixtures) is verified by AC-ANL-024.

## Expansion: staff performance report, proposed (D146)

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-ANL-036 | Given fixture data for a quarter, then each member's leads assigned, converted, conversion rate, deals won, win rate, activities and tasks match the definitions | 008 | TC-ANL-009 | S |
| AC-ANL-037 | Given a Rep, then the report contains only their own row; a Manager sees only their teams' members | 009 | TC-ANL-009 | A |
| AC-ANL-038 | Given a Manager and a member's deal they cannot see, then that deal is not in any number they see | 009 | TC-ANL-009 | A |
| AC-ANL-039 | Given a period boundary at midnight in the workspace time zone and an empty period, then results are correct and the page shows its empty state at 390 and 1440 px | 008 | TC-ANL-009 | B, E |
