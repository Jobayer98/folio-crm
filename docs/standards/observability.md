# Observability standard

Status: Approved 2026-12-04 (D39). Built in M09-C02 (D96); request IDs from M03 (Platform §3). Where metrics, traces and alerts go waits for hosting (D08).
Purpose: what Folio records about its own behaviour (logs, metrics, traces, health), what it must never record, and when someone is alerted.
Depends on: [architecture](../architecture.md#operations), [security](../security.md#data-and-operations), [Platform §3 and §7](../modules/platform/specification.md), [deployment and operations](../architecture/deployment.md), [requirements](../requirements.md#non-functional-targets).
Authoritative for: log fields and redaction, metric names, alert rules and their proposed thresholds.

## In plain terms

When something goes wrong, the team must be able to see what happened without looking at customers' data. Folio writes structured logs that never contain passwords, links, email addresses or record contents, counts and times the important things (requests, database, queues, reminders, backups), and alerts the owner when a number crosses a line. Every request carries an ID that also appears in the error a user sees, so a support question can be traced in seconds.

## 1. Principles

- **Logs** describe events, **metrics** describe rates and sizes, **audit** records business changes for accountability ([Audit](../modules/audit/specification.md)). They are not substitutes for each other.
- No customer content in logs, metrics or traces: identifiers only.
- Every log line about a request carries its request ID (Platform §3); every log line about an event carries the event ID.
- Observability must not take the service down: logging is asynchronous and bounded, and an unreachable collector never blocks a request.

## 2. Logs

- **Format:** JSON lines on standard output (Pino), collected by the host (see [deployment](../architecture/deployment.md#7-monitoring-and-logs)).
- **Fields:** `time`, `level`, `msg`, `service` (`api`, `worker`, `web`), `requestId`, `eventId` (jobs), `workspaceId`, `membershipId` or `userId` when known, `route` (the route template, never the raw URL), `method`, `status`, `durationMs`, `errorCode`.
- **Never logged:** request or response bodies, cookies, `Authorization` and CSRF headers, query strings, passwords, tokens and link secrets, email addresses, phone numbers, names, notes, SQL parameters, stack traces containing any of these.
- **Levels:** `error` (needs action), `warn` (unexpected but handled, such as retries), `info` (request summary, job outcome), `debug` (off in production).
- **Redaction** is enforced by the shared logger's allowlist of fields and by the form of their values (identifiers and codes, no spaces or addresses), not by each caller. Messages are fixed sentences; an error is logged by its code, never by its text. The proxy's access log leaves out query strings and headers. A test asserts that a request carrying a password, token and email produces no log line containing them.
- **Retention:** 14 days on the server (*proposed, accepted with D39*). Logs are not erased per workspace; they hold only identifiers, and their short retention must be stated in customer-facing terms alongside backups (D25).

## 3. Metrics

Exposed in Prometheus text format on an internal-only port, never through the public proxy (*proposed, accepted with D39*). Names are prefixed `folio_`.

Every metric also has the label `service` (`api` or `worker`). The API serves them on `METRICS_PORT`, the worker on its health port.

| Metric | Type | Labels | Why |
|---|---|---|---|
| `http_requests_total`, `http_request_duration_seconds` | counter, histogram | `route`, `method`, `status_class` | Errors and latency against the 300 ms p95 target |
| `db_pool_connections` | gauge | `pool`, `state` (`in_use`, `idle`, `waiting`) | Pool exhaustion (D22) |
| `db_query_duration_seconds` | histogram | `module` | Slow modules |
| `rate_limit_rejections_total` | counter | `limit` | Abuse and mis-sized limits |
| `auth_failures_total` | counter | `reason` | Credential attacks |
| `outbox_pending`, `outbox_oldest_pending_seconds` | gauge | — | Relay health (Platform §7) |
| `queue_waiting`, `queue_oldest_waiting_seconds` | gauge | `queue` | Worker health |
| `handler_failures_total` | counter | `handler` | Events that need replay |
| `reminder_send_lag_seconds` | histogram | — | Reminders on time (Engagement target: 2 minutes) |
| `workspace_erasure_failures_total` | counter | — | Erasures that used up their attempts (Platform §10) |
| `email_send_failures_total` | counter | `purpose` | Provider problems |
| `backup_last_success_timestamp_seconds` | gauge | — | RPO 24 hours. Written by the backup job (M10) |
| `ready` | gauge | — | 1 while the process, PostgreSQL and Redis answer; for the worker also the relay |
| Host: CPU, memory, disk use, container restarts | gauge | `container` | Single-server capacity (D08) |

Labels never contain workspace IDs, user IDs or free text, to keep cardinality bounded and data out of metrics.

## 4. Traces

Spans cover each request, transaction, statement, event and job. They are written by hand, because the ready-made instrumentation records addresses and SQL (D96). Exporting is off unless a collector is configured; 10 % of traces plus every one with an error are sent (*proposed, accepted with D39*). Span attributes follow the log rules in §2. Until traces are exported, request IDs in logs are the correlation mechanism.

## 5. Health

| Probe | Checks | Built |
|---|---|---|
| API `/api/v1/health/live` | Process only | ✅ M01 |
| API `/api/v1/health/ready` | PostgreSQL and Redis | ✅ M01 |
| Worker readiness | Relay loop heartbeat within 30 s; PostgreSQL and Redis reachable | M07 |
| Web | Next.js responds | M10 |

## 6. Alerts

Rules are evaluated every minute. They are in `infrastructure/monitoring/alerts.yml`, with a staged test for each. Thresholds are proposals to tune after launch. The recipient and channel (email or messaging) are decided with hosting (D08).

| Alert | Condition (proposed) | Severity |
|---|---|---|
| API errors | 5xx above 2 % of requests for 5 minutes | Page |
| API slow | p95 above 1 s for 10 minutes | Warn |
| API down | Readiness failing for 2 minutes | Page |
| Pool starvation | `waiting` above 0 for 5 minutes | Warn |
| Outbox stuck | Oldest pending event older than 5 minutes | Page |
| Handler failures | Any new failure row | Warn |
| Reminders late | p95 send lag above 10 minutes for 15 minutes | Warn |
| Email failing | More than 5 send failures in 10 minutes | Warn |
| Backup missed | No successful backup for 26 hours | Page |
| Disk | Above 80 % used | Warn; above 90 % Page |
| Certificate | TLS certificate expires within 14 days | Warn |
| Auth abuse | Authentication failures 10× the 7-day hourly average, and more than 20 in 10 minutes | Warn |
| Erasure stuck | An erasure run failed its last attempt (Platform §10): `workspace_erasure_failures_total` rises | Page |

Every alert links to a runbook entry in the [deployment document](../architecture/deployment.md#10-runbooks).

## 7. Verification (M09-C02)

- A request with a password, token, email and note in its body produces logs, metrics and spans that contain none of them.
- The request ID returned to the browser appears in the matching log lines and audit entry (AC-PLT-013).
- Each alert rule fires in a staged test (for example, stopping the worker triggers "Outbox stuck").
- The metrics port is unreachable from outside the server.
