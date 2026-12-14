# Folio CRM: Platform Admin Portal prototype

An interactive mockup of the portal Folio's own staff would use to run the SaaS: businesses, users,
plans, subscriptions, billing, platform configuration, operations and administration. It is not the
business-facing CRM.

**It is a design prototype.** Sign-in, MFA, roles, permissions, billing, secrets and audit are
simulated in the browser and provide no security at all. Nothing is sent anywhere: no email, charge,
webhook or job is real. Do not type a real password or real data into it.

**It does not change the MVP.** An operator console (CAP-037) is out of MVP scope
([scope](../../../docs/product/scope.md), D24). This is a design study for a later decision.

It lives in `design/mockups/platform-admin/` with the other mockups, not in `prototype/`. No
application code was touched.

## Start it

The pages use ES modules, so they need a local web server; opening the file directly does not work.
From the repository root:

```powershell
python -m http.server 4317 --bind 127.0.0.1 --directory design/mockups/platform-admin
```

Then open <http://127.0.0.1:4317/>. There is no build step and nothing to install. Inter and Chart.js
load from Google Fonts and jsDelivr; offline, the system font is used and charts become tables.

You start signed in as a Super Admin. To see the sign-in flow, sign out from the profile menu.

| To see | Do this |
|---|---|
| Sign-in and MFA | `amara.okafor@folio.example`, any password of 8 or more characters, code `123456` |
| Locked administrator | Sign in as `locked@folio.example` |
| Loading skeletons, failed loads and actions | Profile menu → Prototype controls |
| Another role, including "access denied" | Profile menu → Prototype controls → Preview the portal as |
| A clean data set | Profile menu → Prototype controls → Reset demo data |

Changes are kept in this browser's `localStorage`. The demo clock is fixed at 14 December 2026.

Shortcuts: `Ctrl K` or `/` search, `[` sidebar, `G` then `O`/`B`/`U`/`S` go to, `?` list.

## Pages

| Area | Implemented |
|---|---|
| Sign-in | Login, MFA, forgot password, reset password, session expired, access denied |
| Overview | Seven metrics, date range, revenue and growth charts, plan distribution, alerts, registrations, admin activity, health, CSV export |
| Businesses | List; detail with Overview, Workspaces, Members, Subscription, Usage & Limits, Integrations, Activity & Audit; suspend, reactivate, change plan, support access request |
| Users | List; detail with Profile, Business Memberships, Active Sessions, Security Events, Audit History; disable, unlock, revoke sessions |
| Plans & Packages | List, comparison, detail, version history, create, edit draft, publish, archive |
| Subscriptions | List, detail with timeline; upgrade, downgrade, trial extension, pause, cancel, renew |
| Billing & Transactions | Revenue, transactions, invoices and detail, failed payments, refunds |
| Coupons & Discounts | List, detail with usage, create, edit, enable, disable |
| Modules & Features | Registry and module detail |
| Feature Flags | List, detail, environments, percentage rollout, business targets, history, create |
| Integration Providers | List; configuration, webhooks, customer connections, operational logs |
| System Email Templates | List; editor with variables, desktop and mobile preview, test send, versions |
| Announcements | List, detail, create, edit, schedule, publish, archive |
| System Health | Services, latency, error rate, incidents |
| Background Jobs | Queues, list, detail, retry, cancel |
| Webhook Logs | Incoming and outgoing, detail drawer, replay |
| Customer Support | Tickets, replies and internal notes, access requests with approval, expiry, revoke |
| Administrators & Roles | List, invite, detail, roles, permission matrix, role editor, sessions |
| Audit Logs | Read only, filters, detail drawer |
| Platform Settings | Nine sections, grouped as ordinary, security-sensitive and destructive |
| My account | Profile, preferences, sessions |

## Layout

```text
index.html               portal shell
pages/                   signed-out pages (static HTML)
assets/css/              tokens, base, layout, components, pages, responsive
assets/js/app.js         boot and keyboard shortcuts
assets/js/router.js      hash routing, loading and error states (routes.js lists the routes)
assets/js/store.js       demo state and preferences (selectors.js derives figures)
assets/js/data/          seeded mock data, one file per subject
assets/js/components/    shell, table, forms, overlays, charts and shared UI
assets/js/pages/         one module per area; shared/ holds sensitive actions
assets/js/utils/         escaping templates, formatting, DOM helpers, Lucide icons
tests/                   route and interaction checks
```

## Terms and differences from the CRM's documents

The [glossary](../../../docs/product/glossary.md) stays authoritative. Where the brief differs:

| Prototype | Project documents |
|---|---|
| **Business**: the paying customer, owning one or more workspaces and one subscription | Only **Workspace** (the tenant) exists. "Business" would be a new level above it and needs a decision before any build |
| **Platform Admin** | The reserved term for the person is **Platform operator** |
| "Business status" and "User status" | Used instead of "account status", which the glossary avoids |
| Platform roles (Super, Support, Billing, Operations, Security, Read-only) | Separate from the CRM's Owner, Admin, Manager and Rep, and grant no CRM access |
| Communication, Automation, Lead Capture, Website Builder, AI Agent | Not in the CRM. They appear only as sample modules (beta, preview, planned) |

The prototype keeps these apart throughout: business and workspace; user and membership; plan and
subscription; subscription, payment and business status; feature flag, entitlement and permission;
platform provider and customer connection; system and customer email templates.

## Design assumptions

Nothing here is a business rule. Each needs a decision before it becomes one.

- Plans, prices, limits, add-ons, coupons, trial length and the grace period are invented.
- Retention periods and the workspace erasure wait are placeholders; they are not decided.
- One subscription per business; a published plan version never changes and subscribers stay on it.
- Suspending a business does not change its subscription or stop billing.
- Support access is read only, scoped, time limited, approved by the business owner, and never
  includes CRM records or conversations.
- Retry, replay, refund, publish and settings changes ask for confirmation, and some for a reason.
- The blue `#2563EB`, the neutrals and Inter come from the brief and differ from the CRM mockups'
  tokens. The Folio logo mark is unchanged.

## Known limitations

- Client-side only. Role preview hides and disables controls; a real server must enforce every check.
- No API, so there is no real pagination, concurrency, session expiry or rate limit.
- Data lives in one browser. A change to the seed data needs "Reset demo data".
- CDN scripts have no integrity hashes and there is no content security policy.
- Times are shown in UTC. English only. No dark theme.
- Tested in Chromium only. Not tested in Firefox, Safari, on real devices or with a screen reader.
- Wide tables scroll sideways at tablet widths, and become cards below 768px.

## Checks

Needs the repository's installed Playwright (`pnpm install`, then
`pnpm --filter @folio/api exec playwright install chromium`). The scripts start their own server and
write screenshots to the system temp folder.

```powershell
node design/mockups/platform-admin/tests/interactions.mjs
```

```powershell
node design/mockups/platform-admin/tests/routes.mjs 375
```

Results on 14 December 2026, Chromium on Windows:

| Check | Result |
|---|---|
| 79 routes at 1920, 1440, 1280, 1024, 768 and 375px: console errors, failed requests, broken text, page overflow, clipped panels, missing headings | None found |
| 127 interaction checks: navigation, search, tables, menus, dialogs, form validation, sensitive actions, simulated failure and slowness, role preview, mobile drawer, sign-in flow | All passed |
| Text contrast (WCAG AA ratios) on 20 portal pages and the 6 signed-out pages, measured once with a one-off script | No text below AA after fixes |
| Screenshots of the main pages, dialogs, drawers and phone layouts, reviewed by eye | Problems found were fixed |

Not checked: keyboard-only use of every page (dialogs, menus, search and the drawer were checked),
focus visibility page by page, reduced-motion behaviour (the CSS rule exists), performance, and the
other browsers listed above.
