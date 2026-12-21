# MOD-BIL Billing: specification

Status: Proposed 2026-12-21 (D140, expansion batch D138). Not approved; nothing here may be built before it is.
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
| In scope | Plan catalogue, trial, checkout and customer portal hosted by the provider, provider webhooks, subscription states, seat count, entitlements and usage meters, grace and read-only lock, billing emails and banner |
| Out of scope | Card storage, own invoicing engine for Folio's fees (the provider issues them), coupons, resellers, usage-based pricing beyond the meters below, tax calculation (the provider's tax feature, `[OPEN]`) |
| Owned data | `billing_plans`, `subscriptions`, `usage_meters`, `billing_events` |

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
| BR-BIL-001 | **Plans** are rows seeded by Folio, not edited in the app. Names, prices and entitlement values are `[OPEN]` (owner's pricing decision) |
| BR-BIL-002 | **Entitlement keys** (closed list): `seats`, `storage_bytes`, `campaign_emails_month`, `whatsapp_conversations_month`, `ai_credits_month`, `sites`, `automation_rules`, `api_keys`. A missing key means "not included" |
| BR-BIL-003 | **States**: `TRIALING → ACTIVE`, `ACTIVE → PAST_DUE → ACTIVE`, `PAST_DUE → LOCKED` (grace over), `ACTIVE → CANCELING → LOCKED` (period end), `LOCKED → ACTIVE` (payment). Trial length and grace length `[OPEN]` (proposed 14 days each) |
| BR-BIL-004 | **Locked** means read-only: reads and exports work; every write returns 402 `WORKSPACE_LOCKED`, except billing actions, sign-out and erasure. Public endpoints (forms, booking, sites) stop accepting submissions |
| BR-BIL-005 | **Seats** = active memberships. Inviting past `seats` returns 402 `SEAT_LIMIT`; adding seats goes through the portal. Removing a member frees a seat at once |
| BR-BIL-006 | **Meters** count per calendar month in UTC. A metered action reserves its quantity in the same unit of work and fails with 402 `LIMIT_REACHED` when the meter would pass the limit |
| BR-BIL-007 | **Webhooks** arrive through the inbound ledger (B7), are verified with the provider's signature, and are applied idempotently by provider event ID; out-of-order events are resolved by re-reading the subscription from the provider |
| BR-BIL-008 | **Provider** is `[OPEN]` (recommended: Stripe Billing, hosted Checkout and Customer Portal). The secret key lives in the vault (B5). Folio stores only the provider's customer and subscription IDs |
| BR-BIL-009 | **Permissions**: `billing.read` (Owner, Admin), `billing.manage` (Owner only, not delegable) |
| BR-BIL-010 | **Notices**: Owners get an email and see a banner in the app (from the billing state) 7 days before trial end, on payment failure and 3 days before lock |

Audited: `billing.plan-changed`, `billing.seats-changed`, `billing.state-changed`, `billing.canceled`.

## F. Database design

All tenant tables carry `workspace_id`, composite keys and RLS.

| Table | Columns (main) | Notes |
|---|---|---|
| `billing_plans` | `code`, `name`, `interval`, `price_minor`, `currency`, `entitlements` jsonb, `provider_price_id`, `active` | Global, no RLS, read-only to the app |
| `subscriptions` | `workspace_id`, `plan_code`, `state`, `seats`, `trial_ends_at`, `period_ends_at`, `grace_ends_at`, `provider_customer_id`, `provider_subscription_id`, `version` | One per workspace |
| `usage_meters` | `workspace_id`, `key`, `period` (YYYY-MM), `used` | Unique `(workspace_id, key, period)`; updated with row lock |
| `billing_events` | `provider_event_id` unique, `workspace_id`, `type`, `applied_at` | Idempotency of webhooks |

## G. API

| Operation ID | Method and path | Permission | Result |
|---|---|---|---|
| `getBilling` | GET `/{workspaceId}/billing` | `billing.read` | Plan, state, seats used of limit, meters, dates |
| `listPlans` | GET `/billing/plans` | Signed in | Active plans |
| `createCheckout` | POST `/{workspaceId}/billing/checkout` | `billing.manage` | `{planCode, seats}` → provider URL |
| `createPortalSession` | POST `/{workspaceId}/billing/portal` | `billing.manage` | Provider URL |
| `listBillingInvoices` | GET `/{workspaceId}/billing/invoices` | `billing.read` | Provider invoices (number, date, amount, status, PDF link) |
| `receiveBillingWebhook` | POST `/webhooks/billing` | Provider signature | 200 after the ledger write |

Errors added to the catalogue: 402 `WORKSPACE_LOCKED`, `SEAT_LIMIT`, `LIMIT_REACHED` (with `key`, `limit`, `used`).

## H. Cross-module contracts

| Offered | Used by | Purpose |
|---|---|---|
| Implements the Platform `entitlements` port: `check(uow, workspaceId, key, quantity)`, `consume(...)`, `isLocked(workspaceId)` | TEN (seats), FIL, MKT, COM, AIA, SIT, AUT, INT | Limits without depending on Billing |
| Workspace lock flag read by the request pipeline | Every write | BR-BIL-004 |

| Used | Purpose |
|---|---|
| TEN `onWorkspaceCreated` (trial start), active member count | |
| PLT B5 vault, B7 inbound ledger, B4 safe HTTP, mail | Built in M12 and the MVP |

Events: none emitted. The lock is read as current state.

## I. Security

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-164 | S | Forged webhook unlocks a workspace | Provider signature, ledger, state re-read from provider | AC-BIL-005 | Low |
| TM-165 | E | Admin or Rep changes plan or cancels | `billing.manage` Owner only | AC-BIL-012 | Low |
| TM-166 | T | Concurrent actions pass a limit | Meter row lock in the action's unit of work | AC-BIL-008 | Low |
| TM-167 | I | Card data reaches Folio | Hosted checkout and portal only; no card fields in Folio | AC-BIL-003 | Low |

## J. UI

Mockup: [settings-billing.html](../../../design/mockups/settings-billing.html). Settings → Billing: plan card, seats used, usage meters with bars, invoice list, "Change plan" and "Manage payment" (open the provider). Banners: trial ending, payment failed, read-only.

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-BIL-001 | Unit | State machine, meter arithmetic, month boundaries |
| TC-BIL-002 | Integration | Webhooks with a fake provider: signature, duplicates, out of order, state changes |
| TC-BIL-003 | Integration | Entitlement port: seats, meters under concurrency, lock blocks writes and public endpoints |
| TC-BIL-004 | Integration | Permissions, checkout and portal URLs, invoice list |
| TC-BIL-005 | Browser | Billing page and banners, 390 and 1440 px, keyboard |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-BIL-001 to AC-BIL-014.

## M. Plan

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M24-C01 | Plans, subscriptions, trial, entitlement port, meters, lock | AC-BIL-001–002, 007–010 | M12 done; plans and prices set |
| M24-C02 | Provider adapter: checkout, portal, webhooks, invoices | AC-BIL-003–006, 011 | M24-C01; provider chosen |
| M24-C03 | Billing settings page, banners, notices, permissions | AC-BIL-012–014 | M24-C02 |

## N. Readiness

**Proposed.** `[OPEN]`: plans, prices and limits; trial and grace length; payment provider; tax handling. All block M24.
