# MOD-ANL Analytics: specification

Status: Approved 2026-12-04 (D36); [OPEN] on archived stages added by D50. Readiness: **Blocked** (section N).
Purpose: exactly how filters, search, the dashboard and reports work, what each number means, and how they respect visibility.
Depends on: [module index](../README.md), [metadata-driven design](../../metadata-driven-design.md), [API contracts](../../api-contracts.md#filters-and-search-m08), [requirements](../../requirements.md#report-definitions) (report definitions), [WF-15](../../workflows/sales-lifecycle.md#wf-15--customer-history-and-reporting), the [Customers](../customers/specification.md), [Leads](../leads/specification.md) and [Sales](../sales/specification.md) specifications, decisions D05, D27, D34.
Authoritative for: `REQ-ANL-*`, `BR-ANL-*`, the standard field registry, the filter AST rules, report parameters and operation IDs. Metric definitions stay in [requirements](../../requirements.md#report-definitions); this specification only settles what they leave open. Criteria: [acceptance-criteria.md](acceptance-criteria.md).

## In plain terms

Analytics answers "find me these records", "where is that person?" and "how are we doing?". It owns no data. It asks each module for what the viewer is allowed to see and combines the answers. Every filter, search result, count and total is limited to the viewer's records before anything else happens, so a clever filter can never reveal more. Every number on the dashboard has one written definition.

## A. Overview

| | |
|---|---|
| Module | MOD-ANL, `apps/api/src/analytics`, web `apps/web/features/analytics` and the shared `FilterBuilder` |
| Release | MVP, CAP-018, CAP-019, CAP-020. M08-C01 to C04 |
| Actors | All roles, within their scope |
| In scope | Field metadata, nested filters with sorting and cursors for leads, contacts, companies and deals; global search; dashboard; funnel and stage-duration reports |
| Out of scope | Saved views (CAP-041), custom fields (CAP-040), exports (CAP-031), targets (CAP-094), advanced forecasting (CAP-126), usage analytics (CAP-038), caching (none until measured) |
| Depends on | CUS, LEA, SAL (query, search, aggregates), TEN (scope), PLT (query compiler, TA-3) |
| Owned data | None |

**Who runs a filter.** Analytics validates a request and hands it to the owning module. That module compiles it against its own tables, with its scope applied, using the Platform query compiler (TA-3). Analytics never reads another module's tables, and no module imports Analytics (D27).

## B. Functional requirements

| ID | Parent | Requirement | Release |
|---|---|---|---|
| REQ-ANL-001 | R12 | Publish field descriptors per entity: key, label, type, operators, sortable, filterable | M08-C01 |
| REQ-ANL-002 | R12 | Query leads, contacts, companies and deals with a nested AND/OR filter, up to 2 sort fields and a cursor, within scope | M08-C01 |
| REQ-ANL-003 | R12 | Search the four entity types by text, returning at most 10 visible results each, with no counts | M08-C02 |
| REQ-ANL-004 | R13 | Dashboard: open pipeline value, won value, win rate, lead conversion, average deal size, sales cycle, weighted forecast, for a period and optional pipeline and owner | M08-C03 |
| REQ-ANL-005 | R13 | Funnel: current open deals per stage of a pipeline, count and value (*settled by this specification, D36*; the route exists in the API plan but the requirements define no funnel metric) | M08-C04 |
| REQ-ANL-006 | R13 | Stage duration per stage of a pipeline, per the requirements' definition, for visits that started in the period (*settled by this specification, D36*) | M08-C04 |
| REQ-ANL-007 | R12, R13 | Every query, search and metric is limited to the viewer's visibility scope before user filters | M08 |

## C. User stories

| ID | Story | REQs |
|---|---|---|
| US-ANL-001 | As a rep, I want to filter my deals by stage and expected close date, so that I focus on what closes this month | 002 |
| US-ANL-002 | As a rep, I want to type a name and find the person whatever kind of record they are, so that I don't search four lists | 003 |
| US-ANL-003 | As an Owner, I want to see open pipeline, won value and win rate for this quarter, so that I know where the business stands | 004 |
| US-ANL-004 | As a manager, I want to see how long deals sit in each stage, so that I know where my team gets stuck | 006 |
| US-ANL-005 | As a manager, I want to share a filtered list by link, so that my team sees the same view | 002 |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-ANL-001 to AC-ANL-035.

## E. Business rules

| ID | Rule |
|---|---|
| BR-ANL-001 | Filter request: `{filter: {op: and or or, children}, sort: [{field, direction}], limit, cursor}`; leaf `{field, operator, value}`. Limits: depth 3, 20 leaves, 100 values per `in`, 2 sort fields, limit 25 by default and 100 at most ([API contracts](../../api-contracts.md#filters-and-search-m08)) |
| BR-ANL-002 | Only registered fields and their listed operators are accepted. Unknown fields, operators, value types or extra properties are rejected with the path of the offending node |
| BR-ANL-003 | The viewer's scope, the workspace and the archived rule are combined with AND outside the user's tree. The user's tree can only narrow results |
| BR-ANL-004 | Sorting appends `id` as a final tie-breaker; nulls sort last ascending and first descending |
| BR-ANL-014 | A date given for a timestamp field means that whole day in the workspace time zone (D91) |
| BR-ANL-005 | A cursor is an opaque string holding the workspace, a fingerprint of the filter and sort, and the last row's sort values and ID. A cursor used with another workspace, filter or sort is rejected. It carries no secret: scope is enforced independently on every page (*settled by this specification, D36*) |
| BR-ANL-006 | Text operators (`contains`) are case-insensitive, escape `%`, `_` and `\`, and take 1–100 characters. `eq` on text ignores case; on a phone number also spaces and punctuation (D91) |
| BR-ANL-007 | Search: 2–100 characters; at most 10 visible active results per entity type, ranked by exact-start matches, then contains matches, then most recently updated; no totals |
| BR-ANL-008 | Report periods are workspace-local dates, both included (D93), as half-open ranges converted to UTC; at most 366 days (*settled by this specification, D36*). Money is a decimal string, counts are integers, and a zero denominator gives `null` ([requirements](../../requirements.md#report-definitions)) |
| BR-ANL-009 | Report scope is the deals and leads the viewer can see now. Optional `ownerMembershipId` narrows it further and must be inside the viewer's scope |
| BR-ANL-010 | Archived deals and archived leads are excluded from every metric (confirms BR-SAL-020; *settled by this specification, D36* for leads) |
| BR-ANL-011 | Metrics follow the [report definitions](../../requirements.md#report-definitions) exactly; reopened deals leave won and lost totals until closed again (D05, accepted by D64). Won and lost metrics group by stage category, including stages archived later. The MVP has no period snapshots, historical trends or learned probabilities; their limits are listed in the report definitions, and Sales keeps the history they would need (D64) |
| BR-ANL-012 | Stage duration counts visits to Open stages whose start falls in the period; an open visit ends at the report time; results per stage are the count, how many are still open, and the average and median duration in hours (D94) |
| BR-ANL-013 | Report endpoints allow 30 requests per minute per member, besides the general limit (*settled by this specification, D36*) |

**Archived stages** (D50, decided by D94): the funnel lists one only while an open deal is in it, stage duration only when it has visits in the period; both mark it "(archived)". Won and lost metrics count by category and are unaffected.

## Standard field registry (MVP)

Each owning module registers its own descriptors with the Platform compiler; this table is the agreed list. Operators: `eq`, `in`, `contains`, `gte`, `lte`, `isNull`.

| Entity | Field key | Type | Operators | Sortable |
|---|---|---|---|---|
| Leads | `status`, `source` | enum | eq, in | ✓ |
| | `firstName`, `lastName`, `companyName`, `email` | text | contains, eq, isNull | ✓ (names) |
| | `phone` | text | eq, isNull | |
| | `owner` | membership | eq, in, isNull | |
| | `createdAt`, `updatedAt` | timestamp | gte, lte | ✓ |
| Contacts | `firstName`, `lastName`, `email`, `jobTitle` | text | contains, eq, isNull | ✓ (names) |
| | `phone` | text | eq, isNull | |
| | `company` | reference | eq, in, isNull | |
| | `owner` | membership | eq, in, isNull | |
| | `createdAt`, `updatedAt` | timestamp | gte, lte | ✓ |
| Companies | `name`, `domain`, `industry` | text | contains, eq, isNull | ✓ (name) |
| | `owner` | membership | eq, in, isNull | |
| | `createdAt`, `updatedAt` | timestamp | gte, lte | ✓ |
| Deals | `title` | text | contains | ✓ |
| | `amount` | money | gte, lte | ✓ |
| | `pipeline`, `stage` | reference | eq, in | |
| | `state` | enum (`open`, `won`, `lost`) | eq, in | |
| | `owner` | membership | eq, in, isNull | |
| | `company` | reference | eq, in, isNull | |
| | `expectedCloseDate` | date | gte, lte, isNull | ✓ |
| | `closedAt`, `createdAt` | timestamp | gte, lte | ✓ |

Archived status is a top-level request parameter (`archived`: `false` default, `true`, `all`), not a filter field.

## F. Database design

No tables. Owners add search indexes in M08 only where `EXPLAIN (ANALYZE, BUFFERS)` on seeded data shows the need, typically trigram GIN indexes (`pg_trgm`) on names, emails and titles. Measured in M08-C04: none is needed at the target size, and row-level security keeps PostgreSQL from using trigram indexes (D94). Report aggregates use the deal indexes already in the Sales specification; the stage-duration query uses `deal_history (workspace_id, deal_id, sequence)` with a window function over the entries that change the stage (D64).

## G. API design

Workspace-scoped; session, CSRF and Origin (POST queries are reads, but use POST for the body, so CSRF applies).

| Operation ID | Method and path | Request | Success | Errors |
|---|---|---|---|---|
| `getFieldDescriptors` | GET `/metadata/{entity}/fields` (`leads`, `contacts`, `companies`, `deals`) | — | 200 descriptors | 404 unknown entity |
| `queryLeads`, `queryContacts`, `queryCompanies`, `queryDeals` | POST `/leads/query`, `/contacts/query`, `/companies/query`, `/deals/query` | BR-ANL-001 body plus `archived`, `q` and `page` (D91) | 200 `{data, nextCursor, total}` | 400 `INVALID_FILTER` (with node path), 400 `INVALID_CURSOR`; 429 with the general limit (M09) |
| `searchRecords` | POST `/search` | `{q}` | 200 `{leads, contacts, companies, deals}` (summaries only: ID, title, detail) | 400; 429 with the general limit (M09) |
| `getDashboard` | GET `/reports/dashboard` | `from`, `to` (dates), `pipelineId?`, `ownerMembershipId?` | 200 metrics with definitions' IDs, currency, period echoed, `hasDeals` | 400, 403 (owner out of scope), 404 (pipeline), 429 |
| `getFunnel` | GET `/reports/funnel` | `pipelineId`, `ownerMembershipId?` | 200 per-stage count, value and weighted value | 400, 403, 404, 429 |
| `getStageDuration` | GET `/reports/stage-duration` | `pipelineId`, `from`, `to`, `ownerMembershipId?` | 200 per-stage visits, visits in progress, average and median hours | 400, 403, 404, 429 |

## H. Cross-module contracts

| Uses | Contract (to be added to each owner by approval of this specification) |
|---|---|
| CUS, LEA, SAL | `query(uow, actor, request) → {rows, nextCursor}` using the owner's registered descriptors; `search(uow, actor, q, limit) → summaries` |
| SAL | `reportAggregates(uow, actor, {from, to, pipelineId?, ownerScope}) → {openValue, wonValue, wonCount, lostCount, salesCycleDays, weightedForecast}`; `funnel(...)`; `stageDurations(...)` |
| LEA | `conversionCohort(uow, actor, {from, to, ownerScope}) → {created, converted}` |
| TEN | `visibilityScope`, `assertActiveMember` (owner filter) |
| PLT | Query compiler (TA-3) |

**TA-3 (approved, D36; now [Platform §11](../platform/specification.md#11-query-compiler-req-plt-014)).** A generic, business-free library in Platform: validates a filter request against a descriptor set (BR-ANL-001, 002, 006), compiles it to parameterized SQL using the owner-supplied column expressions, appends the mandatory scope, workspace and archived conditions outside the user's tree (BR-ANL-003), builds keyset pagination with the tie-breaker (BR-ANL-004), and encodes and checks cursors (BR-ANL-005). It lives in Platform because owners must call it and may not import Analytics (D27). It never accepts raw SQL, column names or expressions from a request.

Analytics offers nothing to other modules. Prohibited: Analytics reading owner tables; any module building SQL from request text outside the compiler.

## I. Authorization and security

| Threat | Control | Criterion |
|---|---|---|
| An OR branch widens results beyond scope | Scope ANDed outside the user's tree | AC-ANL-010 |
| Field, operator or value injection into SQL | Allowlisted descriptors; parameters only | AC-ANL-005, AC-ANL-006 |
| Cursor tampering to reach other workspaces or filters | Cursor bound to workspace and filter fingerprint; scope re-applied | AC-ANL-012 |
| Search or reports reveal invisible records or counts | Owners apply scope; no totals in search | AC-ANL-016, AC-ANL-024 |
| A Manager reports on a member outside their scope | `ownerMembershipId` checked against scope | AC-ANL-025 |
| Expensive filters or reports overload the server | Limits on depth, leaves, values, period length; report rate limit; statement timeout | AC-ANL-003, AC-ANL-030 |

## J. UI and UX

| Element | Where | Contents |
|---|---|---|
| Filter builder | Every list page | Built from descriptors; groups (AND/OR) up to depth 3; value inputs per type (shared `MoneyInput`, `DateField`, member and reference pickers); "Clear"; filter, sort and archived state encoded in the URL so links can be shared. Opens with the quick filters in use and replaces them once applied; a link whose filter cannot be used says so (D91) |
| Global search | App header | Opens with a click or Ctrl+K (D92). Debounced 300 ms; grouped results by type; keyboard navigation; "No results" state |
| Dashboard | `/w/{workspaceId}/dashboard` | Period picker (this month default), pipeline and owner filters, metric cards each with a definition popover, charts loaded lazily, each with a table alternative; zero denominators shown as "—" with an explanation |
| Reports | `/w/{workspaceId}/reports` | Funnel and stage-duration views with chart and table |

All amounts in the workspace currency; dates in the workspace timezone; empty states that suggest the next step ("No deals closed in this period").

## K. Non-functional

Proposed targets (measured in M09 with the requirements' load: 100,000 records per workspace): queries p95 under 300 ms for filters using indexed fields; search p95 under 300 ms; dashboard p95 under 800 ms; statement timeout 15 s (Platform §1) as the hard stop.

## L. Testing

| ID | Level | Covers |
|---|---|---|
| TC-ANL-001 | Unit | AST validation: limits, types, operators, paths in errors |
| TC-ANL-002 | Integration | Compiled queries per entity and operator against real PostgreSQL; scope outside OR; injection fixtures |
| TC-ANL-003 | Integration | Cursor paging: stability, ties, nulls, tampering, cross-workspace reuse |
| TC-ANL-004 | Integration | Search ranking, limits, scope |
| TC-ANL-005 | Integration with fixtures | Each metric against hand-computed fixtures, including timezone boundaries, reopened deals, archived records, zero denominators |
| TC-ANL-006 | Performance (M08-C04; re-run in M09-C04, D41) | EXPLAIN plans on seeded data; index decisions recorded |
| TC-ANL-007 | Contract | Every operation and error |
| TC-ANL-008 | Browser | Filter builder, URL sharing, search keyboard use, dashboard states, chart table alternatives |

## M. Implementation plan

| Chore | Scope |
|---|---|
| M08-C01 | TA-3 compiler in Platform; descriptors in each owner; `query*` operations; filter builder UI |
| M08-C02 | Owners' `search`; `searchRecords`; header search UI; index decisions from plans |
| M08-C03 | Sales and Leads aggregates; dashboard with fixture tests and charts |
| M08-C04 | Funnel and stage duration; report UI; EXPLAIN benchmarks |

## N. Readiness

**Blocked** until:

- [x] This specification approved, including REQ-ANL-005 funnel, REQ-ANL-006 stage-duration period rule, BR-ANL-005 unsigned cursor, BR-ANL-008 366-day limit, BR-ANL-010 archived leads excluded, BR-ANL-013 report rate limit and the field registry (D36)
- [x] TA-3 approved and added as Platform §11 (D36)
- [x] Owner contracts added to Customers, Leads and Sales (D36)
- [ ] D05 confirmed (current-state reporting), as decisions require before M08
- [x] Threat model M08 section accepted (D36)
- [ ] M07 complete

## Expansion: staff performance report, proposed (D146)

Status: **Proposed 2026-12-21 (D146, expansion batch D138). Accepted 2026-12-21 (D150).**

### In plain terms

A Manager opens **Reports → Team** and sees, for each rep and period, how many leads they handled and converted, deals they won, activities they logged and tasks they finished, side by side. Reps see only their own row.

### Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-ANL-008 | A team report shows per member, for a period: leads assigned, leads converted, conversion rate, deals won (count, value), win rate, activities by type, tasks completed and overdue | M30 |
| REQ-ANL-009 | Owners and Admins see all members, Managers their teams' members, Reps only themselves; numbers follow the written report definitions | M30 |

### Rules

| ID | Rule |
|---|---|
| BR-ANL-015 | **Definitions** (appended to the report definitions on acceptance): leads assigned = leads whose owner became the member in the period; converted = leads converted in the period by their owner at conversion; win rate = won / (won + lost) closed in the period by current owner; activities = logged by the member; tasks = completed in the period, overdue at period end. Median first response on conversations is added when M18 is built |
| BR-ANL-016 | **Scope** uses the existing visibility of members (Tenancy teams); records the viewer cannot see still count in a member's totals only for Owners and Admins; for Managers the totals use records they can see, so no hidden record leaks through a number |

### API

`getTeamReport` GET `/{workspaceId}/reports/team?from&to&teamId` (`leads.read` or `deals.read`; the permission catalogue has no `reports.read`) → rows per member with the metrics above; a part the viewer may not read is `null`. Unknown team 404; the period and rate rules are BR-ANL-008 and BR-ANL-013.

CSV through Data transfer's `createExport` with `entity: TEAM_REPORT` and `report: {from, to, teamId?}` in place of a list's query (`data.export`, audited as `export.created`). Rates are percentages; the columns are those the member may read.

### Settled while building

| Topic | Rule |
|---|---|
| Leads assigned | Counted from `lead_assignments`, a Leads table that records each new owner of a lead. A lead counts once per member and period. Assignments from before the table come from the audit log |
| Conversion rate `[OPEN]` | Of the leads assigned in the period, the share the member has converted by now, as in the dashboard's cohort definition; never above 100% |
| Activities `[OPEN]` | By the date they happened, not the date they were typed in. Archived ones and notes written by an automation rule do not count |
| Tasks overdue | Open past their due time at the period's end, or now while the period is still going on. By current assignee |
| First response `[OPEN]` | Median time from a conversation's first incoming message to the first sent answer, in elapsed (not working) hours, for first answers in the period. An answer sent from a personal mailbox outside Folio is its owner's |
| Records counted | Archived leads and deals never count (BR-ANL-010). A Rep and a custom role count what they can see, like a Manager |
| Rows | Every active member in reach; a deactivated one only with figures in the period |

### UI

Mockup: [reports-team.html](../../../design/mockups/reports-team.html).

### Tests

| ID | Level | Covers |
|---|---|---|
| TC-ANL-009 | Unit, integration and browser | Metric definitions on fixtures, scope per role, period edges, page states |

Criteria: AC-ANL-036 to AC-ANL-039 in [acceptance criteria](acceptance-criteria.md#expansion-staff-performance-report-proposed-d146).

### Plan

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M30-C01 | Team report: query, definitions, page, export | AC-ANL-036–039 | M29 done |
