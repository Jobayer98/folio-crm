# Testing and review gates
Each chore includes automated tests and a manual test script: prerequisites, seed account, action, expected UI/API/database result, cleanup. Run lint/typecheck/unit/integration/build and relevant Playwright; record exact commands and results. Use real Postgres/Redis Testcontainers, separate migration and restricted app roles; deterministic clock for expiry and reports. Never point tests at production. Seed two fictional workspaces, owner/admin/manager/rep, managed and unmanaged teams, unassigned records, duplicate emails across tenants.
| Area | Mandatory negative and recovery tests |
|---|---|
| Auth | wrong password, expired/reset replay, refresh reuse, logout, CSRF, rate limit |
| Tenant | foreign IDs in URL/body, cross-tenant FK, RLS direct SQL, pooled context reset, inactive membership, last owner |
| Customers | invalid transition, duplicate email, unauthorized owner, archive |
| Sales | concurrent conversion with separate connections, rollback injected failure, idempotency mismatch, stale version, wrong stage, close/reopen, concurrent reorder |
| Engagement | hidden target, invalid assignee, duplicate timeline, overdue boundary, cancelled reminder |
| Jobs | crash before/after publish, duplicate consumer, Redis outage, expired lease, stale reminder generation, provider failure, replay |
| Reports | nested OR cannot bypass scope, injection, cursor mismatch, timezone boundaries, zero denominator, reopened deal, known fixture totals |
| UI | keyboard, mobile, slow network, failed mutation, workspace switch race, reduced motion, repeated mount/unmount |
| Release | k6 documented workload, backup restore, migration compatibility, smoke tests, secrets scan |

Manual approval is required after every chore. A failing test blocks DONE; record known failure and reproduction, never skip to pass. Performance targets measured against documented hardware/data/concurrency; record p50/p95/p99, error rate, pool wait, queue age and browser traces. No live email in automated tests; local mail catcher or fake provider. Review database invariants with SQL assertions, not just HTTP status.


## Contract and implementation checks

### Architecture gate

Run `pnpm architecture:check` from the workspace root. CI runs the same command. It uses the pinned TypeScript compiler to inspect literal imports, exports, type imports, dynamic imports and CommonJS requires in production sources. Computed import targets fail the gate because their destination cannot be checked. It checks package entry points, relative and resolved alias targets, owner-specific table imports, context-private paths, client/contract dependencies, and file/context dependency cycles. A temporary two-context fixture checks that legal calls pass and forbidden calls fail. Scratch files, build outputs and integration fixtures are outside the production graph.

Review raw SQL and public payload shapes separately. Integration tests may query with fixture credentials to verify invariants. For an atomic cross-context command inject a failure after the first participant writes and assert that all writes, audit and publication roll back. Exercise missing/foreign workspace IDs at public calls and on jobs. For an event handler, replay identical IDs concurrently, retry after failure, and verify one committed local effect plus correct authorization on replay. When changing a public API or event, keep compatibility fixtures for the versions still supported.

### HTTP checks

Run `pnpm api:check` and `pnpm api:diff <reviewed-base-sha>`. CI checks generated drift, reference resolution, unique operation IDs and operation coverage. During migration it compares YAML against the existing controller-derived wire contract. At runtime cutover, enumerate mounted business routes independently and compare method/path pairs in both directions, excluding explicitly named infrastructure routes such as Swagger itself.

For each operation, drive a real application request through the normal HTTP entry point. Use an OpenAPI 3.0-compatible validator against the bundle to validate method, path, media type, headers, status and response body. Positive requests must satisfy the documented input rules after declared normalization. For deliberately invalid requests, assert the expected violation, send them to the server and validate the actual error response. A mismatch or undocumented operation/status fails CI. Test missing Origin/CSRF or authentication, denied roles, cross-tenant identifiers, expired/replayed tokens, concurrent writes and stale-version conflicts as applicable. Assert persisted effects independently in PostgreSQL. Exercise the development docs routes and verify production access restrictions.

## Cross-cutting standards update
Every applicable chore includes negative security and validation boundary tests, OpenAPI drift checks and reusable UI/overflow checks. See new standards documents.
