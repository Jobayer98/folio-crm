# Requirements — MVP baseline
Product: Folio (provisional name), small-business CRM for agencies, retailers and small B2B teams. Manual sales workflow first; no industry-specific workflows.

## Functional acceptance requirements
| ID | Requirement / acceptance |
|---|---|
| R01 | Register, verify email, login, refresh, logout, reset password; expired/reused tokens rejected. |
| R02 | Create workspace atomically with owner; switch among active memberships; invite by email, accept once, deactivate; never remove last active owner. |
| R03 | Fixed Owner/Admin/Manager/Rep roles; explicit managed teams; deny by default. Owner manages workspace; Owner/Admin manage membership, pipelines and audit; managers manage team records; reps create and edit own records only. |
| R04 | Company/contact CRUD and archive; contact optionally belongs to one company; normalized active contact email unique per workspace; duplicates suggested, never auto-merged. |
| R05 | Manual lead capture, assign, qualify: NEW → CONTACTED → QUALIFIED → CONVERTED; disqualify from first three with reason; terminal states immutable except archive by authorized roles. |
| R06 | Qualified lead conversion creates/reuses contact, optional company/deal; atomic, once, idempotent; original retained. |
| R07 | Custom pipelines with active OPEN/WON/LOST stages, fixed categories; open probability 0–100; won 100, lost 0. No archive of occupied stages or last required category. |
| R08 | Deal CRUD, multiple contacts, at most one primary; Kanban order, move, close, reopen; loss reason required; version conflict 409; history on creation and transition. |
| R09 | Log call/email/meeting/note against one target; related timeline includes converted lead history only if visible; deduplicate. |
| R10 | Tasks with assignee, due date, priority LOW/NORMAL/HIGH, PENDING/COMPLETED/CANCELLED; overdue derived; assignee active and authorized for target. |
| R11 | Scheduled reminders, cancel/reschedule, retry, revalidate before send; fixed onboarding task once per won deal. |
| R12 | Secure nested filters, stable pagination, global search; scope before filters. |
| R13 | Dashboard and reports: open value, won value, win rate, conversion, average size, cycle, weighted forecast, stage duration. |
| R14 | Audit critical mutations, authorized paginated audit list; no secrets. |
| R15 | HTTPS deployment, CI, monitoring, backup and verified restore. |

## Policy defaults
Owner/Admin ALL; Manager own plus explicitly managed teams; Rep OWN. Unassigned visible only to Owner/Admin. Reps cannot reassign/archive; managers may reassign/archive within managed scope, including destination; no self-claim of unassigned records. Admin cannot modify owner membership or grant Owner; only Owner can appoint Admin. Creation by rep defaults to self; manager defaults to self or managed member. Membership deactivation preserves records. Related objects require independent visibility checks; no leakage through counts, duplicate suggestions or timelines. Archive is not hard delete. No cross-pipeline transfer. Closed deals must reopen explicitly before further stage changes; reopen clears current close fields, retains snapshots. Closed amount edits require reopen. One workspace currency, immutable after first deal; workspace timezone IANA.

## Reporting definitions
Current-state won/lost metrics use closing timestamp in half-open [start,end) workspace-local date range converted to UTC; reopened deals excluded until closed again. Won value uses closing amount snapshot. Win rate won/(won+lost); conversion cohort created in period, converted as of query time; average size won value/count; sales cycle creation to current win; zero denominator returns null. Open value and weighted forecast are current snapshots independent of close-date filter. Stage duration uses LEAD over ordered history, repeated visits separate, current visit ends at report as-of time; report scope based on current authorized deals. Return decimal money strings, counts integers.

## Nonfunctional targets
100 workspaces, 50 employees each, 100k CRM records/workspace, 100 concurrent users; standard API p95 <300ms under documented representative load. Targets unverified. RPO 24h/RTO 2h; daily encrypted offsite backups, 30-day retention. WCAG 2.2 AA target; keyboard accessible; responsive desktop/mobile web. No promise of zero defects or high availability.

## Excluded
Custom fields, mailbox sync, workflow builder, marketing, invoicing, payments, AI scoring, support, native mobile, third-party integrations, billing. Transactional email is allowed. No design of deferred features.


## API consistency requirement

Each implemented HTTP operation has one canonical, versioned YAML contract. CI must reproduce the committed bundle and frontend types, detect undocumented operations and unapproved breaking changes, and verify representative live requests and responses, including errors. The chore report records security coverage, the reviewed baseline revision and Swagger verification.

## Cross-cutting standards update
Cross-cutting acceptance: security.md, validation-standards.md and engineering-standards.md apply to all features. Metadata-driven standard fields and pipelines are MVP; custom fields remain excluded.
