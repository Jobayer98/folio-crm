# MOD-BIL Billing: specification

Status: Proposed 2026-12-21 (D140, expansion batch D138). Accepted 2026-12-21 (D150). Gaps closed 2026-12-23 (D190). Built 2026-12-23: M24-C01 (D191), M24-C02 (D194), M24-C03 (D195).
Purpose: charge each workspace for Folio and enforce what its plan includes.
Depends on: [Tenancy](../tenancy/specification.md), [Integrations](../integrations/specification.md), [Platform](../platform/specification.md) (B2, B5, B7), decisions D138, D140.
Authoritative for (once accepted): `REQ-BIL-*`, `BR-BIL-*`, plans, entitlements, subscription states.

## In plain terms

Each workspace has one subscription. The Owner picks a plan and pays on the payment provider's own checkout page; Folio never sees card numbers. The plan sets limits (seats, storage, campaign emails, AI use). When a payment fails, the workspace keeps working for a grace period, then becomes read-only until someone pays. Data is never deleted for non-payment.

## A. Overview

| | |
|---|---|
| Module | MOD-BIL, `apps/api/src/billing/`, schema `packages/database/src/schema/billing.ts` |
| Layer | Above Tenancy and Platform; needs no other post-MVP module. Other modules read limits through the Platform `entitlements` port, never through Billing |
| Release | M24, built right after M12 (D149) |
| In scope | Plan catalogue, add-ons, coupons, trial, checkout and customer portal hosted by the provider, provider webhooks, subscription states, seat count, entitlements and usage meters, grace and read-only lock, billing emails and banner |
| Out of scope | Card storage, own invoicing engine for Folio's fees (the provider issues them), resellers, usage-based pricing beyond the meters below, tax calculation (the provider's tax feature, `[OPEN]`) |
| Owned data | `billing_plans`, `billing_plan_versions`, `billing_addons`, `billing_coupons`, `billing_coupon_plans`, `billing_redemptions`, `subscriptions`, `subscription_addons`, `usage_meters`, `billing_events`, `billing_invoices`, `billing_payments`, `billing_refunds`, `billing_disputes`, `billing_erased_revenue`, `subscription_events` |

## B. Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-BIL-001 | Folio defines plans; each plan has a price per seat per month or year and a set of entitlements | M24 |
| REQ-BIL-002 | A new workspace starts a trial on the default plan; at trial end it needs a paid plan | M24 |
| REQ-BIL-003 | The Owner subscribes, changes plan, changes seats and updates payment through the provider's hosted checkout and portal | M24 |
| REQ-BIL-004 | Provider webhooks update the subscription state exactly once each | M24 |
| REQ-BIL-005 | Every module checks limits through one entitlement port; over a limit the action is refused with a clear error | M24 |
| REQ-BIL-006 | A failed payment starts a grace period; after it, the workspace is read-only until paid; data is kept | M24 |
| REQ-BIL-007 | Owners and Admins see plan, seats, usage and past invoices; only the Owner changes billing | M24 |
| REQ-BIL-008 | Cancellation takes effect at the period end; the workspace then becomes read-only; erasure follows the workspace erasure rules | M24 |

## E. Rules

| ID | Rule |
|---|---|
| BR-BIL-001 | **Plans** are edited in the platform admin, in versions (D217; [BR-OPS-019 to 022](../operator-console/specification.md)). A workspace keeps its version and price until its plan is changed. The plan file (`pnpm billing:plans`) only sets up the first plans. Until the owner sets them, these are the samples below, marked as samples; no real charging with them |
| BR-BIL-002 | **Entitlement keys** (closed list): `seats`, `storage_bytes`, `campaign_emails_month`, `whatsapp_conversations_month`, `ai_credits_month`, `sites`, `automation_rules`, `automation_runs_hour`, `automation_history_days`, `api_keys`. A missing key means "not included". Contacts, companies, leads and deals have no limit (`[OPEN]`, owner). Technical safety limits (email size, members per routing rule, runs per rule) are the same for every plan and are not entitlements |
| BR-BIL-003 | **States**: `TRIALING → ACTIVE`, `TRIALING → LOCKED` (trial over, not paid), `ACTIVE → PAST_DUE → ACTIVE`, `PAST_DUE → LOCKED` (grace over), `ACTIVE → CANCELING → LOCKED` (period end), `CANCELING → ACTIVE` (cancellation undone), `LOCKED → ACTIVE` (payment). Staff can pause: any state with a subscription → `PAUSED`, and `PAUSED → ACTIVE` when it is resumed and paid (D223, [BR-OPS-024](../operator-console/specification.md)). A subscription ended at once goes to `LOCKED` from every state. The trial length comes from the plan's version; without one, and for the grace period, it is a setting, 14 days by default (`[OPEN]` until the owner confirms) |
| BR-BIL-004 | **Locked** and **paused** mean read-only: reads and exports work; every write returns 402 `WORKSPACE_LOCKED`, except billing actions, sign-out, erasure, actions that only take access away (revoke an API key, disconnect a connection or mailbox, withdraw an invitation, end a share, deactivate a member; D192), writing to Folio's support (D228), and requests that only look something up (searches, reports, previews and tests; D191). The lock holds from the moment the date passes, not from the next job run. Public endpoints (forms, booking, sites) stop accepting submissions and answer 404, so that a visitor does not learn why. Background work of the workspace (automation, email sync and sending, imports) pauses at its next safe point and continues after payment; missed schedule days follow BR-AUT-003 |
| BR-BIL-005 | **Seats** = active memberships. The limit is the smaller of the plan's `seats` and the seats of the subscription, plus the seats of its add-ons. Inviting, accepting an invitation and reactivating a member past `seats` return 402 `SEAT_LIMIT`; the check locks the subscription row, so two people cannot take the last seat; adding seats goes through the portal. Removing a member frees a seat at once |
| BR-BIL-006 | **Meters** count per calendar month in UTC. A metered action reserves its quantity in the same unit of work and fails with 402 `PLAN_LIMIT` when the meter would pass the limit |
| BR-BIL-007 | **Webhooks** arrive through the inbound ledger (B7), are verified with the provider's signature, and are applied idempotently by provider event ID; the state always comes from re-reading the subscription from the provider, never from the event, so order does not matter. An event is kept without its content |
| BR-BIL-008 | **Provider** is Stripe (owner, D192): Stripe Billing with hosted Checkout and Customer Portal. The keys are server settings, like those of the other providers' apps: the vault (B5) seals secrets of a workspace, and these belong to none (D194). Folio stores the provider's IDs, and copies of invoices, payments, refunds and disputes for the platform admin (D220, D233), with a card's brand and last four digits and nothing else of it. Details: [Stripe note](../../integrations/providers/stripe.md) |
| BR-BIL-009 | **Permissions**: `billing.read` (Owner, Admin), `billing.manage` (Owner only, not delegable) |
| BR-BIL-010 | **Notices**: Owners get an email and see a banner in the app (from the billing state) 7 days before trial end, on payment failure and 3 days before lock, whatever leads to it. Each deadline is announced once; a new deadline is announced again. Admins see the banner too. Every member learns that the workspace is read-only, and nothing else about billing (D195) |
| BR-BIL-011 | **Smaller plan.** Usage above the new limits is kept and keeps working: members, rules and keys stay. Adding or activating more returns 402 until usage is below the limit. A shorter run history applies 30 days after the change, so nothing is deleted at once |
| BR-BIL-012 | **Workspaces from before billing** get a trial of full length on the default plan, starting when billing is switched on |
| BR-BIL-013 | **Switch.** Billing is off by default (`BILLING_ENABLED`). While it is off, nothing is limited by a plan or locked. In production it does not start without the provider's keys, and a live key does not start with sample plans |
| BR-BIL-014 | **Add-ons and coupons** are written in the platform admin ([BR-OPS-026, 027](../operator-console/specification.md)) and chosen at checkout: each add-on once, one coupon. They count from the moment the provider confirms them and end with the subscription. A subscription with add-ons can be canceled in the portal, but Stripe lets nobody change its plan or seats there; staff change its plan in the platform admin (D223) |
| BR-BIL-015 | **Modules** of the plan version decide which parts of Folio a workspace can use ([BR-OPS-029](../operator-console/specification.md)); without a subscription, those of the default plan. After a change to a plan without a module its data is kept and hidden. **Before it**, Owners and Admins can export it (D236): the billing page names the modules that go and exports their lists (contacts, companies, leads, deals; other modules have no export), from the moment a smaller plan is planned and in "Choose a plan" before paying. Owners get one email per planned plan, and a banner stands on every page in the last 7 days. A change that applies at once (staff during a trial or a pause, the provider's portal) has no time before it; staff are told so in their dialog |

**Sample plans.** The prices are the owner's (D254). The limits are still samples and `[OPEN]`, so the plans stay marked as samples:

| Entitlement | Starter | Growth (default) | Business |
|---|---|---|---|
| Price per seat a month, USD | 0 | 15 | 29 |
| `seats` | 3 | 10 | 50 |
| `automation_rules` (active) | 5 | 25 | 100 |
| `automation_runs_hour` | 200 | 1,000 | 5,000 |
| `automation_history_days` | 30 | 90 | 365 |
| `api_keys` | 2 | 10 | 20 |

Keys of modules that are not built yet get their values with those modules.

Audited: `billing.plan-changed`, `billing.seats-changed`, `billing.state-changed`, `billing.canceled`, `billing.addons-changed`, `billing.coupon-used`.

## F. Database design

All tenant tables carry `workspace_id`, composite keys and RLS.

| Table | Columns (main) | Notes |
|---|---|---|
| `billing_plans` | `code`, `name`, `currency`, `is_default`, `active`, `version` | Global, no RLS, read-only to the app. `interval`, `price_minor`, `entitlements`, `sample` and `provider_price_id` are from before the versions and no longer used |
| `billing_plan_versions` | `plan_code`, `number`, `state`, `name`, `description`, `note`, `monthly_minor`, `yearly_minor`, `trial_days`, `modules`, `entitlements` jsonb, `sample`, `monthly_price_id`, `yearly_price_id`, `prices_live`, `published_at`, `published_by` | Global, no RLS, read-only to the app. One draft and one published version per plan |
| `billing_addons` | `plan_version_id`, `position`, `name`, `entitlement`, `amount`, prices and provider price IDs per month and year | Global, read-only to the app. Fixed with their version |
| `billing_coupons`, `billing_coupon_plans` | `code` unique, `name`, `kind`, `percent` or `amount_minor` and `currency`, `duration`, `months`, `valid_from`, `valid_until`, `max_uses`, `enabled`, `erased_uses`, `version`; plan codes | Global, read-only to the app |
| `billing_redemptions` | `coupon_id`, `workspace_id`, `plan_code`, `state` (`RESERVED`, `REDEEMED`), `reserved_until`, `redeemed_at` | One per coupon and workspace |
| `subscription_addons` | `workspace_id`, `addon_id`, `quantity` | What the provider confirmed |
| `subscriptions` | `workspace_id`, `plan_code`, `plan_version_id`, `interval`, `state`, `seats`, `trial_ends_at`, `period_ends_at`, `grace_ends_at`, `previous_plan_code`, `previous_plan_version_id`, `plan_changed_at`, `trial_noticed_for`, `lock_noticed_for`, `version`, `provider_customer_id`, `provider_subscription_id`, `coupon_id`, `discount_ends_at`, `paused_at`, `ended_at`, `ended_as` (`EXPIRED`, `CANCELED`), planned plan version, interval, price and date, `money_due_at`, `money_read_at` | One per workspace. The last two say whether its invoices have to be read again |
| `subscription_events` | `id` (also the request's ID), `workspace_id`, `kind`, `state` (`SENDING`, `DONE`, `FAILED`), `details`, `category`, `reason`, `requested_by`, `failure_code` | The history. A request of staff is written before the provider is asked; at most one `SENDING` per workspace |
| `billing_invoices` | `workspace_id`, `provider_invoice_id` unique, `number`, `status` (`OPEN`, `PAID`, `VOID`, `UNCOLLECTIBLE`), amounts, `lines`, coupon and what it saved, attempts, dates, `retry_id` | Copy, read whole from the provider. Drafts are left out |
| `billing_payments` | `workspace_id`, `provider_charge_id` unique, `invoice_id`, `status`, amount, method, card brand and last four, `failure_code`, `occurred_at` | Copy; failed attempts too |
| `billing_refunds` | `id` (also the request's ID), `payment_id`, `provider_refund_id`, `state` (`SENDING`, `PENDING`, `SUCCEEDED`, `FAILED`, `CANCELED`), amount, `reason`, `requested_by`, `failure_code` | Written before the provider is asked. At most one `SENDING` per payment |
| `billing_disputes` | `workspace_id`, `payment_id`, `provider_dispute_id` unique, `state` (`INQUIRY`, `OPEN`, `WON`, `LOST`, `CLOSED`), amount, `reason`, `respond_by`, `opened_at` | Copy; a payment can have several (D233) |
| `billing_erased_revenue` | day, currency, paid, refunded, disputed | Global. Filled when a workspace is erased; names nobody |
| `usage_meters` | `workspace_id`, `key`, `period` (YYYY-MM), `used` | Unique `(workspace_id, key, period)`; updated with row lock |
| `billing_events` | `provider_event_id` unique, `workspace_id`, `type`, `received_at`, `applied_at` | Idempotency of webhooks. Without `applied_at` it still waits for the provider's answer |

## G. API

| Operation ID | Method and path | Permission | Result |
|---|---|---|---|
| `getBilling` | GET `/{workspaceId}/billing` | `billing.read` | Plan, add-ons, running discount, state, seats used of limit, meters, dates |
| `listPlans` | GET `/billing/plans` | Signed in | Active plans with their add-ons |
| `createCheckout` | POST `/{workspaceId}/billing/checkout` | `billing.manage` | `{planCode, interval, seats, addonIds, couponCode}` → provider URL. 400 for more seats than the plan has, or fewer than there are active members |
| `createPortalSession` | POST `/{workspaceId}/billing/portal` | `billing.manage` | Provider URL |
| `listBillingInvoices` | GET `/{workspaceId}/billing/invoices` | `billing.read` | Provider invoices (number, date, amount, status, PDF link) |
| `receiveBillingWebhook` | POST `/hooks/billing` (outside the API contract, like every webhook) | Provider signature | 200 after the ledger write |

`listBillingInvoices` gives the latest 24; older ones are in the portal. Checkout closes an unfinished earlier checkout and is refused while a subscription runs.

Errors added to the catalogue: 402 `WORKSPACE_LOCKED`, `SEAT_LIMIT`, `PLAN_LIMIT`; 409 `BILLING_OFF`, `PLAN_NOT_AVAILABLE`, `ADDON_NOT_AVAILABLE`, `COUPON_NOT_AVAILABLE`, `SUBSCRIPTION_EXISTS`, `NO_SUBSCRIPTION`; 503 `PAYMENT_PROVIDER_UNAVAILABLE`. The 409 `LIMIT_REACHED` of other modules is a fixed limit that no plan changes.

## H. Cross-module contracts

| Offered | Used by | Purpose |
|---|---|---|
| Implements the Platform `entitlements` port: `check`, `consume`, `isLocked` ([Platform §21](../platform/specification.md)) | TEN (seats), FIL, MKT, COM, AIA, SIT, AUT, INT | Limits without depending on Billing |
| Workspace lock flag read by the request pipeline | Every write | BR-BIL-004 |

| Used | Purpose |
|---|---|
| TEN `onWorkspaceCreated` (trial start), active member count | |
| PLT B7 inbound ledger, B4 safe HTTP, mail | Built in M12 and the MVP |

Events: `billing.notice-due.v1` for the emails of BR-BIL-010 and `billing.invoice-copy-due.v1` for a copy that staff send; only Billing itself uses them ([catalog](../../architecture/event-catalog.md#2a-post-mvp-events)). The lock is read as current state; `getMyMembership` tells the app `billingEnabled` and `readOnly`.

## I. Security

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-164 | S | Forged webhook unlocks a workspace | Provider signature, ledger, state re-read from provider | AC-BIL-005 | Low |
| TM-165 | E | Admin or Rep changes plan or cancels | `billing.manage` Owner only | AC-BIL-012 | Low |
| TM-166 | T | Concurrent actions pass a limit | Meter row lock in the action's unit of work | AC-BIL-008 | Low |
| TM-167 | I | Card data reaches Folio | Hosted checkout and portal only; no card fields in Folio | AC-BIL-003 | Low |

## J. UI

Mockup: [settings-billing.html](../../../design/mockups/settings-billing.html). Settings → Billing: plan, seats used, usage meters with bars, invoices, "Choose a plan" (plan, seats, add-ons and coupon code, then the provider's checkout) and "Manage payment" (the provider's portal). The tab is hidden while billing is off. Banners stand above every page: trial ending, payment failed, subscription ending, smaller plan ahead, read-only. Before a smaller plan the page also names the modules that go, with their export buttons.

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-BIL-001 | Unit | State machine, meter arithmetic, month boundaries |
| TC-BIL-002 | Integration | Webhooks with a fake provider: signature, duplicates, out of order, state changes |
| TC-BIL-003 | Integration | Entitlement port: seats, meters under concurrency, lock blocks writes and public endpoints |
| TC-BIL-004 | Integration | Permissions, checkout and portal URLs, invoice list |
| TC-BIL-005 | Browser | Billing page and banners, 390 and 1440 px, keyboard; the export offer |
| TC-BIL-006 | Integration | The export offer before a smaller plan: what goes, the email, when it is not sent |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-BIL-001 to AC-BIL-021.

## M. Plan

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M24-C01 | Plans, subscriptions, trial, entitlement port, meters, lock | AC-BIL-001–002, 007–010, 015–018 | M12 done; sample plans until prices are set |
| M24-C02 | Provider adapter: checkout, portal, webhooks, invoices | AC-BIL-003–006, 011 | M24-C01; Stripe (D192) |
| M24-C03 | Billing settings page, banners, notices, permissions | AC-BIL-012–014, 019–021 | M24-C02 |

## N. Readiness

**M24 is built** with sample plans and Stripe in test mode (D191, D194, D195). Not yet tried with a real Stripe account. `[OPEN]`: the limits of the plans; yearly prices; whether a business moves to the free plan by itself when its trial ends, and whether the free plan asks for a card (D254); trial and grace length; tax handling (all before real charging); the country the business is registered in, which decides whether Stripe offers it an account (before real charging); whether to limit the number of records; whether a customer with add-ons should change plan or seats online: staff change the plan until then (D218, D223).
