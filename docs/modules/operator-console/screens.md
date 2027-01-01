# MOD-OPS Operator console: screens

Status: Proposed 2026-12-24, accepted by the owner the same day (D205).
Authoritative for: what each screen shows and does. Rules are in the [specification](specification.md). Layout, spacing and texts follow the [prototype](../../../design/mockups/platform-admin/README.md); its style values are in `assets/css/tokens.css`.

"Business" and "administrator" are the words on screen; behind them are the workspace and the platform operator.

## Shell

| Part | Behaviour |
|---|---|
| Sidebar | Groups open and close; `[` collapses it to icons. Entries without permission are hidden. Counts: dead jobs, open tickets |
| Top bar | Breadcrumbs, search, system status, notifications with unread count, profile menu (profile, account settings, shortcuts, sign out) |
| Search | `Ctrl K` or `/`. Pages, businesses, users, plans, invoices; tickets by number or subject; grouped; only what the operator may see; arrows and Enter |
| Shortcuts | `G` then `O` overview, `B` businesses, `U` users, `S` subscriptions; `?` shows the list. Off while typing |
| Notifications | Newest first, link to the subject, "Mark all as read" (BR-OPS-044) |
| Phones | Sidebar becomes a drawer below 900 px; tables become cards below 768 px |

| Group | Pages |
|---|---|
| General | Overview, Businesses, Users |
| Monetization | Plans & Packages, Subscriptions, Billing & Transactions, Coupons & Discounts |
| Platform Management | Modules & Features, Feature Flags, Integration Providers, System Email Templates, Announcements |
| Operations | System Health, Background Jobs, Webhook Logs, Customer Support |
| Administration | Administrators & Roles, Audit Logs, Platform Settings |

**Every table**: search, filters with several choices, date filter (7, 30, 90, 365 days or own dates), sorting, choice of columns, 10 or 25 rows a page, CSV, a menu per row. Filters are in the address, so a view can be linked and reloaded.

**Every screen** has: a skeleton while loading, an empty state that says what to do next, an error with "Try again", "Access denied" with the missing permission, and "not found" ([loading rules](../../ui-ux.md#loading-state-and-async-ui)).

**Every risky action** opens one dialog: what happens, reason (and category), sometimes a name to type; the button names the action. A failure keeps what was typed.

## Sign-in

| Page | Contents |
|---|---|
| Sign in | Email, password, show password, "Forgot password?" |
| Code | Six digits; attempts left; "Use another account". After three wrong codes back to sign-in |
| First sign-in | New password, QR code and text key for the authenticator, first code |
| Forgot password | Same answer for every address |
| Reset password | New password twice, rules checked while typing; expired or used link says so |
| Session expired | Explains idle and maximum time; sign in again and return to the same page |
| Access denied | Suspended, or network not allowed |

## Overview

| Part | Contents |
|---|---|
| Range | 7, 30 (default), 90, 365 days or own dates; change against the period before; "Export summary" |
| Metrics | Total businesses, active businesses, active subscriptions, trials, MRR, active users, new registrations; each opens its list |
| Needs attention | Open incidents, dead jobs, past-due subscriptions with the unpaid sum of their open invoices, access requests waiting, tickets without assignee, trials ending in 3 days. Empty: "Nothing needs attention" |
| Charts | MRR for 12 months; businesses gained and lost; subscriptions by plan. Each can be read as a table |
| Lists | System health, 6 latest registrations, 6 latest administrator actions |
| By role | Only the parts of the role's areas. A figure that nobody measured says "Not measured", never 0 |
| Refresh | Every 5 minutes; the bell and the status every minute. This does not keep an idle session alive (D212) |

## Businesses

| Part | Contents |
|---|---|
| Metrics | All, active, suspended, in trial (with those ending in 7 days), past due |
| Columns | Business, owner, plan, members, business status, subscription, registered, last activity. No count of workspaces: always one (D210) |
| Filters | Plan, business status, subscription, registered |
| Row actions | View, review activity, suspend or reactivate; manage subscription, request support access |

| Tab of a business | Contents |
|---|---|
| Overview | Profile, owner, registered, last activity, ID with copy; status history; subscription; highest usage |
| Workspaces | This business, then the others its Owners own: name, status, created, members; **number** of contacts, companies, leads and deals, with the day counted |
| Members | Name, email, CRM role, membership, user status, last active; opens the user |
| Subscription | Plan version, interval, period, trial end, seats, add-ons, coupon, MRR, included modules, latest invoices; actions as in [Subscriptions](#subscriptions) |
| Usage & Limits | Each entitlement: used, limit, share; warning from 80 %, "over limit" above |
| Integrations | Provider, who connected, state, last sync. No tokens, no content |
| Activity & Audit | Operator log of this business; its access requests |

A suspended business shows a banner on every tab: date, category, note, by whom, and "Reactivate".

## Users

| Part | Contents |
|---|---|
| Metrics | All, active in 30 days, locked, disabled, not verified; share with two-step sign-in once users have it (M23) |
| Columns | User, status, email verified, businesses, last active, registered; two-step sign-in with M23 |
| Filters | Status, verified, no, one or several businesses, registered; two-step sign-in with M23 |
| Actions | Disable or enable, unlock, resend verification, end all sessions |

| Tab of a user | Contents |
|---|---|
| Profile | Name, email, status with reason, registered, verified, last active |
| Business Memberships | Business, CRM role, state, since. Read only: roles belong to the business |
| Active Sessions | Device, IP, started, last seen; end one or all |
| Security Events | Sign-ins, failures, locks, password and session events |
| Audit History | Operator log about this user |

## Plans & Packages

| Screen | Contents |
|---|---|
| List | Metrics: on sale, drafts, current subscriptions, on an older version. Columns: plan, version, status, price per month and year, trial, subscribers, updated |
| Compare | Plans side by side: price, trial, modules, features, limits. Switch between published and "with drafts"; differences marked |
| Plan | Tabs Overview, Version history (what changed, who, note), Subscribers (by version). Banner when a draft exists |
| Editor | Sections below; checks run while editing, errors and warnings in a side panel with links to the field; leaving with unsaved changes asks |

| Editor section | Fields |
|---|---|
| General | Name (up to 40, unique), description (160), version note (120) |
| Pricing | Price per month and per year, per seat (O4); currency from settings |
| Trial | 0 to 90 days |
| Module access | Each module with availability and what it requires |
| Feature entitlements | On or off, or a number |
| Usage limits | A number, unlimited, or 0 = not included |
| Add-ons | Which can be bought, amount and price |
| Version history | Earlier versions, read only |

Actions: create, edit draft, discard draft, publish (type the name), archive (reason).

## Subscriptions

| Part | Contents |
|---|---|
| Metrics | MRR, active, trialing, past due, paused, canceled or expired |
| Columns | Business, plan and version, interval, status ("Ending" when canceling), MRR, next date with its meaning, business status |
| Filters | Status, plan, interval, next date |
| Detail | Banners (planned change with "Remove", ends on, unpaid amount, waiting for Stripe); summary; next renewal (amount less coupon, method); timeline with reasons and failed requests |
| Change plan | Plan and interval, then: when it applies, the difference on the next invoice, the price from then on, limits already exceeded, modules and add-ons lost; reason |

| State | Actions |
|---|---|
| Trialing | Change plan, extend trial, cancel now |
| Active | Change plan, remove planned change, pause, cancel at the end or now. When ending: keep subscription, cancel now |
| Past due | Change plan, cancel now; retry payment is in Billing |
| Paused | Resume, change plan, cancel now |
| Expired | Start new subscription, reopen trial |
| Canceled | Start new subscription |

## Billing & Transactions

| Tab | Contents |
|---|---|
| Transactions | Collected, refunded, failed attempts, outstanding; net revenue by month; columns: business with payment method, invoice, amount, refunded, status, time; failure reason on demand |
| Invoices | Number, business, amount, status (paid, open, void, uncollectible), issued, due, paid |
| Failed payments | Business, amount, reason, attempts, next try; "Retry payment" |
| Refunds | Business, invoice, amount, reason, by, state, time |
| One invoice | Lines, coupon line, total, payment attempts, billed to, refunds. Download PDF, email a copy, retry payment, refund. While a result is unknown, a notice says so and the page asks again by itself |

## Coupons & Discounts

| Screen | Contents |
|---|---|
| List | Code, internal name, discount, duration, used of limit, valid until, status (scheduled, active, exhausted, expired, disabled) |
| Coupon | Terms, applicable plans, money saved on paid invoices, who used it |
| Form | Fields of BR-OPS-026; a suggestion for the code; fixed fields explain why they are fixed |

## Modules & Features

List: how access is decided, modules per availability, then module with key and description, availability, required modules, plans that include it, businesses that can use it, its flags; search and a filter by availability. Detail: the same, plus "how access is decided" (BR-OPS-029), plans and flags with links, what needs it, availability history. Action: change availability (reason; shows how many businesses lose it and what goes with it). A module that is not built cannot be changed.

## Feature Flags

| Screen | Contents |
|---|---|
| List | Name, key, module, production and staging state with rollout, targets, changed. Filters: module, state |
| Flag | Global switch; one panel per environment (on or off, rollout); included and excluded businesses; "check a business" explains why it does or does not see the feature; history |
| Create | Name, key (suggested from the name), module, description. Starts off everywhere |
| Every change | A dialog with the businesses before and after in both environments, how many gain and lose it, and a reason. Without the numbers it cannot be confirmed |

## Integration Providers

| Tab | Contents |
|---|---|
| List | Provider, category, status, connection health, webhook health, connected businesses, last success |
| Configuration | Client ID, secret (masked, last four, replaced on), scopes, callback addresses with copy; configure, replace secret, test, enable or disable |
| Webhooks | Address, signing secret (masked), events, latest deliveries |
| Customer connections | Business, state, connected, last sync |
| Operational logs | Time, event, result, error code |

Providers: those Folio has an adapter for (Gmail, Microsoft 365, Stripe, email delivery), and later ones, such as Meta, as they are built. A tab that a provider has no use for is left out.

| Provider | Replace | Switch off |
|---|---|---|
| Gmail, Microsoft 365 | Client ID and secret, or the secret alone | Yes |
| Stripe | The API key, of the same account and mode | No: `BILLING_ENABLED` on the server |
| Email delivery | Nothing here; status only, until the email settings (C18) | No |

Saving a secret says "Test and save": the dialog keeps what was typed when the provider refuses it. Another client ID warns that connected mailboxes must sign in again (D225).

## System Email Templates

List by category (Account, Security, Invitations, Subscriptions, Tasks, Support): name, subject, status, text in use, published, by. Editor: subject, text, list of variables to insert, preview with sample values for desktop and phone, draft, "Send test", publish with "what changed", versions with "Restore as draft".

Status: in use, draft, or not usable, when the published text no longer fits the email and customers get the standard text. The text Folio comes with is called "Standard text"; it can be restored like a version (D226).

Only emails that Folio sends to customers can be edited; those to its own staff cannot. Emails the prototype shows and Folio does not send yet (new sign-in, receipt, subscription activated) appear when they are built.

## Announcements

List: title, priority, status, audience, from, until. Detail: preview as in the CRM, audience with the number of businesses reached, history. Form: title, message, priority, audience, time, end; live preview, number of businesses reached. Actions: save draft, schedule, publish now, archive.

Times are entered in UTC. A critical message has no end field. Publishing asks first and shows whom it reaches. Saving a scheduled one says that it becomes a draft again. Finding businesses for the audience needs `businesses.view` (D227).

## System Health

| Part | Contents |
|---|---|
| Range | 24 hours, 7 or 30 days; "Run checks" |
| Metrics | Availability (90 days), latency p95 and p50, error rate, waiting jobs, webhook success, email jobs done |
| Charts | Latency; error rate |
| Components | API, web app, PostgreSQL, Redis, workers, email delivery, webhook processing: state and 90-day strip. Without a recent check: unknown |
| Incidents | Title, state (investigating, identified, monitoring, resolved), components, start, end; updates in a side panel |

## Background Jobs

Counts by state and queue. Columns: job, queue, business, status (pending, running, delayed, failed, dead, completed, cancelled), attempts, error, created. Detail: timeline, last error, allowed fields of the data. Actions: retry, cancel (BR-OPS-036). Not every kind can be cancelled (D209).

## Webhook Logs

Metrics: deliveries by status. Filters: source, status, date; the search also finds businesses. Columns: source, business, status, attempts, duration, time. Detail in a side panel: names of fields and size, error, attempts, link to the first delivery. Actions: replay, CSV.

Incoming only: Folio sends no webhooks, and it stores neither HTTP code nor headers (D209).

## Customer Support

| Screen | Contents |
|---|---|
| Tickets | Built (D228). Metrics: open, unassigned, urgent, waiting for the customer. Columns: number, subject, business, requester, category, priority, status, assignee, updated |
| Ticket | Built (D228). Conversation, internal notes in another color, business and subscription at a glance; reply, note; status, priority and assignee are saved together with "Save changes". "Request access" opens the request with this ticket |
| Access requests | Number, business, scopes, duration, state, requested by, ends; filters by state |
| Access request | Reason, scopes, decision and by whom, time left, what was opened; open a scope, end access, withdraw |

## Administrators & Roles

| Screen | Contents |
|---|---|
| Administrators | Metrics: active, invited, suspended, without a code. Name, email, role, status, code, last active; invite |
| Administrator | Profile, permissions of the role, sessions, latest actions; change role, suspend or restore, unlock, reset code, resend invitation |
| Roles | Cards with number of holders and permissions; matrix of all roles |
| Role | Permissions by area, sensitive ones marked; before saving: how many permissions are added and removed, how many administrators are affected |
| Sessions | All active administrator sessions; end one |

## Audit Logs

Columns: time, administrator, action, resource, resource ID, business, result, IP. Filters: administrator, action, resource type, result, business, time. Side panel: reason, before and after, details, request ID. Read only; CSV.

## Platform Settings

| Section | Level | Fields |
|---|---|---|
| General | Ordinary | Platform name (60), support email, default time zone, billing currency (USD, EUR, GBP), status page address |
| Branding | Ordinary | Product name (40), accent color (readable with white text), email footer (200), Folio logo on public pages. The logo itself is not configurable |
| Subscription defaults | Ordinary | Default plan, trial 0–90 days, grace 0–60 days. Retry days and what a cancellation does are set at Stripe |
| Notification preferences | Ordinary | One switch for each kind of BR-OPS-044: failed payments, disputes, new businesses, suspensions, incidents, dead jobs, access decisions, unassigned tickets, weekly summary |
| Authentication & security | Sensitive | Code for administrators (locked on, O7), session 1–24 hours, idle 5–240 minutes, allowed networks (up to 50, at least /8); for users: password length 12–128, stay signed in 1–90 days, lock after 3–20 failures |
| Registration policy | Sensitive | Open, by invitation, closed; blocked domains (up to 500); workspaces per user 1–50. A verified email is always required |
| Email configuration | Sensitive | Sender name (60), sender address, reply-to. The delivery provider and its login are set on the server. Saved only after a test email was accepted; no answer in 10 minutes counts as failed |
| Data retention | Destructive | Audit log 90–3,650 days, webhook content 1–365 days, finished jobs 1–720 hours, deleted workspace 1–180 days |
| Maintenance mode | Destructive | On or off, readable or page, message (200), planned start and end |

Only one section is saved at a time; unsaved changes are shown and can be discarded. Only settings that take effect are shown. `[OPEN]` "By invitation" and "closed" both refuse registration and new workspaces; what an invitation by staff to open a business would look like is not decided. New defaults apply to new subscriptions only. The user password length never goes below what Identity requires.

## My account

Name, job title, email (read only), role; change password; own sessions; email preferences: incidents, access decisions, weekly summary.

## In the CRM

Drawn in `design/mockups`, approved 2026-12-25 (O10).

| Place | Contents |
|---|---|
| Suspended page | "This workspace is suspended", without the internal note; for Owners Contact support, Billing, export and erasure; "Write an email" for all when a support address is set. Other workspaces stay reachable |
| Announcement | Banner above the page and above the billing notice, one at a time, most important first, then the latest; info can be closed. An open tab looks again every 5 minutes. When it can't be read, nothing is shown (D227) |
| Maintenance | Banner with the message while readable, or a page |
| Contact support | Built (D228). From the help menu: category, subject, message; list of requests with their state (With Folio, Answered, Solved); a request with its answers, a field to answer, "It's solved" |
| Settings → Support access | Owner: requests waiting (who, why, what, how long) with Approve and Deny; active access with "End now"; what was opened. Also by email, with a link to this page and never a direct approval |
