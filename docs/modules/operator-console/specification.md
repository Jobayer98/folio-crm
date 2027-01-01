# MOD-OPS Operator console (Platform Admin): specification

Status: Proposed 2026-12-24, accepted by the owner the same day (D205). Phase 1, M34-C01 to C07, is approved (2026-12-26; D206 to D214). First-start invitations updated 2026-12-26 (D216), approved 2026-12-31. Phase 2: plans, M34-C08 (D217), coupons and add-ons, C09 (D218), invoices, payments and refunds, C10 (D220), and subscriptions with their actions, C11 (D223, D232), are approved (2026-12-31); disputed payments (D233) are approved the same day; so are the notices about them (D234, D235). Phase 3: modules and feature flags, C12 (D224), integration providers, C13 (D225), system emails, C14 (D226), and announcements, C15 (D227), are approved (2026-12-31). Phase 4: support tickets, C16 (D228), are approved (2026-12-31).
Purpose: let Folio's own staff run the service: customers, plans, money, product switches, operations, support and staff access.
Depends on: [Tenancy](../tenancy/specification.md), [Identity](../identity/specification.md), [Billing](../billing/specification.md), [Integrations](../integrations/specification.md), [Platform](../platform/specification.md), decisions D192, D194, D205.
Authoritative for: `REQ-OPS-*`, `BR-OPS-*`, operator permissions and roles. Every screen, field and action: [screens](screens.md). Criteria: [acceptance criteria](acceptance-criteria.md).
Design source: the [prototype](../../../design/mockups/platform-admin/README.md). This specification covers all of it. Where the prototype and the built CRM differ, [§O](#o-where-the-prototype-and-the-crm-differ) says what applies.

## In plain terms

A separate website for the people who run Folio. They sign in with their own accounts and a code from their phone. They can see which businesses use Folio, what they pay, and whether the system is healthy. They can suspend a business, refund a payment, switch a feature on, or answer a support ticket. They can never open a customer's leads, contacts, deals or messages: the database itself refuses. Everything they do is recorded.

## A. Overview

| | |
|---|---|
| Module | MOD-OPS, `apps/api/src/operator-console/`, schema `packages/database/src/schema/operator-console.ts`, web app `apps/admin` |
| Layer | Above every other module. It calls them through their `public.ts`; none of them calls it |
| Release | M34, in five phases ([§M](#m-plan)) |
| Actors | **Platform operator** ([glossary](../../product/glossary.md)). The screens say "administrator". Not a workspace member; has no CRM role |
| In scope | All screens of the prototype, and the few places in the CRM they need: suspended page, announcement banner, maintenance notice, Contact support, approval of support access |
| Out of scope | Reading or changing customer records; signing in as a customer; deleting a business (stays with [workspace erasure](../platform/specification.md)); customers' own tickets ([Support](../support/specification.md)); tax; a dark theme; languages other than English |
| Prototype only | "Prototype controls", role preview, "Reset demo data", demo hints on the sign-in page |

## B. Requirements

| ID | Requirement | Phase |
|---|---|---|
| REQ-OPS-001 | Operators have accounts of their own and sign in with a password and an authenticator code | 1 |
| REQ-OPS-002 | Every operation checks an operator permission on the server | 1 |
| REQ-OPS-003 | Every operator action is recorded in an operator log nobody can change | 1 |
| REQ-OPS-004 | Operators cannot read customer records, message content, passwords or secrets | 1 |
| REQ-OPS-005 | The portal has one shell: navigation, search, notifications, tables, export, confirmations | 1 |
| REQ-OPS-006 | The overview shows the state of the service and what needs attention | 1 |
| REQ-OPS-007 | Operators see every business with its members, subscription, usage, connections and history | 1 |
| REQ-OPS-008 | Operators suspend and reactivate a business | 1 |
| REQ-OPS-009 | Operators see user accounts and disable, enable or unlock them and end their sessions | 1 |
| REQ-OPS-010 | Operators create, version, compare, publish and archive plans | 2 |
| REQ-OPS-011 | Operators see and change subscriptions | 2 |
| REQ-OPS-012 | Operators see invoices and payments, retry a failed payment and refund | 2 |
| REQ-OPS-013 | Operators run coupons and sell add-ons | 2 |
| REQ-OPS-014 | Operators set how available each module is | 3 |
| REQ-OPS-015 | Operators release features step by step with flags | 3 |
| REQ-OPS-016 | Operators configure, test, switch and watch integration providers | 3 |
| REQ-OPS-017 | Operators edit system emails with drafts, versions, preview and test send | 3 |
| REQ-OPS-018 | Operators publish announcements inside the CRM | 3 |
| REQ-OPS-019 | Operators see system health and incidents | 1 |
| REQ-OPS-020 | Operators see background jobs, retry and cancel them | 1 |
| REQ-OPS-021 | Operators see webhook deliveries and replay them | 1 |
| REQ-OPS-022 | Customers contact Folio's support; operators answer | 4 |
| REQ-OPS-023 | Operators get temporary, read-only support access that the business's owner approves | 4 |
| REQ-OPS-024 | Operators are invited, given roles, suspended and recovered by other operators | 1 |
| REQ-OPS-025 | Operators change platform settings, with stronger confirmation for risky ones | 5 |
| REQ-OPS-026 | Each operator manages their own account | 1 |

## E. Rules

### Identity, permissions and log

| ID | Rule |
|---|---|
| BR-OPS-001 | **Separate identity.** Operator accounts, sessions and cookies are separate from `users`. The same email may exist in both. Neither opens the other. There is no registration page. The API can invite the first Super Admin at startup only when the console is enabled, a recipient is configured and no operator exists (D216). A server command can issue or replace the first invitation and refuses when an active Super Admin exists. A second command lets a Super Admin back in when no other can |
| BR-OPS-002 | **Sign-in**: email and password, then a 6-digit code (TOTP). Three wrong codes start again from the password. A code works once. Unknown email, wrong password and suspended account give the same answer. After repeated failures the account locks; another Super Admin unlocks it. First sign-in enrols the authenticator before anything else opens |
| BR-OPS-003 | **Password**: at least 12 characters with upper case, lower case and a digit; Argon2id. A reset link works once, for 30 minutes, ends all sessions and never replaces the code. Without the authenticator, another operator resets it (BR-OPS-011) |
| BR-OPS-004 | **Sessions** end after 30 minutes without activity and after 8 hours at most (`[OPEN]`, O6), or what Platform Settings say when the session starts. Suspension, role change and reset take effect on the next request, because status and permissions are read each time |
| BR-OPS-005 | **Order of checks**: allowed network → session → code confirmed → active operator → permission → object. Without a permission the server answers 403, writes the refusal to the log and the screen shows "Access denied" |
| BR-OPS-006 | **Customer data.** The portal reads through a database role of its own, `folio_operator`, that has rights only on the tables and columns in [§F](#what-the-operator-role-may-read). Records of customers appear as **counts only**. No operation signs in as a customer |
| BR-OPS-007 | **Operator log**: time, operator, role, action, resource, business, result (success, failure, denied), IP, request ID, reason, before and after, details. It is written in the same transaction as the change; without it the change does not happen. No role can change or delete an entry. Secrets never enter it, only "changed" |
| BR-OPS-008 | **Sensitive actions** show what will happen, ask for a reason of 10 to 500 characters and some for a category or for typing a name. The server requires them too |
| BR-OPS-009 | **Concurrent edits**: each change carries the version it was based on; an old one gets 409 and the current state |
| BR-OPS-010 | **CSV export** has the rows and columns the operator may see, at most 10,000 rows, is recorded, and neutralizes cells that start a formula |
| BR-OPS-011 | **Operators**: invited with name (up to 80), work email on an allowed domain (`OPERATOR_EMAIL_DOMAINS`, exact match) and a role; the invitation works once, for 72 hours. Nobody changes their own role or status. The last active Super Admin cannot be suspended or given another role, also when two operators try at once; a locked one does not count as another (D208). Only a Super Admin suspends a Super Admin, changes their role or resets their code (D213). Reset of the code asks how identity was confirmed and ends their sessions |
| BR-OPS-012 | **Roles**: six built-in ones that cannot be edited ([table](#operator-permissions-and-roles)) and custom ones: name unique, up to 40; description up to 120; at least one permission. A `manage` permission brings its `view`. A role in use cannot be deleted. Nobody gives a permission they don't have, and only a Super Admin gives the role Super Admin (D214) |

### Businesses and users

| ID | Rule |
|---|---|
| BR-OPS-013 | **Business** = one workspace, its members and its one subscription (O1) |
| BR-OPS-014 | **Suspend** needs a category (Terms of service violation, Payment abuse, Security incident, Owner request, Other), a note and the typed name. From then on members see a "suspended" page, API keys and public forms are refused, automations, reminders, imports, sync and outgoing mail wait. Members' sessions stay, since they may belong to other workspaces. Data, subscription and billing stay as they are. An Owner can still open Billing, Contact support and export or erase the workspace |
| BR-OPS-015 | **Reactivate** needs a note. Waiting work continues; reminders and emails whose time has passed are not sent late |
| BR-OPS-016 | Suspension, subscription state and user status are three separate things; changing one never changes another |
| BR-OPS-017 | **Users**: `active`, `pending` (email not verified), `disabled` (by an operator), `locked` (after failed sign-ins). Eight wrong passwords in a row lock (proposed); sessions already open stay. Every refused sign-in gets the same answer. Disabling needs a reason and ends all sessions; memberships stay. Unlocking clears the failures; a password reset by email unlocks too, so that a stranger's failures cannot keep someone out. Operators cannot see, set or change a user's password or email |
| BR-OPS-018 | Ending a user's sessions works within a minute, also for a request already signed in. Ordinary requests notice it at once, live streams within 50 seconds |

### Plans, subscriptions and money

| ID | Rule |
|---|---|
| BR-OPS-019 | **Plan versions.** A published version never changes. A plan has at most one draft. Subscribers stay on their version and price until someone changes their plan. Statuses: plan `draft`, `active`, `archived`; version `draft`, `published`, `superseded` |
| BR-OPS-020 | **Publishing is refused** when: no module is chosen; a module's required module is missing; a module is "planned"; an entitlement has a value but its module is not included; there is no price; seats are below 1. **It warns** when: a module is beta or preview; a quota is 0; the annual price is above 12 or below 7 monthly prices. Publishing asks for the plan's name and shows the changes from the current version |
| BR-OPS-021 | **Archive** needs a reason; the default plan cannot be archived. Subscribers continue. Discarding the draft of a never-published plan deletes the plan |
| BR-OPS-022 | **Stripe keeps the truth about money** (BR-BIL-007, BR-BIL-008). Publishing creates the prices there. Each money action goes to Stripe with an idempotency key; the state changes when Stripe confirms it. If Stripe does not answer, the screen says that the result is unknown and shows it once known; it is never sent twice. A refund without a trace at Stripe after 10 minutes counts as failed and frees its amount (D220) |
| BR-OPS-023 | **Change plan.** An upgrade applies now and its difference goes on the next invoice; a downgrade, and every change between month and year, applies at the next renewal and can be removed before. An ended subscription starts again with a new period, paid at once with the saved payment method. During a trial or a pause a change applies now and costs nothing. Seats stay, up to the new plan's maximum; an add-on stays when the new version has the same one, else the dialog names it as lost (D223). The dialog shows price, timing, limits already exceeded and modules lost. Exceeded limits follow BR-BIL-011 |
| BR-OPS-024 | **Trial**: 3, 7 or 14 more days with a reason; an expired trial can be reopened. **Pause** stops billing and makes the business read-only; the rest of the paid period is not credited (D229). **Resume** starts a new period today. After the paid period it is charged now, and if that fails, it stays paused; within the paid period nothing is charged now and the added days are on the next invoice (D232). **Cancel** at period end or immediately (no automatic refund), with a category (Customer request, Non-payment, Moving to another product, Other) and note. "Keep subscription" removes a planned cancellation. One request at a time: while Stripe has not confirmed one, others wait; one without a trace at Stripe after 2 minutes counts as failed (D223) |
| BR-OPS-025 | **Refund**: only a succeeded payment; at least 0.50 (1 in currencies without cents) and at most what is left of it, also when two operators refund at once; reason of 10 to 300 characters. It cannot be undone and does not change the subscription. Refused while a dispute is open or after it is lost (D233). **Retry** charges the saved payment method again, only for an unpaid invoice |
| BR-OPS-026 | **Coupons**: code `[A-Z0-9]{4,20}`, unique; internal name up to 60; percent (1 to 100) or fixed amount; once, 1 to 36 months, or forever; valid from and until; redemption limit not below what is used; at least one plan. Code and discount are fixed after the first use. Disabling stops new use; discounts already given stay. Each business can use a coupon once; an open checkout holds its use. Dates are whole UTC days, both included. The discount applies to the whole invoice |
| BR-OPS-027 | **Add-ons** raise an entitlement by a fixed amount for a price, are sold per subscription, and are priced and versioned with the plan. Up to 10 per plan; each has a price for every interval the plan is sold in. Automation history cannot be raised |
| BR-OPS-028 | **MRR** = active and past-due subscriptions, after coupons, annual price divided by 12. **Net revenue** = payments less refunds and disputes in a calendar month (UTC), each on its own day. A dispute counts while it is open and after it is lost, not once it is won; a mere question from the bank does not count (D229, D233). Amounts in different currencies are never added |

### Product switches and messages

| ID | Rule |
|---|---|
| BR-OPS-029 | **Whether someone can use a feature** is decided in this order, and each step can only refuse: module availability → feature flag → plan → CRM role. The API answers 404 for a module or feature nobody or not this business has yet, 402 `MODULE_NOT_INCLUDED` when the plan lacks it, 403 for the role. Without billing no plan applies. Background work of a closed module waits, and its data stays |
| BR-OPS-030 | **Availability**: general, beta, preview, planned. "Planned" hides a module and stops selling it in new versions. What requires a planned module goes with it. The list of modules and what each requires is in code; a module that is not built stays planned |
| BR-OPS-031 | **Flags**: name up to 60; key `[a-z][a-z0-9_]{2,39}`, never changed; one module; description up to 160. Order: global switch → environment (production, staging) → business included or excluded → rollout 0 to 100 % in steps of 5. The same business always gets the same place in the rollout, so raising it removes nobody. Every change shows how many businesses gain or lose it, needs a reason and is kept in the history. A flag nobody knows, or that cannot be read, is off. Up to 200 businesses per flag have a rule of their own (a technical limit). `FLAG_ENVIRONMENT` says which environment a server is |
| BR-OPS-032 | **Providers**: secrets can be entered and replaced, never read; the screen shows the last four characters and the date. Disabling needs a reason, stops sync and refuses webhooks; connections stay and continue after enabling. "Test" makes a harmless request and shows the result. A new secret is saved only after it passes (D225) |
| BR-OPS-033 | **System emails**: subject up to 150; text with `{{variables}}` and links written as `[text]` followed by `({{action.url}})`. No HTML. An unknown variable or a missing required one is refused. One draft; publishing needs "what changed" (up to 120); old versions can be restored as a draft. A test goes only to the operator's own address. If a stored version cannot be used, the version in code is sent. The text has at most 5,000 characters; a link stands in a paragraph of its own. A draft may still have mistakes; they stop publishing and testing. A variable may keep the line breaks of its value, such as a support answer (D228). Emails to Folio's own staff cannot be edited (D226) |
| BR-OPS-034 | **Announcements**: title up to 70, message up to 240, plain text; info (can be closed), important, critical (stays until archived); for all, chosen businesses, or plans; now or at a time in UTC; optional end. States `draft`, `scheduled`, `published`, `archived`. Editing a scheduled one makes it a draft again. A published one cannot be edited, only archived. Only info can be closed: per member and workspace, for good, and not while the workspace is read-only. A critical one has no end. The message is one paragraph. Up to 200 chosen businesses. A plan means whoever has it at the moment of looking. Start and end follow from the clock, not from a job (D227) |

### Operations and support

| ID | Rule |
|---|---|
| BR-OPS-035 | **Jobs and webhooks are shown without content**: names of fields, IDs, sizes, error codes. Values appear only for fields on an allowlist. Signature and authorization headers are never shown |
| BR-OPS-036 | **Retry** a failed, dead or delayed job, with the same data; handlers skip work already done. **Cancel** a pending or delayed job, with a reason; it cannot be undone. A running job can be neither |
| BR-OPS-037 | **Replay** sends a delivery again as a new row linked to the first. Incoming: the ledger ignores what was already applied. Outgoing: the dialog warns that the receiver may act on it twice. Not possible once the stored content has expired |
| BR-OPS-038 | **Health** comes from measurements, not from hand-set states. Unknown is shown as unknown, never as healthy. Incidents are read only in the portal |
| BR-OPS-039 | **Tickets**: category, priority (low, normal, high, urgent), status (`open`, `pending`, `on_hold`, `solved`, `closed`), assignee. A reply (up to 2,000 characters) emails the requester, sets `pending` and assigns the ticket if nobody has it. A note is internal and never leaves the portal. An answer from the customer reopens. Members see their own requests, Owners and Admins all of their workspace, and of the operator only the first name. Subject up to 120. Works while the workspace is read-only, and for Owners while it is suspended (D228) |
| BR-OPS-040 | **Support access**: scopes, duration (1, 4 or 24 hours), ticket (optional) and a reason of 15 to 400 characters that the Owner reads. Only an **Owner of that business** approves or denies, in the CRM. It is read only, ends by itself, and either side can end it early. States `pending_approval`, `active`, `denied`, `revoked`, `expired`. An unanswered request lapses after 7 days |
| BR-OPS-041 | **Scopes** (closed list): workspace configuration (settings, pipelines, roles, member list); integration and sync logs; job diagnostics (state and error codes); billing profile (invoices, billing contact). Never leads, deals, contacts, companies, activities, files or conversations. Each view during access is recorded, and the Owner sees the list |
| BR-OPS-042 | **Settings** have three levels: ordinary (save), security-sensitive (reason), destructive (reason and typed word). Shortening a retention period needs "DELETE OLDER DATA"; maintenance mode needs "MAINTENANCE". A network list that excludes the operator's own address is refused. Folio works as its defaults and the server say until something is saved, and again for every value that cannot be read. While a test of the email settings runs, another change of them gets 409. New values count for new sessions, passwords and subscriptions; what runs keeps what it began with. Nobody can turn the code of administrators off or ask for a shorter password than Identity does. Invitations and the demo work under every registration policy. The login of the mail server stays on the server and is never stored or shown. Limits: [screens](screens.md#platform-settings) |
| BR-OPS-043 | **Maintenance mode** either makes the CRM read-only or shows a page. The portal itself, health checks and payment webhooks keep working |
| BR-OPS-044 | **Notices to operators**: failed payment, dispute that waits for an answer, and again 2 days before the last day (D234, D235), new business, suspension or reactivation, incident, dead job, access decision, unassigned ticket, weekly summary. Platform settings choose which exist; each operator chooses which arrive by email. An operator gets only notices they have the permission for. `[OPEN]` Whether a kind that is switched on again also tells what happened while it was off: today it does for the last 3 days, and for failed payments and disputes that still wait, but not for suspensions and access decisions |

### Operator permissions and roles

`*` = sensitive. V = view only. ● = all of the area.

| Area | Permissions | Super | Support | Billing | Operations | Security | Read-only |
|---|---|---|---|---|---|---|---|
| Businesses | `businesses.view`, `.manage`, `.suspend`* | ● | V | V | V | V + suspend | V |
| Users | `users.view`, `.manage`* | ● | ● | V | V | ● | V |
| Plans | `plans.view`, `.manage`, `.publish`* | ● | V | ● | — | — | V |
| Subscriptions | `subscriptions.view`, `.manage`* | ● | V | ● | — | — | V |
| Billing | `billing.view`, `.refund`* | ● | — | ● | — | — | V |
| Coupons | `coupons.view`, `.manage` | ● | V | ● | — | — | V |
| Modules and flags | `features.view`, `.manage`* | ● | V | — | ● | — | V |
| Integration providers | `integrations.view`, `.manage`* | ● | V | — | ● | — | V |
| Emails, announcements | `content.view`, `.manage` | ● | V | — | ● | — | V |
| Health, jobs, webhooks | `operations.view`, `.manage`* | ● | V | — | ● | V | V |
| Support | `support.view`, `.manage`, `.access`* | ● | ● | V + manage | — | — | V |
| Administrators | `admins.view`, `.manage`* | ● | — | — | — | ● | V |
| Audit log | `audit.view` | ● | V | V | V | V | V |
| Settings | `settings.view`, `.manage`, `.security`* | ● | — | — | — | V + security | V |

Super Admin is locked and always has at least one active holder.

## F. Database design

New tables. They belong to no workspace, so tenant row security does not apply; access is by database role.

| Owner | Table | Columns (main) | Notes |
|---|---|---|---|
| OPS | `operators` | `email` unique, `name`, `job_title`, `password_hash`, `role_id`, `status` (`INVITED`, `ACTIVE`, `SUSPENDED`), the code's key sealed in `totp_key_version`, `totp_wrapped_key`, `totp_nonce`, `totp_ciphertext`; `totp_confirmed_at`, `totp_last_step`, `failed_count`, `locked_at`, `last_sign_in_at`, `preferences`, `version` | Built, 0084 |
| OPS | `operator_roles` | `name` unique, `description`, `permissions` text[], `built_in`, `version` | Built, 0084. The six built-in ones are seeded; a trigger keeps them unchanged |
| OPS | `operator_sessions`, `operator_tokens` | `token_hash`, `operator_id`, `confirmed_at` (empty until the code), `code_failures`, `ip`, `device`, `last_seen_at`, `expires_at`, `revoked_at`; token `kind` (`INVITE`, `RESET`), `consumed_at` | Built, 0084. Digests only |
| OPS | `operator_audit_logs` | columns of BR-OPS-007; `business_id` without a foreign key, because an entry outlives its business | Built, 0084. Insert only, by grant |
| OPS | `operator_notifications` | `operator_id`, `kind`, `subject` (one notice per operator, kind and subject), `business_id`, `created_at`, `read_at` | Built, 0089. Kept 90 days (proposed) |
| OPS | `subscription_statistics` | `day`, plan, currency; trials, active, past due, MRR | Built, 0089. Rewritten during the day by the worker; a past day stays as it ended |
| OPS | `announcements`, `announcement_dismissals` | title, message, `priority`, `audience`, `audience_ids` (business IDs or plan codes), `starts_at`, `ends_at`, `state`, `version`, who and when; workspace, membership, announcement, `dismissed_at` | Built, 0097. Stored states: `DRAFT`, `PUBLISHED`, `ARCHIVED`; scheduled and ended follow from the times. The CRM's role reads only id, title, message, priority and start, and the row policy shows a workspace only what is meant for it now (D227) |
| OPS | `support_requests`, `support_messages` | number, `workspace_id`, requester, category, subject, priority, status, assignee, who wrote last and when, `version`; author, `internal`, text | Built, 0098. The row policy shows members their own requests, Owners and Admins all of their workspace, and no notes. The CRM's role cannot read priority, assignee or operator IDs. Erased with the workspace (D228) |
| OPS | `support_access_requests`, `support_access_views` | number, `workspace_id`, ticket, operator and name, `scopes`, `hours`, `reason`, `state`, `expires_at`, `decided_by`, `denial_note`, who ended it and when, `version`; `scope`, `viewed_at` | Built, 0104. `EXPIRED` is read from the clock and never stored. The CRM's role shows them to Owners only, without the operator's ID, and cannot add a request; the console's role cannot write a decision, so it cannot approve. Erased with the workspace. Retention `[OPEN]` (W10) |
| OPS | `workspace_statistics` | `workspace_id`, `day`; counts of members, contacts, companies, leads, deals, storage, active rules, API keys; time of the last activity | Built, 0087. Written by the worker once a day (UTC) in the workspace's own context; kept 400 days (proposed) |
| TEN | `workspaces` + | `suspended_at`, `suspension_category`, `suspension_note`, `suspended_by`: all or none; `reactivated_at` | Built, 0087 |
| IDN | `users` + | `disabled_at`, `disabled_reason`, `locked_at`, `failed_count`, `last_active_at` | Built, 0088 |
| IDN | `auth_sessions` + | `ip`, `user_agent` | Built, 0088. Personal data: removed with the session. A renewed session is a new row, so its creation is "last seen" (at most 15 minutes behind) |
| IDN | `user_security_events` | `user_id`, kind, IP, device, time | Built, 0088. The application may only add. Retention `[OPEN]` (W10): nothing is removed yet |
| BIL | `billing_plans` +, `billing_plan_versions` | version number, state, name, description, note, price per month and year, trial days, `modules`, `entitlements`, provider price IDs | Built, 0090. Plans from before became version 1. A trigger keeps published versions unchanged. Only `folio_operator` writes them |
| BIL | `billing_addons`, `subscription_addons` | name, entitlement, amount, prices; quantity per subscription | Built, 0091. Fixed with a published version. Only `folio_operator` writes add-ons |
| BIL | `billing_coupons`, `billing_coupon_plans`, `billing_redemptions` | BR-OPS-026 | Built, 0091. Written only by `folio_operator`; the CRM writes only its own uses |
| BIL | `billing_invoices`, `billing_payments`, `billing_refunds` | provider ID unique, workspace, amounts, status, failure code | Built, 0092. Copy of what Stripe reports, for lists and sums; no card data beyond brand and last four. A refund also holds its reason and who asked. Details: [Billing §F](../billing/specification.md#f-database-design) |
| BIL | `billing_disputes` | provider ID unique, payment, state, amount, reason, answer until, opened | Built, 0099. Copy of what Stripe reports. Staff cannot read the provider's ID |
| BIL | `billing_erased_revenue` | day, currency, paid, refunded, disputed | Built, 0092 and 0099. Sums of erased businesses, without saying whose, so that past revenue stays right |
| BIL | `subscriptions` + , `subscription_events` | `plan_version_id`, `interval`, `coupon_id`, `paused_at`, how and when it ended, planned change; timeline entries, which are also the requests of staff | Built: 0090, 0091, and 0093 for pause, end, planned change and timeline |
| PLT | `platform_modules` | key, availability, `version` | Built, 0094. A row only for a module whose availability was changed; the rest is in code. The CRM only reads |
| PLT | `feature_flags`, `feature_flag_targets` | key, name, module, description, global switch, on and rollout per environment, `version`; workspace, included or excluded | Built, 0094. The CRM only reads, and of targets only its own. Key and module cannot be updated. The history is read from the operator log (D224) |
| PLT | `platform_providers` | provider, enabled, client ID, sealed secret, last four, replaced and tested at, test code, `version` | Built, 0095. A row only for a provider that was changed or tested. The console writes and cannot read the sealed columns; the CRM reads and only re-wraps (D225) |
| PLT | `system_email_templates`, `system_email_versions` | key, draft subject and body, who and when, `version`; number, subject, body, note, publisher | Built, 0096. A row only for an email that was changed; the text in code is version 0. Versions cannot be updated or deleted. The CRM reads only key, number, subject and body of versions (D226) |
| PLT | `platform_settings` | section, values, `version`, who and when; values that wait for a test, its state and code | Built, 0113. One row per section, read at every use. The CRM reads only section, values and version; only the console writes. The default plan is marked in `billing_plans`, through `choose_default_plan()` |
| OPS, BIL | `operator_sessions` +, `subscriptions` + | `idle_minutes`; `grace_days` | Built, 0113. What held when the session or the subscription began; empty is what the server says |
| PLT | `health_samples`, `health_traffic` | component, state, duration, error code, `slot` (one row per component and round); requests, errors and durations in 11 steps | Built, 0086. Kept 91 and 35 days |
| PLT | `incidents`, `incident_updates` | component, title, state, start, end; state and text | Built, 0086. At most one open per component |
| PLT | `inbound_deliveries` + | `replay_of` | Built, 0086 |
| PLT | `erasure_ledger` + | `registered_at` | Built, 0089. When the erased workspace was created, for "gained and lost" |

Indexes: every list by its default sort plus ID; `operator_audit_logs` also by operator, business and action. Migrations only add. `billing_plans` moved to versions in one release (D217); its old columns stay until the owner agrees to drop them.

### What the operator role may read

| May read | Never |
|---|---|
| `workspaces`, memberships, connections without credentials, subscriptions, usage, statistics, billing copies | Leads, contacts, companies, deals, activities, tasks, files, quotes, custom field values |
| `users` without `password_hash`; sessions without digests; security events, through three views (`operator_user…`, 0088) | Conversations, messages, templates, automation content, API key digests, sealed secrets |
| State, type, error code and times of webhook deliveries; name of a workspace. Jobs are read from Redis | Body and sender's ID of a delivery. The server works out names of fields and sizes in the workspace's own context |
| Businesses, their members, connections and monthly use through four views that only this role may read (`operator_business…`, 0087); subscriptions and plans with prices; when each business came and went, from completed erasures only (0089). Invoices, payments, refunds and revenue per day through four views (`operator_invoices`, `operator_payments`, `operator_refunds`, `operator_revenue_days`, 0092), subscriptions and their history through two (`operator_subscription_list`, `operator_subscription_events`, 0093) | Payment provider's IDs, outside accounts; who asked for an erasure |
| `audit_logs` of a workspace: not at all. The business's history is the operator log | |

Changes go through the owning module's public command, on the application's pool, in that workspace's context, with the log entry in the same transaction. `folio_operator` itself can write only to the OPS and health tables and to plans and coupons (D217, D218), and add OPS events to the outbox. It can write the provider's price IDs but not read them. `folio_app` can only add log entries.

## G. API

Base path `/api/v1/operator`, answered only on the portal's own address. Conventions as in [API contracts](../../api-contracts.md): `{data}` envelope, structured errors, CSRF token on every change. A list takes `search`, its filters (several values joined by commas), `sort`, `page` and `limit`. It answers `data`, `total` and `more`; paging stops at 10,000 rows, and `more` says that others match. `GET …/export` returns the same rows as CSV (operation ID `export…`), and `X-Export-Complete` says whether it holds all (D207).

| Area | Operations | Permission |
|---|---|---|
| Sign-in | `getOperatorCsrf`, `operatorLogin`, `operatorVerifyCode`, `operatorEnrolCode`, `operatorForgotPassword`, `operatorResetPassword`, `operatorAcceptInvitation`, `operatorLogout` | none |
| My account | `getOperatorMe`, `updateOperatorMe`, `changeOperatorPassword`, `listMySessions`, `revokeMySession`, `updateOperatorPreferences` | signed in |
| Shell | `searchPlatform`, `getPlatformStatus`, `listOperatorNotifications`, `markOperatorNotificationsRead` | results by permission |
| Overview | `getOverview`, `exportOverview` | sections by permission |
| Businesses | `listBusinesses`, `getBusinessSummary`, `exportBusinesses`, `getBusiness`, `listBusinessWorkspaces`, `listBusinessMembers`, `getBusinessUsage`, `listBusinessConnections`, `listBusinessActivity` | `businesses.view` |
| | `suspendBusiness`, `reactivateBusiness` | `businesses.suspend` |
| Users | `listPlatformUsers`, `exportPlatformUsers`, `getPlatformUserSummary`, `getPlatformUser`, `listUserMemberships`, `listUserSessions`, `listUserSecurityEvents`, `listUserAudit` | `users.view` |
| | `disableUser`, `enableUser`, `unlockUser`, `resendUserVerification`, `revokeUserSession`, `revokeUserSessions` | `users.manage` |
| Plans | `listPlatformPlans`, `exportPlatformPlans`, `getPlanSummary`, `getPlanCatalogue`, `comparePlans`, `getPlatformPlan`, `listPlanVersions`, `listPlanSubscribers` | `plans.view` |
| | `createPlan`, `savePlanDraft`, `discardPlanDraft`, `checkPlanDraft` / `publishPlan`, `archivePlan` | `plans.manage` / `plans.publish` |
| Subscriptions | `listSubscriptions`, `getSubscriptionSummary`, `getSubscription`, `exportSubscriptions` | `subscriptions.view` |
| | `previewPlanChange`, `changeSubscriptionPlan`, `removePlannedChange`, `extendTrial`, `pauseSubscription`, `resumeSubscription`, `cancelSubscription`, `keepSubscription` | `subscriptions.manage` |
| Billing | `getRevenue`, `listPayments`, `listInvoices`, `getInvoice`, `getInvoiceFile`, `listFailedPayments`, `listRefunds`, and `exportPayments`, `exportInvoices`, `exportFailedPayments`, `exportRefunds` | `billing.view` |
| | `refundPayment`, `retryPayment`, `emailInvoiceCopy` | `billing.refund` |
| Coupons | `listCoupons`, `exportCoupons`, `getCouponSummary`, `getCoupon`, `listCouponRedemptions` / `createCoupon`, `updateCoupon`, `setCouponEnabled` | `coupons.view` / `coupons.manage` |
| Modules, flags | `listModules`, `getModule`, `listFlags`, `getFlag`, `previewFlagChange`, `checkFlagBusiness` | `features.view` |
| | `setModuleAvailability`, `createFlag`, `setFlagGlobal`, `setFlagEnvironment`, `setFlagRollout`, `addFlagTarget`, `removeFlagTarget` | `features.manage` |
| Providers | `listProviders`, `getProvider`, `listProviderDeliveries`, `listProviderConnections`, `listProviderLogs` | `integrations.view` |
| | `testProvider`, `configureProvider`, `rotateProviderSecret`, `setProviderEnabled` | `integrations.manage` |
| Emails | `listSystemEmails`, `getSystemEmail`, `previewSystemEmail` / `saveSystemEmailDraft`, `discardSystemEmailDraft`, `publishSystemEmail`, `restoreSystemEmailVersion`, `sendTestSystemEmail` | `content.view` / `content.manage` |
| Announcements | `listAnnouncements`, `getAnnouncement`, `listAnnouncementPlans`, `previewAnnouncementReach` / `createAnnouncement`, `updateAnnouncement`, `publishAnnouncement`, `archiveAnnouncement` | `content.view` / `content.manage` |
| Operations | `getHealth`, `listIncidents`, `getIncident`, `listJobs`, `getJobSummary`, `getJob`, `listWebhookDeliveries`, `getWebhookDeliverySummary`, `getWebhookDelivery`, `exportWebhookDeliveries` | `operations.view` |
| | `runHealthChecks`, `retryJob`, `cancelJob`, `replayWebhookDelivery` | `operations.manage` |
| Support | `listSupportTickets`, `getTicketOverview`, `getSupportTicket`, `listAccessRequests`, `getAccessRequest` | `support.view` |
| | `replyToTicket`, `addTicketNote`, `updateTicket` | `support.manage` |
| | `requestAccess`, `withdrawAccessRequest`, `endAccess`, `viewWithAccess` | `support.access` |
| Administrators | `listOperators`, `exportOperators`, `getOperatorSummary`, `getOperator`, `listOperatorRoles`, `getOperatorRole`, `listOperatorSessions` | `admins.view` |
| | `inviteOperator`, `resendOperatorInvitation`, `changeOperatorRole`, `suspendOperator`, `restoreOperator`, `unlockOperator`, `resetOperatorCode`, `revokeOperatorSession`, `createOperatorRole`, `updateOperatorRole`, `deleteOperatorRole` | `admins.manage`; `unlockOperator` also needs the role Super Admin (BR-OPS-002), and so do `changeOperatorRole`, `suspendOperator` and `resetOperatorCode` when the other one is a Super Admin (BR-OPS-011), and `inviteOperator` and `changeOperatorRole` when they give that role (BR-OPS-012) |
| Audit log | `listOperatorAudit`, `getOperatorAuditEntry`, `exportOperatorAudit`, `getOperatorAuditFilters` | `audit.view` |
| Settings | `getPlatformSettings` / `updatePlatformSettings` | `settings.view` / `settings.manage`; sensitive and destructive sections `settings.security` |

On the CRM's side, under `/{workspaceId}`:

| Operations | Who |
|---|---|
| `listMyAnnouncements`, `dismissAnnouncement` | Every member |
| `createSupportRequest`, `listSupportRequests`, `getSupportRequest`, `replyToSupportRequest`, `solveSupportRequest` | The requester; Owners and Admins see all |
| `listSupportAccess`, `approveSupportAccess`, `denySupportAccess`, `endSupportAccess` | Owner only |

New errors: 400 `INVALID_CODE`, `LINK_INVALID`; 401 `CODE_REQUIRED`, `SESSION_EXPIRED`; 409 `CODE_ALREADY_SET`, `CODE_NOT_SET`; 403 `OPERATOR_FORBIDDEN`, `WORKSPACE_SUSPENDED`; 409 `MODULE_NOT_BUILT`, `NOTHING_CHANGED`, `EMAIL_NOT_READY`, `VERSION_NOT_FOUND`, `START_PASSED`, `END_PASSED`, `ANNOUNCEMENT_PUBLISHED`, `ANNOUNCEMENT_ARCHIVED`, `ANNOUNCEMENT_STAYS`, `ASSIGNEE_NOT_AVAILABLE`, `PLAN_NOT_FOUND`, `PROVIDER_TEST_FAILED`, `PROVIDER_NOT_SET_UP`, `PROVIDER_NOT_EDITABLE`, `PROVIDER_NOT_SWITCHABLE`, `SECRETS_OFF`, `DUPLICATE_KEY`, `ALREADY_TARGETED`, `TOO_MANY_TARGETS`, `BUSINESS_NOT_FOUND`, `LAST_SUPER_ADMIN`, `ROLE_IN_USE`, `ROLE_BUILT_IN`, `PLAN_NOT_PUBLISHABLE`, `PLAN_NOT_PUBLISHED`, `PLAN_ARCHIVED`, `DEFAULT_PLAN`, `NO_DEFAULT_PLAN`, `NO_DRAFT`, `NAME_TAKEN`, `CODE_TAKEN`, `COUPON_USED`, `LIMIT_BELOW_USES`, `REFUND_TOO_LARGE`, `REFUND_IN_PROGRESS`, `REFUND_REFUSED`, `PAYMENT_NOT_REFUNDABLE`, `INVOICE_NOT_OPEN`, `RETRY_REFUSED`, `SUBSCRIPTION_STATE`, `SUBSCRIPTION_BUSY`, `SUBSCRIPTION_CHANGE_REFUSED`, `PLAN_UNCHANGED`, `NO_PAYMENT_METHOD`, `PAYMENT_DECLINED`, `ALREADY_SUSPENDED`, `NOT_SUSPENDED`, `JOB_RUNNING`, `CONTENT_EXPIRED`, `DELIVERY_NOT_REPLAYABLE`, `ACCESS_NOT_PENDING`, `ACCESS_NOT_ACTIVE`, `ACCESS_ALREADY_REQUESTED`; 403 `ACCESS_NOT_YOURS`, `ACCESS_NOT_OPEN`, `SCOPE_NOT_APPROVED` (when a scope is opened); 503 `MAINTENANCE`, `PAYMENT_PROVIDER_UNAVAILABLE`.

Limits per operator: sign-in 10 per 15 minutes per address and account; reading 300 a minute; changes 60 a minute; exports 10 an hour (proposed). Per member: 10 new support requests and 60 answers an hour (proposed).

## H. Cross-module contracts

| Module | Offers to OPS | Learns from OPS or Platform |
|---|---|---|
| TEN | Suspend, reactivate, member and owner lists | Suspension stops the request pipeline and holds background work through Platform's `WorkHolds` ([Tenancy §G](../tenancy/specification.md#g-api-design)) |
| IDN | Disable, enable, unlock, sessions, security events | — |
| BIL | Plans, versions, add-ons, subscriptions, refunds, coupons, revenue | — |
| INT | Provider state, connections, inbound ledger, replay | Provider settings from Platform |
| PLT | Jobs, health, settings, templates, flags | `FeatureAccess.isOn(workspace, feature)`: the one place that decides BR-OPS-029 |
| CUS, LEA, SAL, FIL | One count per workspace for the daily statistics | — |

Events: `operator-console.operator-invited.v1`, `.code-reset.v1`, `.ticket-replied.v1`, `.access-requested.v1`, `.access-decided.v1`, `tenancy.workspace-suspended.v1`, `tenancy.workspace-reactivated.v1`, `operator-console.notice-email-due.v1` (the last three built with C07), `operator-console.system-email-test-requested.v1` (C14), `operator-console.email-settings-test-requested.v1` (C18). `.ticket-replied.v1` is built with C16, `.access-requested.v1` (one per Owner) and `.access-decided.v1` with C17. IDs only. OPS sends its emails through the outbox. If Stripe or a provider is down, only the screens that need it say so.

## I. Security

This is the most privileged part of Folio. Threats TM-204 to TM-217 with their mitigations: [threat model §3y](../../architecture/threat-model.md#3y-threats-to-the-operator-console). Main barriers: an address, accounts, cookies and database role of its own; a mandatory code; permissions checked for each request; reasons and a log that cannot be changed; no way into customer records. An independent security review comes before release (M34-C20).

## J. UI

Every screen with its columns, filters, actions, states and texts: [screens](screens.md).

## K. Non-functional

Proposed until measured.

| Target | Value |
|---|---|
| Lists and details, p95 | 300 ms with 10,000 businesses, 100,000 users, 1,000,000 log entries |
| Overview, p95 | 1 s; figures at most 5 minutes old, with their time shown |
| Flag or suspension takes effect | Within 1 minute |
| Portal failure | Never slows or stops the CRM: own connection pool of at most 5, own time limits |
| Accessibility | WCAG 2.2 AA; keyboard only; 390, 768, 1024 and 1440 px |

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-OPS-001 | Integration | Sign-in, code, reset, lock, sessions, first Super Admin |
| TC-OPS-002 | Integration | Every operation with every role: allowed or 403, generated from the contract |
| TC-OPS-003 | Database | What `folio_operator` can and cannot read and write, table by table |
| TC-OPS-004 | Integration | Operator log: same transaction, refusals, no change or deletion, no secrets |
| TC-OPS-005 | Integration | Operators and roles, last Super Admin, two at once |
| TC-OPS-006 | Integration | Businesses, statistics, suspend and reactivate with each kind of background work |
| TC-OPS-007 | Integration | Users: disable, unlock, sessions, security events |
| TC-OPS-008 | Integration | Health, jobs, webhook deliveries, hidden content |
| TC-OPS-009 | Integration | Overview figures and notifications against known data |
| TC-OPS-010 | Integration | Plans: checks, versions, publishing with a fake Stripe |
| TC-OPS-011 | Integration | Coupons and add-ons |
| TC-OPS-012 | Integration | Invoices, payments, refunds, retry; Stripe slow, down or answering late |
| TC-OPS-013 | Integration | Subscription actions and their states |
| TC-OPS-014 | Unit, integration, browser | Availability, flags, rollout; the CRM without some modules |
| TC-OPS-015 | Integration, browser | Providers, secrets, the switch |
| TC-OPS-016 | Integration, browser | System emails and announcements |
| TC-OPS-017 | Integration | Tickets and support access, both sides |
| TC-OPS-018 | Integration, browser | Settings, retention, maintenance |
| TC-OPS-019 | Browser | Shell, sign-in, tables, dialogs; keyboard; four widths; loading, empty, error, denied |
| TC-OPS-020 | Browser | The CRM's side: suspended, maintenance, announcement, support, approval |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-OPS-001 to AC-OPS-110.

## M. Plan

Chores with their criteria: [implementation plan, M34](../../implementation-plan.md#m34--operator-console). Each phase can be released by itself.

| Phase | What Folio's staff can do afterwards | Chores |
|---|---|---|
| 1 Safe base | Sign in, manage staff, see and suspend businesses, help users, watch the system | C01–C07 |
| 2 Money | Plans, coupons, invoices, refunds, subscriptions | C08–C11 |
| 3 Product control | Modules, flags, providers, emails, announcements | C12–C15 |
| 4 Support | Tickets and approved access | C16–C17 |
| 5 Settings and release | Settings, retention, maintenance, security review | C18–C20 |

**Recommended first version: phase 1.** It is what is needed to run Folio with real customers. Phase 2 can wait while Stripe's own dashboard is enough; it also needs your prices.

**Rollback.** The portal is a separate app and can be switched off without touching the CRM. Suspension and flags stay as stored; a server command can reactivate a business.

## N. Readiness

**Accepted 2026-12-24 with every recommendation below (D205).** One item still holds back its chore: O9 (your jurisdiction). The drawings (O10) were approved on 2026-12-25.

| # | Question | Answer (accepted) | Affects |
|---|---|---|---|
| O1 | The prototype's business can own several workspaces. Folio has only workspaces, each with its own subscription. Add a level above? | No: one business = one workspace. A level above would change tenancy and billing everywhere | C04 |
| O2 | Own web app and own address (for example `admin.…`), own database role | Yes. It keeps the most powerful cookies and code away from the CRM | C01 |
| O3 | Plans edited in the portal instead of the plan file (BR-BIL-001) | Yes, from phase 2. The file stays for the first setup | C08 |
| O4 | The prototype sells a plan at one price per business with a member limit. Folio charges per seat | Keep per seat, as built. The editor then shows "price per seat" | C08 |
| O5 | Provider secrets entered in the portal. Today they are server settings | Yes, sealed with the vault's key; server settings stay as the fallback | C13 |
| O6 | Numbers taken from the prototype: session 8 hours, idle 30 minutes, access 1, 4 or 24 hours, refund from 0.50, and the limits in this document. Added here: an invitation lasts 72 hours, an access request lapses after 7 days, an export stops at 10,000 rows | Accept as starting values | C01 |
| O7 | The prototype can switch off the code for administrators | Don't allow it. The switch is shown on and locked | C18 |
| O8 | Billing continues while a business is suspended (prototype). Added here: its Owner can still open Billing, support, export and erasure | Accept both; say so in your terms of service | C04 |
| O9 | How long the operator log, security events and webhook content are kept | Waits for your jurisdiction (W10) | C19 |
| O10 | The prototype has no pictures of the CRM's side: suspended page, maintenance, Contact support, approval of access | Draw them before C04, C16 and C17, for your approval | C04 |

Also needed: hosting and address (D08); an email provider (D11) for invitations and resets; Stripe in live use for phase 2.

## O. Where the prototype and the CRM differ

| Prototype | What applies |
|---|---|
| Business with several workspaces | One workspace (O1). The Workspaces tab shows it and the other workspaces of its Owners |
| Legal name, industry, location, domain | Folio does not collect them. Time zone, currency and Owner are real; the others show "Not provided" until a business profile exists |
| Workspaces limit in a plan | Not sold: left out with O1. The setting "workspaces per user" stays (BR-TEN-022) |
| Entitlement names of the sample | Folio's closed list (BR-BIL-002). A new entitlement needs a rule in the module that enforces it |
| Module names of the sample | Folio's real modules; the registry is in code |
| Trialing | `TRIALING` |
| Active; "Ending" | `ACTIVE`; `CANCELING` |
| Past due | `PAST_DUE`, and `LOCKED` while Stripe still has the unpaid subscription |
| Expired | `LOCKED` after a trial without payment |
| Canceled | `LOCKED` after the subscription ended at Stripe |
| Paused | New state `PAUSED`, read-only like `LOCKED` |
| Suspension ends sessions | Only that workspace closes; a user may work in others (BR-OPS-014) |
| MFA share of users | Appears once two-step sign-in is built (M23) |
| Outgoing webhooks | Appear once built (M30). Until then the list has incoming ones |
| Look: blue `#2563EB`, Inter | Kept, so that nobody confuses the portal with the CRM. Built from the same component library with its own tokens; the logo mark is the same |
