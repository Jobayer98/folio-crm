# Deployment and operations

Status: Approved 2026-12-04 (D39). Hosting chosen 2026-12-05 (D48): Azure `Standard_B2ats_v2` in Southeast Asia, `staging-f.jocode.live`, on the owner's credits. Still blocked: D11 (email provider); backup storage and alert channel (D48 open items). The staging files are in [`infrastructure/staging`](../../infrastructure/staging/README.md) (M03-C05).
Configuration inventory updated 2026-12-26 for first Super Admin setup (D216).
Purpose: how Folio is packaged, configured, released, backed up, restored and operated, so M10 can be built and the owner knows what running it involves.
Depends on: [architecture](../architecture.md), [security](../security.md), [observability](../standards/observability.md), [Platform specification](../modules/platform/specification.md) (§1 pools, §7 queues, §10 erasure), [requirements](../requirements.md#non-functional-targets), decisions D08, D11, D22, D23, D25.
Authoritative for: environments, runtime topology, configuration and secrets inventory, release and rollback procedure, backup and restore procedure, capacity triggers and the runbook list.

## In plain terms

Folio runs on one rented server: a web app, an API, a background worker, a database and a queue, behind an HTTPS front door, each in its own container. A release builds tested images, waits for the owner's approval, updates the database safely, restarts the apps and checks they work. The database is backed up every night, encrypted and stored off the server, and a restore is practised before launch. Nothing here can be finished until the hosting provider, domain and email provider are chosen.

## 1. Environments

| Environment | Purpose | State |
|---|---|---|
| Local | Development with Docker Compose (PostgreSQL, Redis, Mailpit) | Built |
| CI | Disposable services per run; full checks on every push | Built |
| Staging | Production-like rehearsal of deploys, migrations, backups and restores | **Built in M03-C05**, rehearsed locally by `infrastructure/staging/rehearse-local.sh` (D49). First Azure deploy when the owner chooses, before M10; deploys and restores are rehearsed there before production |
| Production | The deployed MVP: fictional demo data from M10; real customers only after M11 and the legal items (D42) | M10; owner approval required for every deploy; D23, I-1 and I-2 decided first |

## 2. Runtime topology (single server, D08)

```mermaid
flowchart LR
  Internet -- "443, 80→443" --> Caddy
  subgraph Host["Server (only 22, 80, 443 open; SSH by key, restricted)"]
    Caddy --> Web[web: Next.js standalone]
    Caddy -- "/api" --> API[api: NestJS]
    API --> PG[(PostgreSQL)]
    API --> Redis[(Redis AOF, noeviction)]
    Worker[worker: relay, jobs] --> PG
    Worker --> Redis
  end
  Worker --> Mail[Email provider]
  PG -. "nightly encrypted dump" .-> Backups[(Off-site backup storage + erasure ledger copy)]
```

- Containers on a private network; PostgreSQL and Redis publish no ports. The metrics port is internal only ([observability](../standards/observability.md#3-metrics)).
- Caddy terminates TLS (automatic certificates), sets security headers ([security](../security.md#input-and-output)), and forwards client addresses that the API trusts only from Caddy (D23).
- The live signal stream (`GET /api/v1/workspaces/{id}/signals`, Platform §20) is a long-lived response. Caddy's `reverse_proxy` flushes `text/event-stream` at once, and the API sends `Cache-Control: no-store, no-transform` and `X-Accel-Buffering: no`, so no proxy setting changes (D171). Each API process holds at most 1,000 streams, about 40 MB.
- Images: multi-stage builds, non-root users, pinned base image digests, read-only root filesystems where the runtime allows; scanned in CI before release ([security](../security.md#data-and-operations)).

## 3. Configuration and secrets

All configuration comes from environment variables validated at start-up by `packages/config`; a process refuses to start with missing or invalid values.

| Secret or setting | Used by | Notes |
|---|---|---|
| `APP_DB_PASSWORD`, `MIGRATION_PASSWORD` | API and worker; migration job | Existing |
| `RELAY_DB_PASSWORD` | Worker relay | Role `folio_relay`, created by `infrastructure/postgres/relay-role.sql` (D86) |
| `ERASURE_DB_PASSWORD` | Worker | Role `folio_erasure`, created by `infrastructure/postgres/erasure-role.sql` (Platform §10) |
| `OPERATOR_DB_PASSWORD` | API, worker | Optional. Role `folio_operator`, created by `infrastructure/postgres/operator-role.sql`. Empty: the operator console is off (D206) |
| `OPERATOR_BOOTSTRAP_EMAIL`, `OPERATOR_BOOTSTRAP_NAME` | API | First invitation on an empty console only (D216). Name defaults to Platform Admin. Empty email disables it. Only loopback development with Mailpit defaults to `admin@folio.test` when omitted. Release hosts require an explicit address and the admin site in §4.1 |
| `ADMIN_ORIGIN`, `OPERATOR_API_PORT` | API (console), worker (links in emails) | `http://127.0.0.1:3003` and `3004` by default. HTTPS in production, never the same as `WEB_ORIGIN`. The console answers on this port only; the public port answers 404 for it |
| `OPERATOR_EMAIL_DOMAINS` | API (console) | Domains administrators may be invited from, joined by commas; a subdomain is a domain of its own. Empty: any address in development, none in production (D208) |
| `SUPPORT_EMAIL` | API | Optional. Address a member of a suspended workspace is told to write to. Empty: the page names none (D210) |
| `WORKER_HEALTH_HOST`, `WORKER_HEALTH_PORT` | Worker | `127.0.0.1` and `3002` by default; `/health/live`, `/health/ready` and `/metrics`. Never published |
| `METRICS_HOST`, `METRICS_PORT` | API | `127.0.0.1` and `9464` by default; `/metrics` on a port of its own. Never published |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | API, worker | Optional. The trace collector's address; without it no trace is recorded |
| `REDIS_PASSWORD` | API, worker | Existing |
| `WEB_ORIGIN` | API (CSRF and Origin checks), worker (links in emails) | Existing; HTTPS in production |
| `TRUSTED_PROXIES` | API | D23 (accepted, D48): IPs or CIDR ranges of at least /8, comma-separated; empty list refused in production. The fixed addresses of Caddy and the web server. Staging `172.30.0.10,172.30.0.11`; release `172.29.10.10,172.29.10.11`, and `172.29.10.12` for the admin site; see §4.1 |
| `API_HOST` | API | `127.0.0.1` locally; `0.0.0.0` in the container behind Caddy |
| `SMOKE_EMAIL`, `SMOKE_PASSWORD`, `SMOKE_NAME` | Operator command (D48) | Smoke-test account on staging, created once over SSH |
| `DB_POOL_MAX` per service | API, worker | Sum rule in §5 |
| `API_RATE_LIMIT_PER_MINUTE` | API | Optional. Requests per user per minute; 300 when not set (D95) |
| `PUBLIC_API_RATE_LIMIT_PER_MINUTE` | API | Optional. Public API requests per API key per minute; 600 when not set. One address may make twice that (D182) |
| `ERASURE_WAITING_DAYS` | API | Optional. Days between an erasure request and the start of erasure, 1–365; 30 when not set. `[OPEN]` until the owner sets the waiting period (W10, D150) |
| `ERASURE_LEDGER_FILE` | Worker | Absolute path of the list of erased workspaces, on a volume outside the database. Required in production |
| `INBOUND_PAYLOAD_DAYS` | API, worker | Optional. Days an inbound delivery's raw body is kept, 1–30; 7 when not set. `[OPEN]` until the owner sets inbound retention (W10) |
| `EXPORT_MAX_ROWS`, `EXPORT_PER_HOUR`, `EXPORT_RETENTION_DAYS` | API, worker | Optional. Rows one export may hold (100,000), exports one member may start per hour (10), days a stored export is kept (7). `[OPEN]` until the owner sets them (Data transfer BR-DAT-012, D164) |
| `MERGE_UNDO_HOURS` | API | Optional. Hours a contact or company merge can be undone, 1–720; 24 when not set. `[OPEN]` until the owner sets the undo window (Customers BR-CUS-026, D166) |
| `NOTIFICATION_READ_DAYS`, `NOTIFICATION_UNREAD_DAYS` | Worker | Optional. Days a read (90) or unread (180) notification is kept, 30–3,650. `[OPEN]` until the owner sets retention (Notifications BR-NTF-005, D172) |
| `CUSTOM_ROLES_MAX` | API | Optional. Custom roles a workspace may define, 1–200; 20 when not set. `[OPEN]` until the owner sets the limit (Tenancy BR-TEN-035, D169) |
| `AUTOMATION_MAX_DEPTH`, `AUTOMATION_COOLDOWN_SECONDS`, `AUTOMATION_RUNS_PER_HOUR`, `AUTOMATION_RULE_RUNS_PER_HOUR` | Worker | Optional. How far rules may start each other, 1–10 (3); seconds before a rule acts on the same record again, up to 3,600 (60); runs per hour of a workspace (1,000) and of one rule (300), up to 100,000. `[OPEN]` until the owner confirms them (Automation BR-AUT-008, D186) |
| `AUTOMATION_RUN_DAYS` | Worker | Optional. Days an automation run stays in the history after it finished, 30–3,650; 90 when not set. `[OPEN]` until the owner confirms it (Automation BR-AUT-011, D188) |
| `BILLING_ENABLED` | API, worker | Optional; `false` when not set. Same value in both. `true` starts trials and applies plan limits and the read-only lock; run `pnpm billing:plans` first. Production needs the Stripe keys with it (D194) |
| `BILLING_TRIAL_DAYS`, `BILLING_GRACE_DAYS` | API, worker | Optional. 1–365; 14 when not set. `[OPEN]` until the owner confirms them (Billing BR-BIL-003) |
| `BILLING_PLANS_FILE` | `pnpm billing:plans` | Optional. Path of the plan file; the samples when not set |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PORTAL_CONFIGURATION` | API, worker | Optional (D194); the first two together. Same values in both. A live key is accepted in production only ([note](../integrations/providers/stripe.md)). A key stored in the platform admin wins over it (D225) |
| `MAIL_TRANSPORT` | API, worker | `smtp` in production; `mailpit` (default) is local only |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_TLS`, `MAIL_FROM_ADDRESS`, `MAIL_FROM_NAME` | Worker | The provider (D11, D88). Port 587 uses STARTTLS, 465 TLS; unencrypted is refused in production |
| `SECRET_KEYS`, `SECRET_KEY_CURRENT` | API, worker | From M12-C04 (D115, Platform §16): `version:base64` keys of 32 bytes and the version used to seal. Never stored in the database or with its backups; production refuses to start without them |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | API, worker | Optional (D177). Gmail is offered only when both are set ([note](../integrations/providers/gmail.md)). Credentials stored in the platform admin win over these and the Microsoft ones (D225) |
| `GMAIL_PUBSUB_TOPIC`, `GMAIL_PUSH_SERVICE_ACCOUNT`, `GMAIL_PUSH_AUDIENCE` | API, worker | Optional (D177). Gmail push notices; without them mailboxes are polled |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | API, worker | Optional (D178). Microsoft 365 is offered only when both are set ([note](../integrations/providers/microsoft.md)) |
| `MICROSOFT_PUSH_URL`, `MICROSOFT_PUSH_SECRET` | API, worker | Optional (D178). Microsoft push notices; the secret is at most 128 characters |
| `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET` | API, worker | Optional. Google Calendar is offered only when both are set ([note](../integrations/providers/google-calendar.md)). Not shared with Gmail |
| `GOOGLE_CALENDAR_PUSH_URL`, `GOOGLE_CALENDAR_PUSH_SECRET` | API, worker | Optional. Google Calendar push notices; without them calendars are read every 15 minutes |
| `MICROSOFT_CALENDAR_CLIENT_ID`, `MICROSOFT_CALENDAR_CLIENT_SECRET` | API, worker | Optional. Outlook calendars are offered only when both are set ([note](../integrations/providers/microsoft-calendar.md)). The mailbox app's values may be used again |
| `MICROSOFT_CALENDAR_PUSH_URL`, `MICROSOFT_CALENDAR_PUSH_SECRET` | API, worker | Optional. Outlook calendar push notices; the secret is at most 128 characters |
| `CLAMAV_HOST`, `CLAMAV_PORT` | API, worker | Optional; port 3310 when not set. The malware scanner (D199). Same values in both. Without it, or without `BLOB_DIR`, files are not offered. The scanner needs up to 1.5 GiB of memory and outbound HTTPS for signatures |
| `FILE_MAX_MIB`, `FILE_WORKSPACE_MIB` | API, worker | Optional. The largest file, 1–90 (25), and the files of one workspace without a plan (5,120), in MiB. `[OPEN]` until the owner confirms them (Files BR-FIL-003, D199) |
| `BLOB_DIR` | API, worker | From M12-C06 (Platform §14): absolute path of the file store, outside the repository and web root |
| Provider app credentials (from M13, D119) | API, worker | One set per provider, named in its descriptor's `appConfig` and its verification note. A provider without them is not offered |
| Backup encryption public key; storage credentials | Backup job | Private key kept off the server |

Secrets live in a root-only environment file on the server (mode 600), never in git, images or logs. Rotation: change the value, restart the affected service, and record the date; database passwords are rotated with `ALTER ROLE` before restarting. Development fixtures (`.env.example`) never contain production values.

## 4. Release procedure

1. CI passes on the release commit (lint, architecture, types, build, tests, contract, audit, secret scan, image scan).
2. Images are built and tagged with the commit SHA.
3. **Owner approves** the deploy (AGENTS.md; never automatic).
4. Take an on-demand backup.
5. Run migrations as a one-off job with the migration role, `lock_timeout` set, concurrent index builds outside transactions. Migrations are expand-only during a release, so the previous application version still works with the new schema ([architecture](../architecture.md#operations)).
6. Restart worker, API and web on the new images (brief interruption accepted on a single server).
7. Smoke tests: readiness probes, sign-in, open a workspace, create and archive a test record in a dedicated smoke-test workspace.
8. Record the release in the review log.

**Rollback.** Redeploy the previous images. The schema is never rolled back; a faulty migration is fixed by a forward migration. If data was damaged, restore per §6.

### 4.1 Operator console

The release stack runs the admin site when `compose.admin.yaml` is in `COMPOSE_FILE` (D231, [setup](../../infrastructure/release/README.md#platform-admin)). The older staging stack does not contain it. The rules it keeps:

| Rule | Why |
|---|---|
| The admin site has a fixed address, and `TRUSTED_PROXIES` lists it | Otherwise all administrators share its address: ten sign-in attempts in 15 minutes by anybody keep everyone out, and the log names no real address |
| It is reached only through a proxy that replaces `X-Forwarded-For`, as Caddy does | The admin site passes the header on as it comes, so a visitor could otherwise choose their address |
| `OPERATOR_API_PORT` is not published and Caddy has no route to it | The console answers on it. Other containers of the stack can still open it; signing in is required there too |
| The proxy lets in only the networks administrators work from | Whoever knows an administrator's email can otherwise lock the account with wrong passwords. The console has its own list of allowed networks too (Platform Settings, Security), but it is open until an operator fills it and while settings cannot be read |

## 5. Database operations

- Connection budget: the sum of every service's `DB_POOL_MAX`, plus the relay, the erasure runner and a reserve of 5 for migrations and administration, stays below PostgreSQL's `max_connections`.
- PostgreSQL 16 with default autovacuum; settings recorded in the deployment repository once sized for the chosen server.
- Index changes follow measured plans only ([database design](../database-design.md#index-candidates)).

## 6. Backups and restore

| Item | Rule |
|---|---|
| What | PostgreSQL logical dump nightly, plus on demand before each release. Redis is not backed up: the outbox in PostgreSQL is the source of truth and reconciliation rebuilds queues (Platform §7) |
| Protection | Encrypted with a public key before leaving the server; private key held off-server by the owner |
| Where | Off-site storage chosen with D08 |
| Retention | 30 days (requirements), then deleted |
| Erasure ledger | External append-only copy stored with the backups (Platform §10) |
| Files (from M12-C06) | `BLOB_DIR` is backed up with the database dump. The secret keys (`SECRET_KEYS`) are kept apart from the backup location (D115) |
| Targets | RPO 24 hours, RTO 2 hours (requirements) |

**Restore procedure.** (1) Provision or clean the server; (2) restore the latest good dump with the migration role; (3) run pending migrations if restoring onto newer code; (4) **run `reapply-erasures.js` with the external ledger copy (mandatory, D25); `restore.sh` does it**; (5) start the worker so reconciliation re-queues pending events; (6) start API and web; (7) smoke tests; (8) record timings against the RTO. A restore drill runs before launch and then monthly (*proposed, accepted with D39*), with results in the review log.

## 7. Monitoring and logs

Per the [observability standard](../standards/observability.md): container logs collected on the host with 14-day rotation; metrics scraped internally; alerts sent to the owner's chosen channel (D08). Uptime is checked from outside the server.

## 8. Capacity and when to change the architecture

The single server stays until a measured trigger is met (D01, D08): sustained CPU above 70 % at peak, p95 above target after query and index work, database size beyond comfortable dump-and-restore within the 2-hour RTO, or an availability requirement the owner sets. The first step is a managed PostgreSQL service; splitting the application comes much later ([architecture](../architecture.md#extracting-a-module-later-strangler-fig)).

## 9. Incident response

Detect (alert or report) → contain (block the abusing account or address, or take the site into maintenance) → revoke and rotate affected secrets or sessions → preserve logs and audit evidence → assess impact, treating any cross-workspace exposure as critical → restore service → notify affected customers and authorities as the jurisdiction requires (`[OPEN]`, legal review) → write a blameless post-incident review with actions.

## 10. Runbooks

Written and rehearsed in M10, one per alert in the [observability standard](../standards/observability.md#6-alerts), plus: deploy, rollback, restore (with erasure re-application), rotate a secret, replay failed events (operator CLI), run or resume a workspace erasure, revoke all sessions of a user, disk full, certificate renewal failure.

**ErasureFailing.** The workspace stays shut and nothing is lost. See `current_step` and `last_error_code` in `erasure_ledger`, and the worker's log for the workspace ID. `ROWS_REMAIN`: the log names the tables; one of them has no purger. Fix the cause; the hourly check goes on by itself, or restart the worker to run it now.

## 11. Blocked items

| Item | Blocked on |
|---|---|
| Backup storage, alert channel (provider, size and region chosen, D48) | D08 open items |
| Email provider and sender domain (SPF, DKIM, DMARC) | D11 |
| First staging deploy | A provisioned VM, the DNS record and the owner's approval (M03-C05 runbook) |
| Customer-facing statements on backup and log retention | Jurisdiction (`[OPEN]`) |
