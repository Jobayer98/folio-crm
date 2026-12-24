# Testing

Status: Proposed strategy, in use since M01.

## In plain terms

- **Tests run against real infrastructure.** Every automated run starts throwaway PostgreSQL, Redis, mail-catcher and Chrome instances, so results reflect real behavior, not mocks. Production is never touched.
- **The bad paths are tested, not just the happy path.** Wrong passwords, replayed links, forged requests, other workspaces' IDs and outages are all exercised.
- **Every chore is reviewed by a person** with a manual test script before it counts as done. A failing test blocks approval and is never skipped.
- **CI runs everything on every push:** lint, architecture boundaries, type checks, build, all tests, API contract checks, dependency audit, secret scan and a fresh-setup check.

**Today:** 35 automated tests and subtests (3 database, 32 API/browser/workspace) pass. Browser checks run in Chromium at 320, 375, 768, 1024 and 1440 px. Not yet covered: other browsers, screen readers, load tests (M09) and a deployed environment (M10).

## What every chore must include

Automated tests, plus a manual script covering prerequisites, test account, action, expected UI/API/database result and cleanup. Run lint, typecheck, unit/integration tests, build and the relevant Playwright checks, and record the exact commands and results in the [review log](review-log.md). Each applicable chore also includes negative security and validation boundary tests, OpenAPI drift checks, and reusable-UI and overflow checks.

## Mandatory negative and recovery tests

| Area | Tests |
|---|---|
| Auth | Wrong password, expired or replayed reset, refresh reuse, logout, CSRF, rate limit |
| Tenant | Foreign IDs in URL or body, cross-tenant FK, RLS with direct SQL, pooled-context reset, inactive membership, last owner |
| Customers | Invalid transition, duplicate email, unauthorized owner, archive |
| Sales | Concurrent conversion on separate connections, rollback with injected failure, idempotency mismatch, stale version, wrong stage, close/reopen, concurrent reorder |
| Engagement | Hidden target, invalid assignee, duplicate timeline, overdue boundary, cancelled reminder |
| Jobs | Crash before/after publish, duplicate consumer, Redis outage, expired lease, stale reminder generation, provider failure, replay |
| Reports | Nested OR cannot bypass scope, injection, cursor mismatch, timezone boundaries, zero denominator, reopened deal, known fixture totals |
| UI | Keyboard, mobile, slow network, failed mutation, workspace-switch race, reduced motion, repeated mount/unmount |
| Release | k6 documented workload, backup restore, migration compatibility, smoke tests, secrets scan |

## Rules for engineers

### Test data and environment
Use real PostgreSQL and Redis through Testcontainers, with separate migration and restricted app roles, and a deterministic clock for expiry and reports. Seed two fictional workspaces; Owner/Admin/Manager/Rep; managed and unmanaged teams; unassigned records; and duplicate emails across tenants. No live email in automated tests; use the local mail catcher or a fake provider. Check database invariants with SQL assertions, not just HTTP status.

### Performance
Measure targets against documented hardware, data and concurrency. Record p50/p95/p99, error rate, pool wait, queue age and browser traces. `node apps/api/benchmarks/analytics.mjs` (after `pnpm build`) measures lists, filters, search and reports on a workspace of the target size. `load.mjs` beside it measures the other targets for one person, then many people at once; its header shows how to run an hour-long soak that also records memory. `post-mvp.mjs` measures conversations, notifications, automation, quotes and imports; `platform.mjs` measures what every change pays. Run them on an otherwise idle machine: `load.mjs` prints how busy it was. To compare two settings, alternate them in one run (`LOAD_POOLS=5,10,5,10`).

### Architecture gate
`pnpm architecture:check` (also in CI) uses the pinned TypeScript compiler to inspect literal imports, exports, type imports, dynamic imports and CommonJS requires in production sources. Computed import targets fail the gate because they can't be checked. It checks package entry points, relative and alias targets, owner-specific table imports, context-private paths, client/contract dependencies, and file and context cycles. A temporary two-context fixture proves that legal calls pass and forbidden calls fail. Scratch files, build output and integration fixtures are outside the production graph.

Review raw SQL and public payload shapes separately. Integration tests may query with fixture credentials to verify invariants. For an atomic cross-context command, inject a failure after the first participant writes and assert that all writes, audit and publication roll back. Exercise missing and foreign workspace IDs at public calls and in jobs. For event handlers, replay identical IDs concurrently, retry after failure, and verify one committed effect plus correct authorization on replay. Keep compatibility fixtures for every supported version of a public API or event.

### Traceability
Each automated test that implements a module test case names it in its title, for example `TC-TEN-004 RLS blocks foreign workspace IDs`, and lists the acceptance criteria it covers (`AC-TEN-020, AC-TEN-021`) in a comment beside it. The traceability matrix (design program Phase 7) is checked by searching for these IDs. Test case and criterion IDs are defined in each [module specification](modules/README.md). The M02 tests predate this rule and carry no `TC-IDN-*` IDs; they gain them when a chore next edits those files (V-32, D42).

### HTTP contract checks
Run `pnpm api:check` and `pnpm api:diff <reviewed-base-sha>`. CI checks generated drift, reference resolution, unique operation IDs and operation coverage. During D13 migration it compares YAML against the controller-derived contract. At cutover, enumerate mounted routes independently and compare method/path pairs in both directions, excluding named infrastructure routes such as Swagger.

For each operation, drive a real request through the normal HTTP entry point and validate method, path, media type, headers, status and body against the bundle with an OpenAPI 3.0 validator. Positive requests must satisfy documented input rules after declared normalization. For deliberately invalid requests, assert the expected violation, send them, and validate the actual error response. A mismatch or an undocumented operation or status fails CI. Test missing Origin, CSRF or authentication; denied roles; cross-tenant IDs; expired or replayed tokens; concurrent writes and stale versions as applicable. Assert persisted effects in PostgreSQL. Exercise the development docs routes and verify their production restrictions.
