# Folio CRM: start here

Status: Living overview. Last updated 2026-12-29.

## What Folio is

A CRM for small businesses such as agencies, retailers and small B2B teams. A sales team captures leads, converts them into contacts, companies and deals, moves deals through a pipeline, follows up with tasks and reminders, and sees results on a dashboard. Each business gets a private **workspace** with four roles: Owner, Admin, Manager and Rep.

## Where we are

The [first Super Admin setup](../README.md#first-super-admin) now runs at API startup for an empty, configured console (D216). The release stack can now run the [platform admin](../infrastructure/release/README.md#platform-admin) too (D231), and staging does since 2026-12-31 (D237).

| | |
|---|---|
| **Built** | The MVP, M01 to M09: sign-in, workspaces and roles, leads, contacts, companies, pipelines and deals, activities and tasks, reminders and email, search, dashboard and reports, hardening. Then M12 platform pieces, M13 integrations and lead capture, M14 customization (fields, pick lists, tags, saved views), M15 CSV import and export, M16 bulk reassignment, merge of contacts and companies, departments with one scope API in every module, custom roles and record sharing, and M17 live signals, in-app notifications and files on records. It runs locally in Docker |
| **In progress** | M10 release. [Staging](https://crm.jocode.live) runs on Hostinger with the demo company, real email through Gmail and the platform admin (D215, D230, D237). Use fictional data only. The [review log](review-log.md) records the deployment and database restore. Production awaits owner approval. |
| **Next to build** | M18 email conversations: mailboxes, inboxes (D173), the inbound pipeline (D174), the inbox (D175), sending and templates (D176) and the Gmail and Microsoft 365 adapters (D177, D178) are built. Customers can connect them after Google's review and Microsoft's publisher verification (readiness items 25, 26). Emails also show on records, timelines and in search (D179, D180). M18 is complete: emails carry files both ways (D200). M19 is built: API keys, public API, web forms, lead sources report and lead scoring (D181 to D185). M20 is built: automation rules, schedules, the rule builder, run history and lead routing (D186 to D189). M24-C01 is built: sample plans, trial, plan limits and the read-only lock, payment through Stripe in test mode (M24-C02, D194), and the billing page, banners and emails (M24-C03, D195), all switched off by default (D191). M21 is built: the product catalog (D196), quotes (D197), their PDFs and share links (D201) and sales targets (D198). M17-C02 is built: files on records, checked by ClamAV (D199). All of it is approved (2026-12-31). Two-step sign-in (M23), calendar with booking pages (M26), support tickets (M28), and the team report with webhooks (M30) are built and in review (D240 to D248). Next: M22 release readiness. [Build order](implementation-plan.md#build-order) |
| **Designed, not built** | WhatsApp, marketing campaigns, invoices, AI assistant, website builder (M25, M27, M29, M31, M32; accepted, D150). Also the lead ads adapters for Google, Meta and TikTok (D123, D125, D127). Summary in the [consistency review](planning/post-mvp-consistency-review.md) |
| **Being built** | [Platform admin](modules/operator-console/specification.md) for your own staff (D205): 20 chores. Staff sign-in, permissions and log (D206), the website with sign-in, audit log and own account (D207), administrators and roles (D208), and system health, jobs and webhook logs (D209) are built, and so are businesses with suspension (D210) users (D211), and the overview with notices and search (D212). Phase 1 is approved (2026-12-26). Phase 2, money, is approved (2026-12-31): plans with versions (D217), coupons with add-ons (D218), invoices, payments and refunds (D220), and subscriptions with their actions (D223, D232). Disputed payments (D233) and the notices to staff (D234, D235) are approved. Phase 3 is approved (2026-12-31): modules and feature flags (D224), integration providers (D225), system emails (D226) and announcements (D227). Phase 4 has started: customers can write to your support and your staff answers (D228, approved 2026-12-31). Before a plan without some modules begins, a business can export their data (D236, approved 2026-12-31). A plan now really decides which modules a workspace has |
| **Status of every chore** | [progress.md](progress.md) |

## What waits on you

1. **Production hosting and email** (D08, D11) still need confirmation. Hostinger and a Gmail account are in use for staging.
2. **Legal answers** (jurisdiction, retention, erasure waiting period, W10): needed before real customers. Erasure itself is built (D193) and waits 30 days until you choose.
3. **Plan limits and country of registration**: needed before billing can be switched on. Prices are 0, 15 and 29 USD per seat a month (D254); the limits are samples. The provider is Stripe (D192).

The full list, in the order each decision blocks work, is in the [readiness checklist](governance/readiness-checklist.md#4-owner-decisions-in-the-order-they-block).

## How the system works

```mermaid
flowchart LR
  Browser --> Proxy[HTTPS proxy] --> Web[Web app] & API[API]
  API --> DB[(PostgreSQL)]
  API --> Q[(Redis queues)] --> Worker[Worker: reminders & email]
```

- One web app, one API and one background worker, on one server with one database.
- **Workspaces are isolated twice.** The API checks membership and role on every request, and the database refuses to return another workspace's rows.
- **Nothing important is lost in a crash.** Emails and reminders are queued in the database in the same step as the change that triggers them.
- **The API is designed before it is built**, and CI checks that the web app and API still agree.

More: [architecture](architecture.md).

## Document map

**Plan and status**

| Document | Answers |
|---|---|
| [implementation-plan.md](implementation-plan.md) | What gets built, in which order, chore by chore |
| [progress.md](progress.md) | Where are we? |
| [governance/readiness-checklist.md](governance/readiness-checklist.md) | Which of my decisions blocks what? |
| [decisions.md](decisions.md) | What has been decided? |
| [planning/traceability-matrix.md](planning/traceability-matrix.md) | Which chore builds each requirement, and which test proves it? |
| [planning/design-program.md](planning/design-program.md) | How the design was done, phase by phase |
| [planning/post-mvp-consistency-review.md](planning/post-mvp-consistency-review.md) | Do the post-MVP designs fit together? Which recommendations and open questions remain? |

**Product and design**

| Document | Answers |
|---|---|
| [product/vision.md](product/vision.md), [product/scope.md](product/scope.md) | Why Folio exists, and what is in each release |
| [requirements.md](requirements.md) | Business rules, report definitions, targets |
| [product/glossary.md](product/glossary.md) | What each term and ID means |
| [modules/README.md](modules/README.md) | Exactly what each module does |
| [workflows/README.md](workflows/README.md) | What happens end to end |
| [architecture.md](architecture.md), [architecture/](architecture/module-registry.md) | How the system is built; module ownership, events, threats, deployment |
| [database-design.md](database-design.md), [api-contracts.md](api-contracts.md) | Data and API |
| [security.md](security.md), [testing.md](testing.md), [validation-standards.md](validation-standards.md) | Protection, testing and input rules |
| [ui-design.md](ui-design.md), [ui-ux.md](ui-ux.md) | Screens and the design system |
| [metadata-driven-design.md](metadata-driven-design.md) | What each workspace can configure |

**For engineers and agents**

| Document | Purpose |
|---|---|
| [../AGENTS.md](../AGENTS.md), [../CLAUDE.md](../CLAUDE.md) | Agent rules and commands |
| [governance/session-handoff.md](governance/session-handoff.md) | How a session starts and ends |
| [governance/change-management.md](governance/change-management.md) | Which document wins, and how approved documents change |
| [engineering-standards.md](engineering-standards.md), [openapi/README.md](openapi/README.md) | Code rules and the API contract workflow |
| [review-log.md](review-log.md) | Evidence behind every approval |
| [archive/](archive/README.md) | Finished design records, kept for history |
