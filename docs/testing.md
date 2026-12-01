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


## Cross-cutting standards update
Every applicable chore includes negative security and validation boundary tests, OpenAPI drift checks and reusable UI/overflow checks. See new standards documents.
