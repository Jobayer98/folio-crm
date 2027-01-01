# Requirements — MVP

Status: Proposed baseline. R01 is implemented; everything else is not started.

## Product

**Folio** (provisional name) is a CRM for small businesses: agencies, retailers and small B2B teams. A sales team captures leads, turns them into customers and deals, moves deals through a pipeline, follows up with tasks and reminders, and sees sales results. The MVP supports a manual sales workflow with no industry-specific features.

**Who uses it:** four fixed roles in each workspace.

| Role | In one sentence |
|---|---|
| Owner | Runs the workspace. Can do everything, including appointing Admins |
| Admin | Manages members, pipelines and the audit log. Cannot change the Owner |
| Manager | Works their own records plus those of the teams they manage |
| Rep | Creates and edits only their own records |

Problem statement, segments, personas, objectives and success measures are drafted in [product/vision.md](product/vision.md) (Phase 1, approved with D24). Targets for the success measures remain `[OPEN]`.

## Functional requirements

| ID | Requirement and acceptance | Milestone | Status |
|---|---|---|---|
| **Accounts and access** | | | |
| R01 | Register, verify email, log in, refresh session, log out, reset password. Expired or reused tokens are rejected. | M02 | Done (D44) |
| R02 | Create a workspace together with its owner. Switch between workspaces the user belongs to. Invite by email; an invitation is accepted once. Deactivate members. The last active owner can never be removed. | M03 | Not started |
| R03 | Fixed Owner/Admin/Manager/Rep roles with explicit managed teams. Everything is denied unless allowed. Owner manages the workspace. Owner/Admin manage membership, pipelines and audit. Managers manage their teams' records. Reps create and edit only their own records. | M03 | Not started |
| **Customers and leads** | | | |
| R04 | Create, edit and archive companies and contacts. A contact optionally belongs to one company. An active contact's email is unique within a workspace. Duplicates are suggested, never merged automatically. | M04 | Not started |
| R05 | Capture leads manually, assign and qualify them: NEW → CONTACTED → QUALIFIED → CONVERTED. Disqualify from any of the first three with a reason. Finished leads cannot change, except authorized archive. | M04 | Not started |
| R06 | Converting a qualified lead creates or reuses a contact, with an optional company and deal. Conversion is all-or-nothing, happens once, and is safe to retry. The original lead is kept. | M05 | Not started |
| **Sales** | | | |
| R07 | Custom pipelines with OPEN, WON and LOST stages. Open stages have a win probability of 0–100; won is 100, lost is 0. A stage that holds open deals, or the last stage of a required category, cannot be archived; closed deals keep their archived stage (D50). | M05 | Not started |
| R08 | Create and edit deals with multiple contacts, at most one primary. Order, move, close and reopen on a Kanban board. A loss reason is required. Editing a stale copy returns a conflict (409). History is recorded on creation and every stage change. | M05 | Not started |
| **Engagement** | | | |
| R09 | Log a call, email, meeting or note against one record. A related timeline includes converted lead history only if the user may see it, without duplicates. | M06 | Not started |
| R10 | Tasks with assignee, due date, priority (LOW/NORMAL/HIGH) and state (PENDING/COMPLETED/CANCELLED). Overdue is calculated. The assignee must be active and allowed to see the target record. | M06 | Not started |
| R11 | Scheduled reminders that can be cancelled, rescheduled and retried, and are rechecked before sending. One fixed onboarding task is created once per won deal. | M06–M07 | Not started |
| **Insight and control** | | | |
| R12 | Secure nested filters, stable pagination and global search. Permissions apply before any filter. | M04, M08 | Not started |
| R13 | Dashboard and reports: open value, won value, win rate, conversion, average deal size, sales cycle, weighted forecast and stage duration. | M08 | Not started |
| R14 | Audit critical changes. Authorized users can page through the audit log. No secrets are recorded. | M03, M09 | Not started |
| R15 | HTTPS deployment, CI, monitoring, backup and verified restore. | M01, M03 (staging), M09, M10 | CI done. Rest not started |

## Business rules

**Visibility.** Owner and Admin see everything in the workspace. A Manager sees their own records plus those of explicitly managed teams. A Rep sees their own records. Unassigned records are visible only to Owner and Admin. Related records are checked independently, so nothing leaks through counts, duplicate suggestions or timelines.

**Ownership changes.** Reps cannot reassign or archive. Managers can reassign and archive within their managed scope, including the destination owner. Nobody can claim an unassigned record for themselves. A Rep's new records belong to the Rep; a Manager's default to the Manager or a managed member.

**Membership.** An Admin cannot modify the Owner's membership or grant the Owner role. Only the Owner can appoint an Admin. Deactivating a member keeps their records.

**Records.** Archive never hard-deletes. Deals cannot move between pipelines. A closed deal must be reopened before changing stage or closing amount. Reopening clears the current close fields and keeps the historical snapshot.

**Workspace settings.** Each workspace has one currency, which cannot change after its first deal, and an IANA timezone.

## Report definitions

All dates use the workspace timezone, as half-open ranges [start, end) converted to UTC. Money is returned as a decimal string, counts as integers. A zero denominator returns null, not zero.

| Metric | Definition |
|---|---|
| Open pipeline value | Sum of current open deal amounts. A current snapshot, not filtered by close date |
| Won value | Sum of closing amounts of deals currently won and closed in the period. Booked value, not cash collected |
| Win rate | Won ÷ (won + lost), for deals currently closed in the period |
| Lead conversion | Leads created in the period that have been converted by query time ÷ leads created in the period |
| Average deal size | Won value ÷ won count |
| Sales cycle | Average time from deal creation to its current win |
| Weighted forecast | Sum of open amount × stage probability. A current snapshot |
| Stage duration | Time between consecutive deal-history entries that change the stage (`CREATED`, `STAGE_CHANGED`, `WON`, `LOST`, `REOPENED`). Repeated visits count separately. The current visit ends at the report time. Scope is the deals the user may see now |
| Team report | Leads, deals, activities, tasks and first response for each member in a period ([Analytics](modules/analytics/specification.md)) |
| Support report | Tickets created in the period, as they stand now: count, times, and targets met ÷ (met + missed) ([Support](modules/support/specification.md)) |

Reports reflect current state: a reopened deal drops out of won/lost totals until it closes again, so past period totals can change. Immutable historical reporting would be a separate metric (decision D05).

**Historical reporting limitations (MVP, D05 and D64).** These are known and accepted:
- A report shows the period as it looks now, not as it looked when the period ended. Reopening, archiving or reassigning a deal, or a change of who the viewer may see, changes earlier periods' totals.
- Open pipeline value and weighted forecast are current snapshots only; there is no "pipeline value on 1 March".
- Weighted forecast uses each stage's probability now; a changed probability applies to every open deal at once.
- There are no period snapshots, trend lines across closed periods or learned (historical) win probabilities.

Sales keeps an append-only deal history with pipeline, stage, category, probability and amount snapshots at every lifecycle change, so these can be added later as separate metrics without redesigning Sales (D64).

## Non-functional targets

Scale and speed were measured on a development laptop in M09 and met (D100); they are measured again on the production server. The others are design targets.

| Area | Target |
|---|---|
| Scale | 100 workspaces × 50 employees, 100k CRM records per workspace, 100 concurrent users |
| Speed | Standard API calls under 300 ms at the 95th percentile, under a documented representative load |
| Recovery | Lose at most 24 hours of data (RPO); back online within 2 hours (RTO). Daily encrypted off-site backups kept for 30 days |
| Availability | Single server; no high-availability guarantee |
| Accessibility | WCAG 2.2 AA target, fully keyboard accessible |
| Devices | Responsive web on desktop and mobile; no native app |
| Quality | No promise of zero defects |

## Out of scope for the MVP

The MVP is capabilities CAP-001–CAP-023 in the [product scope](product/scope.md) (D24). Everything else, including custom fields, mailbox sync, workflow builder, marketing, invoicing, payments, AI scoring, customer support, native mobile apps, third-party integrations and billing, is classified there by release. Transactional email is allowed. Configurable pipelines and standard-field metadata are in scope ([metadata-driven design](metadata-driven-design.md)); custom fields are not. Deferred features are designed only to charter depth by the [design program](planning/design-program.md) and are not implemented without a separate approval (D15).

## Standards that apply to every feature

- [Security](security.md), [validation](validation-standards.md) and [engineering standards](engineering-standards.md).
- **API consistency:** every HTTP operation has one versioned YAML contract. CI must reproduce the committed bundle and frontend types, detect undocumented operations and unapproved breaking changes, and verify real requests and responses, including errors. Each chore report records security coverage, the reviewed baseline revision and the Swagger check.
