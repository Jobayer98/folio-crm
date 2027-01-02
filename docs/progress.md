# Progress

Status: Living document. Last updated 2027-01-02.

## At a glance

| | |
|---|---|
| **Current milestone** | M10 Release preparation: the Docker release stack, backups, restore and demo data are done (D102, D103). M06 to M09 are done. Remaining chores are approved in advance ([autonomous delivery](governance/autonomous-delivery.md), D84) |
| **REVIEW** | D256 removes the platform admin proxy IP list in the release files. Pending review and rollout. |
| **Waiting on the owner** | Review Hostinger staging (D230). Production needs hosting confirmation, email, Identity decisions I-1 and I-2, backup storage, alerts and release approval. Decide whether to commit the `pnpm-workspace.yaml` release-age exemptions. See the [readiness checklist](governance/readiness-checklist.md#4-owner-decisions-in-the-order-they-block). |
| **Next chore** | M22-C03, release to real customers ([plan](implementation-plan.md#build-order)), after the owner's approval and decisions. The owner tests M14 to M20 meanwhile (D151). M11 is built with a configurable waiting period, 30 days by default, until the owner decides W10 (D150). M10-C04: the owner deploys with `infrastructure/release` (D102) and chooses the email provider (D11) for it; review of D68 with its session-loading finding R-1 |
| **Overall** | 9 of 11 milestones complete. 43 of 46 chores DONE, 1 in REVIEW (M10-C05) |
| **Deployed anywhere?** | [Hostinger staging](https://crm.jocode.live) runs waves 1 and 2 (D240 to D253) with the demo company, open to everyone read-only (D238), real email through Gmail and the platform admin (D230, D237). Production has not been deployed. |

What a user can do today, locally: register, verify their email, sign in and out, and reset a password; create and switch workspaces, invite members and organize teams; create, find, edit, reassign, archive and restore companies; and the same for contacts, linked to a company; capture, assign, qualify, disqualify and archive leads; set up pipelines and stages; create, edit, reassign, archive and restore deals; and convert a qualified lead into a contact, company and deal; and move deals between stages, close them as won or lost and reopen them from the deal page; and work the Deals board: deal cards per stage with counts and totals, drag or arrow keys to reorder and move them, drop on Won or Lost to close, and see deals closed in the last 30 days; and log calls, emails, meetings and notes on a lead, contact, company or deal, see them newest first on that record, edit their own and (Owner, Admin) archive any; and see on a contact the history of the lead it came from, on a deal its lead's history, and on a company the activities of its contacts and deals, each once and only where visible; and add tasks with a due time, priority and assignee on any record they can see, complete, cancel, reopen and edit them from the record's Tasks panel, and plan their day on My Tasks, grouped Overdue, Today and Upcoming in the workspace time zone (M06-C03). Contact, company and lead forms suggest possible duplicates while typing. Leads, contacts, companies and deals can be filtered by nested conditions, and the filtered list shared as a link (M08-C01). The header searches all four at once (M08-C02). A dashboard shows the open pipeline, won value, win rate, forecast and more for a chosen period (M08-C03). Reports show the funnel and how long deals stay in each stage (M08-C04). The whole product runs in Docker at https://localhost with one command, and `docker compose run --rm demo` fills a fictional demo workspace (D102, D103).

## In flight

**Wave 2 · DONE, approved 2027-01-02 (D254)** — Platform settings (M34-C18, D249), consent records (M25-C01, D250), segments (M27-C01, D251) and the known faults of wave 1 (D252). Migrations 0113 to 0115. On `dev`; on staging (`8026f5c`) since 2027-01-02, with segments and consent in the demo company. Staging runs `fecffd0` with the three plan prices since 2027-01-02 ([review log](review-log.md), 2027-01-02).

**Wave 1 · DONE, approved 2027-01-02 (D254)** — Two-step sign-in (D240), support access (D241), calendar and booking pages (D242, D246), team report (D243), webhooks (D244), and tickets with targets, queue and report (D245, D247, D248). Migrations 0102 to 0112. All merged from `integrate/wave-1` and tested against a real database and in a browser ([review log](review-log.md), 2027-01-01). The demo company has meetings and tickets. On staging since 2027-01-01.

**M10-C05 · REVIEW** — "Try the demo" on the home and sign-in pages opens the demo company with a read-only account (D238). Off unless `DEMO_VISITOR_EMAIL` is set. Live on staging since 2026-12-31. The demo command now also spreads the dates of its deals over the past weeks (D239) and moves them forward every day, on staging too.

**M10-C01 follow-up · REVIEW** — The release stack can run the [platform admin](../infrastructure/release/README.md#platform-admin) on an address of its own (D231). It runs on staging since 2026-12-31 (D237).

**M02 public website motion · REVIEW** — D222 adds smooth links within the page, short page and section entrances, animated menu and answer disclosures and transitions between team examples. The public motion exception awaits owner review. Reduced motion and account navigation remain immediate.

**M02 public website follow-up · REVIEW** — The homepage now includes a pipeline and forecast preview. The homepage and Pricing share an interactive comparison of Starter, Growth and Business at $0, $15 and $29 per seat per month (D255). The examples use sample limits and do not start checkout. The original navigation, artwork and account flows remain available. See D219, D221 and D222 for the existing public website.

**M34-C01 follow-up · REVIEW** — The API now [invites the first Super Admin](../README.md#first-super-admin) on an empty, configured console (D216). The local invitation reached Mailpit.

**M10-C01 follow-up · REVIEW** — [Local, staging and production setup](../README.md#local-staging-and-production) (D215). Hostinger staging passed smoke, test email, browser and isolated database restore checks on 2026-12-29 (D230).

Updated at every large step so that a new session can continue without guessing. Verify against `git status` before relying on it.

| | |
|---|---|
| **Active chore** | None. **M34-C16** (support tickets, D228) and the three reliability fixes (review log, 2026-12-29) were approved on 2026-12-31. Phase 3, **M34-C12 to C15** (D224 to D227), was approved on 2026-12-31. Phase 2, **M34-C08 to C11** (D217, D218, D220, D223), and D232 were approved on 2026-12-31. Disputed payments (D233) and the notice to staff (D234) and its reminder (D235) were approved the same day. The export offer before a smaller plan (D236) was approved on 2026-12-31. The import fixes for plans without leads (review log, 2026-12-31) and every other chore that was in review were approved the same day. **Now:** nothing is in review; the launch waits for the owner (readiness checklist §4). New features, M34-C17 included, are paused until the launch blockers are settled. A local database needs `pnpm db:migrate` (0090 to 0101). The owner approved phase 1 of M34 and started phase 2 (C08 to C11) on 2026-12-26. The owner approved the customer-side drawings on 2026-12-25. Phase 1 (C01 to C07) was ordered by the owner on 2026-12-24. How to go on: the "Handoff" at the end of the [review log](review-log.md). M34-C01 (D206), C02 (D207), C03 (D208), C04 (D210), C05 (D211), C06 (D209) and C07 (D212) are done; D213 and D214 belong to them: operator sign-in, permissions, log, database role; the web app `apps/admin`; administrators and roles; businesses and suspension; users; system health, jobs and webhook logs. M22-C02 is done (D204): load and soak tests; conversation lists and waiting imports fixed; two targets missed (readiness items 31 and 32). M22-C01 is done (D202): security review of the post-MVP boundaries, 15 findings fixed, the last one, private mail, after the owner's decision (D203); 3 wait for the owner (readiness items 28 to 30). M21-C03 is done (D201): quote PDFs, share links, quotes by email; spike S-B passed and M21 is complete. M18-C07 is done (D200): files of emails, received and sent; M18 is complete. M17-C02 is done (D199): files on records with ClamAV. M21-C04 is done (D198): sales targets and their page. M21-C02 is done (D197): quotes on deals, their page and their number setting. M21-C01 is done (D196): product catalog and page. M24-C03 is done (D195): billing page, banners and emails to Owners; M24 is complete. M24-C02 is done (D194): checkout, portal, webhooks and invoices through Stripe in test mode; not yet run against a real Stripe account. M11-C02 is done (D193): workspace erasure. M24-C01 is done (D191): plans, trial, limits and the read-only lock, switched off by default. The owner tests M14 to M20 next. M20-C04 done (D189): lead routing. M20-C03 done (D188): rule builder, try on a record, run history. M20-C02 done (D187): schedule triggers. M20-C01 done (D186): rules and runs. M19 is done. M19-C05 done (D185): lead scoring. M19-C04 done (D184): lead sources report. M19-C03 done (D183): web forms. M19-C02 done (D182): public API v1. M19-C01 done (D181): API keys. M18-C07 earlier parts: D179 email HTML and merge, D180 record tab, timeline and search. M18-C06 done (D178): Microsoft 365. M18-C05 done (D177): Gmail. M18-C04 done (D176): sending, retry, templates and the composer. M18-C03 done (D175): conversation scope, the inbox page, assignment, status, notes and leads from conversations. M18-C02 done (D174): the inbound pipeline with a fake adapter, links and sync state. M18-C01 done (D173): mailbox accounts, personal connections, inboxes, Settings → Inboxes and My mailbox; worker fix (D173 item 8). M17-C03 done (D172): notifications, preferences, bell and page. M17-C01 done (D171): the signal stream, with imports and exports as first publishers. M16 done. M16-C05 done (D170): record shares for leads, contacts, companies and deals. M16-C04 done (D169): custom roles with team and department scopes. M16-C03 done (D168): departments, `recordScope`/`memberScope` in every module, role-name branches removed. M16-C01 and C02 done (D165, D166). M15 done (D162 to D164). M12, M13 and M14 done; spike S-A missed the budget (D159, readiness item 22). Target M14 to M20 (D151) |
| **Done so far** | M09 complete: D95 to D97 and D100, full suite 589 of 589 and a browser walk-through on 2026-12-12. M06 to M08 complete the same day. The single M06 failure of `reminders-browser` did not return and is unexplained |
| **Left** | M10-C04 is the owner's own deployment |
| **Then** | M12-C01 to C07, M13-C01 to C07, M14 to M20, M11-C02. Then M24-C02 and C03 (D151) |

## Milestones

| Milestone | Delivers | Status |
|---|---|---|
| M01 Foundation | Repo, local database/Redis, CI, health checks | ✅ Done (approved 2026-12-01, hosted CI passed) |
| M02 Authentication | Register, verify, sign in/out, password reset | ✅ Done (M02-C04 approved 2026-12-05, D44) |
| M03 Tenancy & platform base | Workspaces, members, teams, roles, audit, idempotency, staging | ✅ Done (approved 2026-12-05; staging accepted on the local rehearsal, D49) |
| M04 Customers & leads | Companies, contacts, leads | ✅ Done (M04-C04 approved 2026-12-07, D63) |
| M05 Sales | Pipelines, deals, Kanban, lead conversion | ✅ Done (M05-C01 to M05-C04 done) |
| M06 Engagement | Activity timeline, tasks, reminders | ✅ Done (D84; full suite and walk-through 2026-12-12) |
| M07 Background jobs | Reliable reminders and emails, purges | ✅ Done (D84; full suite and walk-through 2026-12-12) |
| M08 Search & analytics | Filters, search, dashboard, reports | ✅ Done (D84; full suite and walk-through 2026-12-12) |
| M09 Hardening | Security review, monitoring, load test | ✅ Done (D84; full suite and walk-through 2026-12-12) |
| M10 Release | Deployment, backups, demo data | In progress (D102) |
| M11 Customer readiness | Workspace erasure; export only if legal review requires it | In progress |
| M12 | Post-MVP foundation: principals, participants, public guard, vault, safe HTTP, blob store, conditions | Done (D151); done with M11-C02 |
| M13 | Integrations and lead capture | Done (D151); real provider adapters wait for the owner's app registrations; acquisition erasure runs since M11-C02 |
| M14 | Customization: option sets, custom fields, tags, saved views | Done (D151); spike S-A missed the list budget (D159, readiness item 22) |
| M15 | Import and export | Done: C01 to C03 (D162 to D164) |
| M16 | Merge, bulk reassignment, departments, custom roles, sharing | Done: C01 to C05 (D165, D166, D168 to D170) |
| M17 | Files, live signals and notifications | Built: C01, C03 (D171, D172); C02 files (D199), approved 2026-12-31 |
| M18 | Email conversations | Built (D173 to D180); C07 with attachments (D200), approved 2026-12-31 |
| M19 | API keys, public API, web forms, lead scoring | Done (D181 to D185), approved 2026-12-31 |
| M20 | Automation and lead routing | Done (D186 to D189), approved 2026-12-31 |
| M21 | Products, quotes, targets | Done: C01 to C04 (D196 to D198, D201), approved 2026-12-31 |
| M22 | Release readiness | C01 security review (D202) and C02 load and soak tests (D204) done, approved 2026-12-31; C03, the release, waits for the owner |
| M23 | Two-step sign-in | Done: C01, C02 (D240), approved 2027-01-02 |
| M25 | WhatsApp and consent | C01 consent done (D250), approved 2027-01-02. C02 and C03 wait for the owner's Meta registration |
| M26 | Calendar | C01 to C03 done (D242, D246), approved 2027-01-02. Real Google and Microsoft accounts wait for the app registrations |
| M27 | Marketing | C01 segments done (D251), approved 2027-01-02. C02 to C04 wait for the campaign email provider and the country |
| M28 | Support tickets | Done: C01 to C03 (D245, D247, D248), approved 2027-01-02 |
| M30 | Team report and webhooks | Done: C01, C02 (D243, D244), approved 2027-01-02 |
| M24 | Billing | Done (D191, D194, D195), approved 2026-12-31; switched off. Prices set to 0, 15 and 29 USD (D254); limits still samples |
| M34 | Platform admin | Phase 1 done: C01 to C07 (D206 to D214), approved 2026-12-26. Phase 2 done: C08 to C11 (D217, D218, D220, D223, D232), approved 2026-12-31. Disputed payments (D233) and the notices about them (D234, D235) approved the same day. Phase 3 done: C12 to C15 (D224 to D227), approved 2026-12-31. Of phase 4: C17 (D241) and C18 (D249) done, approved 2027-01-02; C16 (D228), approved the same day, and so is the export offer before a smaller plan (D236) |

## Status rules

`NOT_STARTED` → `IN_PROGRESS` → `REVIEW` → `DONE`. `BLOCKED` can occur at any point. `DONE` requires the owner's approval. An agent may only set `REVIEW`, except under the standing approval in advance of [autonomous delivery](governance/autonomous-delivery.md) (D84), where a verified chore may be set `DONE`. Only one chore is active at a time. Full evidence for every review is in the [review log](review-log.md).

## Chores

| Chore | Description | Status | Approval / evidence |
|---|---|---|---|
| M01-C01 | Initialize pnpm/Turbo web/api/worker and shared packages; pin versions | DONE | Owner approved 2026-12-01 |
| M01-C02 | Docker Postgres/Redis, env validation, Drizzle pool/migration and seed tooling | DONE | Owner approved 2026-12-01 |
| M01-C03 | Health endpoints, lint/typecheck/test/build CI and fresh-clone README | DONE | Owner approved 2026-12-01. [Hosted CI run](https://github.com/Jobayer98/folio-crm/actions/runs/46677311556) passed for `60bdac2` |
| M02-C01 | Users/session/token migrations and password hashing | DONE | Owner approved 2026-12-01 |
| M02-C02 | Register/verify and local mail adapter plus client pages | DONE | Owner approval recorded in the M02-C03 review (2026-12-03) |
| M02-C03 | Login/refresh/logout, cookies/CSRF and client session handling, plus auth UI Phases 1–2 | DONE | Owner approval recorded in the M02-C04 review (2026-12-03) |
| M02-C04 | Forgot/reset UI/API, replay and rate-limit tests | DONE | Owner approved 2026-12-05 (D44). 14 tests passed; M02 exit scenario passed |
| M03-C01 | Workspaces, memberships, idempotency, rate limiter, bootstrap policies, onboarding, switcher, general settings, app shell | DONE | Owner approved 2026-12-05, with DESIGN.md and the listed deviations. See the [review log](review-log.md) |
| M03-C02 | Shared pool and unit of work, tenant context, RLS on Tenancy tables, Identity and Health on the pool | DONE | Owner approved 2026-12-05. See the [review log](review-log.md) |
| M03-C03 | Request pipeline and IDs, permission table, visibility scope, member list and roles, audit append | DONE | Owner approved 2026-12-05, with the audit actions and I-4 (D46). See the [review log](review-log.md) |
| M03-C04 | Teams, invitations (local delivery), deactivation, last-Owner protection, members and teams UI | DONE | Owner approved 2026-12-05, with D47. See the [review log](review-log.md) |
| M03-C05 | Staging skeleton: images, Caddy, migration job, staging deploy and smoke tests | DONE | Owner approved 2026-12-05 on the local rehearsal (D49); first Azure deploy deferred. See the [review log](review-log.md) |
| M04-C01 | Companies, archive and restore, list and detail | DONE | Owner approved 2026-12-05, with D54 and D55. See the [review log](review-log.md) |
| M04-C02 | Contacts, email uniqueness, company link, phone input | DONE | Owner approved 2026-12-06, with D59. See the [review log](review-log.md) |
| M04-C03 | Leads, assignment, transitions, archive, list and detail | DONE | Owner approved 2026-12-06, with D61 and D62. See the [review log](review-log.md) |
| M04-C04 | Duplicate hints, basic filters, permission regression | DONE | Owner approved 2026-12-07, with D63. See the [review log](review-log.md) |
| M05-C01 | Pipelines, stages, settings with the template | DONE | Owner approved 2026-12-07 ("move to next"), with the Deals page redesign. See the [review log](review-log.md) |
| M05-C02 | Deals, deal contacts, first history entry, currency lock, detail and list | DONE | Owner approved 2026-12-08, with the deal list as the default Deals view. See the [review log](review-log.md) |
| M05-C03 | Lead conversion, idempotency, conversion dialog | DONE | Owner approved 2026-12-08, with D65 and its amendment (archived leads are not convertible). See the [review log](review-log.md) |
| M05-C04 | Move, close, reopen, history snapshots, `deal-won` outbox write | DONE | Owner approved 2026-12-08, with D66. See the [review log](review-log.md) |
| M05-C05 | Board, reorder and rebalance, keyboard board, concurrency tests | DONE | Owner approved 2026-12-11. See the [review log](review-log.md) |
| M06-C01 | Activities and quick log | DONE | Owner approved 2026-12-11, with D75. See the [review log](review-log.md) |
| M06-C02 | Timelines with converted-lead history | DONE | Owner approved 2026-12-11, with D76. See the [review log](review-log.md) |
| M06-C03 | Tasks, assignee policy, My Tasks | DONE | Approved in advance by the owner 2026-12-12 (D84), with D82 and D83. See the [review log](review-log.md) |
| M06-C04 | Reminders, generations, limits | DONE | Approved in advance by the owner (D84), with D85. See the [review log](review-log.md) |
| M07-C01 | Outbox relay, consumers, failure records, reconciliation | DONE | Approved in advance by the owner (D84), with D86. See the [review log](review-log.md) |
| M07-C02 | Reminder delivery | DONE | Approved in advance by the owner (D84), with D87. See the [review log](review-log.md) |
| M07-C03 | Email provider adapter; production registration and recovery | DONE | Approved in advance by the owner (D84), with D88. Works with any SMTP provider; the provider (D11) is still to be chosen. See the [review log](review-log.md) |
| M07-C04 | Onboarding task handler; failed-event replay CLI | DONE | Approved in advance by the owner (D84), with D89. See the [review log](review-log.md) |
| M07-C05 | Daily purges; Identity `purgeExpired` | DONE | Approved in advance by the owner (D84), with D90. See the [review log](review-log.md) |
| M08-C01 | Query compiler, owner descriptors, filter builder | DONE | Approved in advance by the owner (D84), with D91. See the [review log](review-log.md) |
| M08-C02 | Owner search; global search | DONE | Approved in advance by the owner (D84), with D92. See the [review log](review-log.md) |
| M08-C03 | Report aggregates; dashboard | DONE | Approved in advance by the owner (D84), with D93. See the [review log](review-log.md) |
| M08-C04 | Funnel, stage duration, EXPLAIN benchmarks | DONE | Approved in advance by the owner (D84), with D94. See the [review log](review-log.md) |
| M09-C01 | Security review; audit list UI | DONE | Approved in advance by the owner (D84), with D95. See the [review log](review-log.md) |
| M09-C02 | Logs, metrics, traces, alerts | DONE | Approved in advance by the owner (D84), with D96. See the [review log](review-log.md) |
| M09-C03 | Concurrency, failure-recovery, end-to-end and memory-profile suites | DONE | Approved in advance by the owner (D84), with D97. See the [review log](review-log.md) |
| M09-C04 | Load test and evidence-based tuning | DONE | Approved in advance by the owner (D84), with D100. See the [review log](review-log.md) |
| M10-C01 | Production images and pipeline | DONE | Approved in advance by the owner (D84), with D102: one-command Docker release stack, verified locally 2026-12-18. See the [review log](review-log.md) |
| M10-C02 | Backups, restore drill, alerts, runbooks | DONE | Approved by the owner 2026-12-31. Backup, restore drill (36 s) and runbook done (D102). The alert channel and off-site copies are the owner's choice. See the [review log](review-log.md) |
| M10-C03 | Fictional demo data, README and documentation | DONE | Approved in advance by the owner (D84), with D103: `docker compose run --rm demo`, browser walkthrough as Owner and Rep 2026-12-18. See the [review log](review-log.md) |
| M10-C04 | Owner-approved production deployment | NOT_STARTED | — |
| M11-C01 | Erasure request and cancel; completion email | DONE | Approved in advance (D84, D150). Waiting period from `ERASURE_WAITING_DAYS`, 30 by default, `[OPEN]` W10. See the [review log](review-log.md) |
| M11-C02 | Erasure runner, ledger, module purgers, restore re-application | DONE | Approved by the owner 2026-12-31. D193. Row security for `erasure_ledger` added in migration 0081 (2026-12-23). See the [review log](review-log.md) |
| M11-C03 | Workspace export, only if legal review requires it | NOT_STARTED | — |
| M12-C01 | Principal kinds: Tenancy `Principal`, delegable permissions, resolver kind; Audit kinds and columns; outbox envelope columns | DONE | Approved in advance (D84, D150, D151). See the [review log](review-log.md) |
| M12-C02 | Participant registry; purges and erasure purgers moved onto it | DONE | Approved in advance (D84, D150, D151). See the [review log](review-log.md) |
| M12-C03 | Public endpoint guard and inbound ledger | DONE | Approved in advance (D84, D150, D151). Payload retention 7 days per source, `[OPEN]` W10. See the [review log](review-log.md) |
| M12-C04 | Secret vault and rotation job | DONE | Approved in advance (D84, D150, D151). See the [review log](review-log.md) |
| M12-C05 | Safe HTTP client and the architecture-check rule | DONE | Approved in advance (D84, D150, D151). See the [review log](review-log.md) |
| M12-C06 | Blob store, local-disk adapter, erasure participant | DONE | Approved in advance (D84, D150, D151). Erased with the workspace since M11-C02. See the [review log](review-log.md) |
| M12-C07 | Condition engine | DONE | Approved in advance (D84, D150, D151). See the [review log](review-log.md) |
| M13-C01 | Integrations schema, provider registry with the custom-webhook descriptor, permissions, list and detail operations, Settings → Integrations pages (read-only) | DONE | Approved in advance (D84, D150, D151). See the [review log](review-log.md) |
| M13-C02 | Custom webhook: create, signing secret, rotation, per-connection intake, hand-off and consumer registration | DONE | Approved in advance (D84, D150, D151). See the [review log](review-log.md) |
| M13-C03 | OAuth framework, credentials and refresh, reauthorize, disconnect and revocation, per-provider intake and account routes | DONE | Approved in advance (D84, D150, D151). See the [review log](review-log.md) |
| M13-C04 | Health, deliveries list, replay, sync-run records, erasure | DONE | Approved in advance (D84, D150, D151). See the [review log](review-log.md) |
| M13-C05 | Leads `createFromIntegration` and `duplicateLeadIds`; Customers `duplicateContactIds` | DONE | Approved in advance (D84, D150, D151). See the [review log](review-log.md) |
| M13-C06 | Capture sources, mappings, grammar, test operation; Lead capture section and dialogs | DONE | Approved in advance (D84, D150, D151). See the [review log](review-log.md) |
| M13-C07 | Delivery processing, submissions, default owner and duplicates, the lead's capture history panel, erasure; custom webhook end to end | DONE | Approved in advance (D84, D150, D151). See the [review log](review-log.md) |
| M14-C01 | Option sets with seeds; lead source as an option set; lifecycle stage on contacts and companies | DONE | Approved in advance (D84, D150, D151). See the [review log](review-log.md) |
| M14-C02 | Custom field definitions; Settings → Customization | DONE | Approved in advance (D84, D150, D151). See the [review log](review-log.md) |
| M14-C03 | Custom values on leads, contacts, companies and deals; forms and record pages | DONE | Approved in advance (D84, D150, D151). See the [review log](review-log.md) |
| M14-C04 | Custom descriptors in filters, sorts and columns; indexes | DONE | Approved in advance (D84, D150, D151). AC-CFG-020 not met (D159). See the [review log](review-log.md) |
| M14-C05 | Tags | DONE | Approved in advance (D84, D150, D151). Workspace limit 500 is `[OPEN]` (D160). See the [review log](review-log.md) |
| M14-C06 | Saved views, default views, views bar; erasure participant | DONE | Approved in advance (D84, D150, D151). See the [review log](review-log.md) |
| M15-C01 | Import participants in Customers and Leads; upload, parsing, staging, mapping; wizard steps 1–2 | DONE | Approved in advance (D84, D150, D151). Decisions D162. See the [review log](review-log.md) |
| M15-C02 | Dry run, commit process manager, issues file, purge; wizard steps 3–4 and imports list | DONE | Approved in advance (D84, D150, D151). Decisions D163. See the [review log](review-log.md) |
| M15-C03 | Export participants, streaming and job exports, download, expiry; export dialog; erasure | DONE | Approved in advance (D84, D150, D151). Decisions D164. See the [review log](review-log.md) |
| M16-C01 | Bulk reassignment with participants in Customers, Leads, Sales and Engagement | DONE | Approved in advance (D84, D150, D151). Decisions D165. See the [review log](review-log.md) |
| M16-C02 | Merge of contacts and companies with participants; undo | DONE | Approved in advance (D84, D150, D151). Decisions D166. Undo window `MERGE_UNDO_HOURS`, 24 by default, `[OPEN]`. See the [review log](review-log.md) |
| M16-C03 | Departments; the scope description in the compiler and `assertVisible` | DONE | Approved in advance (D84, D150, D151). Decisions D167, D168. See the [review log](review-log.md) |
| M16-C04 | Custom roles | DONE | Approved in advance (D84, D150, D151). Decisions D169. `CUSTOM_ROLES_MAX`, 20 by default, `[OPEN]`. See the [review log](review-log.md) |
| M16-C05 | Record sharing | DONE | Approved in advance (D84, D150, D151). Decisions D170. Share semantics stay `[OPEN]` for the owner. See the [review log](review-log.md) |
| M17-C01 | Signal stream (SSE) and publishing | DONE | Approved in advance (D84, D150, D151). Decisions D171. BR-PLT-016 limits measured. See the [review log](review-log.md) |
| M17-C02 | Files: upload, detection, limits, scanner port and adapter, download, rename, delete, register, merge and erasure; Files panel | DONE | Approved by the owner 2026-12-31. D199. Scanner: ClamAV on the same host. See the [review log](review-log.md) |
| M17-C03 | Events promoted for notifications; notifications, preferences, bell and page | DONE | Approved in advance (D84, D150, D151). Decisions D172. See the [review log](review-log.md) |
| M18-C01 | Accounts, inboxes, members, channels; personal connections in Integrations; Settings → Inboxes | DONE | Approved in advance (D84, D150, D151). Decisions D173. See the [review log](review-log.md) |
| M18-C02 | Inbound pipeline with a fake adapter: resolution, threading, links, unmatched list, sync state | DONE | Approved in advance (D84, D150, D151). Decisions D174. See the [review log](review-log.md) |
| M18-C03 | Conversation scope, inbox UI, assignment, status, notes, lead from conversation, events and signals | DONE | Approved in advance (D84, D150, D151). Decisions D175. See the [review log](review-log.md) |
| M18-C04 | Sending, templates, composer | DONE | Approved in advance (D84, D150, D151). Decisions D176. See the [review log](review-log.md) |
| M18-C05 | Gmail adapter | DONE | Approved in advance (D84, D150, D151). Decisions D177. Google's review is the owner's (readiness item 25). See the [review log](review-log.md) |
| M18-C06 | Microsoft 365 adapter | DONE | Approved in advance (D84, D150, D151). Decisions D178. Publisher verification is the owner's (readiness item 26). See the [review log](review-log.md) |
| M18-C07 | Sanitized rendering, attachments, record Emails tab and timeline, search, merge and erasure | DONE | Approved by the owner 2026-12-31. D179, D180, and attachments D200 |
| M19-C01 | API keys, principal resolution, API keys page | DONE | Approved by the owner 2026-12-31. D181. AC-INT-023 and AC-INT-024 are also proven over HTTP with M19-C02 |
| M19-C02 | Public API v1 bundle and endpoints | DONE | Approved by the owner 2026-12-31. D182. The deprecation period stays `[OPEN]` |
| M19-C03 | Web forms as capture sources, builder, hosted page, public endpoints, spam defences, consent | DONE | Approved by the owner 2026-12-31. D183 |
| M19-C04 | Lead sources report | DONE | Approved by the owner 2026-12-31. D184 |
| M19-C05 | Lead scoring | DONE | Approved by the owner 2026-12-31. D185 |
| M20-C01 | Events promoted; rules, versions, catalogue, dispatcher, conditions, runs, authority, runaway control; erasure | DONE | Approved by the owner 2026-12-31. D186 |
| M20-C02 | Schedule triggers | DONE | Approved by the owner 2026-12-31. D187 |
| M20-C03 | Rule builder, dry run, run history | DONE | Approved by the owner 2026-12-31. D188 |
| M20-C04 | Lead routing; Leads `assignment-policy`; "Routing rules" owner setting; public API `route` | DONE | Approved by the owner 2026-12-31. D189 |
| M21-C01 | Product catalog and page | DONE | Approved by the owner 2026-12-31. D196. See the [review log](review-log.md) |
| M21-C02 | Quotes: lines, money, states, versions, numbers, expiry, answer; deal panel, quote page, number setting | DONE | Approved by the owner 2026-12-31. D197. See the [review log](review-log.md) |
| M21-C03 | Quote PDFs, share links, quote PDFs in emails; spike S-B | DONE | Approved by the owner 2026-12-31. D201. See the [review log](review-log.md) |
| M21-C04 | Sales targets and attainment; targets page; merge and erasure of quotes and targets | DONE | Approved by the owner 2026-12-31. D198. See the [review log](review-log.md) |
| M22-C01 | Independent security review of every post-MVP boundary; fixes | DONE | Approved by the owner 2026-12-31. D202; the High finding on private mail is fixed (D203). See the [review log](review-log.md) |
| M22-C02 | Load and soak tests with W1–W4 data volumes; budgets confirmed | DONE | Approved by the owner 2026-12-31. D204; large imports and email search miss their targets. See the [review log](review-log.md) |
| M24-C01 | Plans, subscriptions, trial, entitlements port, meters, lock; off by default | DONE | Approved by the owner 2026-12-31. D191 |
| M24-C02 | Stripe: checkout, portal, webhooks, invoices; test mode | DONE | Approved by the owner 2026-12-31. D194 |
| M24-C03 | Billing page, banners, emails to Owners | DONE | Approved by the owner 2026-12-31. D195. See the [review log](review-log.md) |

Non-chore work also under review: D13 (contract-first OpenAPI), D14 (module boundaries), D69 (code comment standard and cleanup, REVIEW) D70 (loading-state architecture across the web app, REVIEW) D71 (motion scale and overlay motion, step 1 of the shell refinement, REVIEW) D72 (grouped sidebar and workspace switcher, step 2, REVIEW) D73 (header breadcrumb and user menu, step 3, REVIEW) D74 (workspace home getting-started steps, step 4, REVIEW) D78 (visual refresh of the built UI through M06 to the approved `design/mockups`, REVIEW) and D79 (sign-in opens a workspace; fixes from a manual QA pass and a slow-network audit, REVIEW). D80 (activity times and expected close dates start on 1 January 2000) is implemented, REVIEW. D81 (shadcn controls, mockup loading skeletons, drag and drop by `@dnd-kit/core`) is implemented, REVIEW. See [decisions](decisions.md) and their [review log entries](review-log.md).

Design program: complete (D42). Phases 0–8 were approved on 2026-12-04 and 2026-12-05 (D15–D42); Phase 7 revised the chore list to the one below (D41). Implementation resumes with M03-C01 once the decisions in the [readiness checklist](governance/readiness-checklist.md#4-owner-decisions-in-the-order-they-block) are made. Phase history is in the [design program tracker](planning/design-program.md#phase-tracker).

## Known limitations today

- Email goes to the local mail catcher (Mailpit) until a provider is chosen (D11). The SMTP adapter for it is built (D88).
- Performance targets have not been measured. Load testing is in M09.
- Browser testing covers Chromium only. Screen readers and other browsers have not been tested.
- `pnpm audit` reports six moderate advisories, all in development tooling, and no high or critical ones.
- Open findings from the code review of 2026-12-05 (details in the [review log](review-log.md)), each with the stage that must fix it: ~~rate limits key on the proxy's address~~ fixed in M03-C05 (SEC-01, I-3, D23); an unverified registration can pre-claim someone else's email (SEC-02; before production, needs an expiry rule from the owner); failed and successful sign-ins both count toward the per-account limit, so a known email can be kept locked (SEC-04; M09 or earlier); no general per-user API limit on workspace routes yet (SEC-05; M09); unexpected errors return 503 rather than 500 (CR-4; M09-C02 with structured logging); security headers partly added by Caddy in M03-C05 (script CSP with nonces and HSTS still open: M09 and production); the refresh cookie path is `/` (M10).

## Release gate

The MVP ships only when all of these hold: every item on the [release checklist](implementation-plan.md#release-checklist-mvp) is approved, no deferred feature has been introduced, and deployment and backup-restore evidence is recorded.
