# Provider: Stripe (Folio's own subscriptions)

Status: Accepted 2026-12-23 (D194, under D84 and D192). Built in M24-C02.
Purpose: what Stripe officially says about subscriptions, and how Folio's billing uses it.
Depends on: [Billing](../../modules/billing/specification.md) (BR-BIL-001, 003, 007, 008), [Platform](../../modules/platform/specification.md) (safe HTTP client, inbound ledger).

## In plain terms

The Owner chooses a plan in Folio and pays on Stripe's page. Changing the plan, seats or card, and cancelling, happen on Stripe's page too. Stripe then tells Folio that something changed, and Folio asks Stripe what is true now. Folio never sees a card.

## Try it in test mode

1. Create a Stripe account and stay in test mode (a sandbox). No company registration is needed for this.
2. Run `pnpm billing:plans` once for the first plans.
3. After step 6, open each plan in the platform admin (Plans & Packages), start a new draft and publish it. Publishing creates the product and its prices **per seat** in Stripe. Without the platform admin: create the prices in Stripe yourself and put `"providerPriceId": "price_…"` in a copy of `packages/database/billing-plans.sample.json`, named by `BILLING_PLANS_FILE`, before step 2.
4. In the settings of the customer portal, allow: change the card, see invoices, cancel at the period's end, change plan and quantity. List the products of step 3, and set each one's highest quantity to the plan's seats.
5. Run `stripe listen --forward-to http://127.0.0.1:3001/hooks/billing` (Stripe's command-line tool). It prints a `whsec_…` secret.
6. In `.env`: `BILLING_ENABLED=true`, `STRIPE_SECRET_KEY=sk_test_…`, `STRIPE_WEBHOOK_SECRET=whsec_…`. Restart the API and the worker.
7. Open Settings → Billing, choose a plan and pay with Stripe's test card 4242 4242 4242 4242. Within about 20 seconds the workspace is `ACTIVE`.

On a server, make a webhook endpoint in Stripe for `https://<domain>/hooks/billing` with the events of part 2 instead of step 5.

**A test key on a public server lets anyone "pay" with a test card.** Use one there only while testing.

## Check a real test account

`pnpm billing:stripe-check` runs Folio's money flows against Stripe's test mode: prices, checkout page, portal, webhook, refunds, disputes, plan changes, pause, cancellation, renewal, failed payment and deletion. It needs Docker.

1. In Stripe's dashboard, in test mode or a sandbox, open the settings of the customer portal and save them once.
2. Put `STRIPE_SECRET_KEY=sk_test_…` into `.env`. Nothing else is needed for the check.
3. Run the command. It refuses a live key, uses a database of its own, and removes what it made. Archived products named "Folio check" stay in the account.

`node apps/api/tests/stripe-account.mjs --rehearse` tries the check itself against the stand-in and proves nothing about Stripe. Paying on Stripe's own page is not part of it: do step 7 above by hand.

## Part 1: Verification note

| | |
|---|---|
| Provider | Stripe Billing, API version `2026-12-16.endive` |
| Verified on | 2026-12-23; invoices, payments and refunds 2026-12-28; schedules, pause, resume and previews 2026-12-28; all of these against a real test account 2026-12-31 (D232); disputes the same day (D233) |
| Reviewer | Claude (M24-C02), for the owner's review |
| Official sources | [versions](https://docs.stripe.com/api/versioning), [webhooks](https://docs.stripe.com/webhooks), [checkout sessions](https://docs.stripe.com/api/checkout/sessions/create), [portal configuration](https://docs.stripe.com/api/customer_portal/configurations/create), [portal sessions](https://docs.stripe.com/api/customer_portal/sessions/create), [subscriptions](https://docs.stripe.com/api/subscriptions/object), [subscription states](https://docs.stripe.com/billing/subscriptions/overview), [invoices](https://docs.stripe.com/api/invoices/object), [deleting customers](https://docs.stripe.com/api/customers/delete), [charges](https://docs.stripe.com/api/charges/object), [paying an invoice](https://docs.stripe.com/api/invoices/pay), [refunds](https://docs.stripe.com/refunds), [idempotency](https://docs.stripe.com/api/idempotent_requests), [keys](https://docs.stripe.com/keys) |

| Section | What the official pages say |
|---|---|
| Version | The `Stripe-Version` header fixes the shape of an answer. Webhook events use the version of their endpoint |
| Webhook signature | `Stripe-Signature: t=…,v1=…`; HMAC-SHA256 over `<t>.<raw body>` with the endpoint's secret. Several `v1` while a secret is replaced; `v0` is to be ignored. Stripe's libraries allow 5 minutes |
| Webhook delivery | Any order, sometimes twice. Retried for up to three days in live mode, three times over a few hours in test mode, until a 2xx answer |
| Subscription | `status`: `incomplete`, `incomplete_expired`, `trialing`, `active`, `past_due`, `unpaid`, `paused`, `canceled`. The end of the period is on the item, `items.data[].current_period_end` |
| Cancellation | `cancel_at_period_end` or a date in `cancel_at`; `ended_at` once it is over |
| Checkout | An open session can be expired; without that it lasts 24 hours. Stripe asks for an email address when the customer has none |
| Customer | Deleting one ends its subscriptions at once and cannot be undone |
| Idempotency | `Idempotency-Key` on POST, kept at least 24 hours. A repeat gets the first answer, also when that was a 500 |
| Invoice | Names its payments only in `payments`, which must be expanded. `open` and `uncollectible` can still be paid. `attempt_count` leaves out manual tries after the first |
| Invoice PDF | The address expires; one that was just read works for at least 10 days |
| Refund | Several partial ones per payment. One can fail later (`refund.failed`), up to 30 days on. The list cannot be filtered by customer |
| Dispute | Its events name the charge and no customer. The list is filtered by charge, not by customer; `disputed` on the charge stays true after a win, and one charge can have several. An inquiry (`warning_…`) takes no money. Open and lost ones take it, and a refund is refused with `charge_disputed`. The invoice stays `paid` and the subscription `active` |
| Retries | Stripe's Smart Retries try up to 8 times in 2 weeks unless set otherwise |
| Change now | New items with `proration_behavior=create_prorations` and a `proration_date`; `/invoices/create_preview` with the same date gives the same difference |
| Change at renewal | A subscription schedule, made in two requests: from the subscription, then with the next phase. While it is attached, the portal cannot change the subscription. Releasing it leaves the subscription as it is |
| Pause | `/pause` stops invoices and periods. `bill_for[…][type]` and `billing_cycle_anchor[type]` are objects; a plain value is refused. While paused, `current_period_end` is the moment of the pause |
| Resume | `/resume` with `billing_cycle_anchor[type]=now` starts a new period. After the paid period it collects at once, and with `resume_on_payment_success` a declined card leaves it paused; a new try voids the last invoice. Within the paid period it collects nothing and puts the added days on the next invoice |
| Renewal invoice | A draft until `automatically_finalizes_at`. An account setting decides how long: 72 hours in the account that was checked |
| End now | `DELETE` takes no idempotency key. An ended subscription cannot be started again; a new one is needed |
| Several products | In the portal, a customer can cancel a subscription with several products but not change it |

**Open issues** (to check with a real test account before release):

1. Which of the two cancellation fields the portal sets. The pages do not say; Folio reads both.
2. Checked 2026-12-31: deleting a deleted customer answers 404, which Folio treats as done.
3. Tax: Folio sends no tax setting (`[OPEN]`, Billing §N).
4. Expanding `data.payments` and `data.total_discount_amounts.discount` in the list of invoices.
5. Checked 2026-12-31: a failed renewal appears as a failed payment, and a retry with a declined card is seen as declined.
6. A refund of 0.50 USD works (checked 2026-12-31). Open: whether a refund that fails later lowers `amount_refunded` again.
7. Checked 2026-12-31: pause, resume and schedules work with a real account, after two corrections (D232).

**Expiry.** Re-verify before any adapter change and by 2027-12-23 at the latest.

## Part 2: Adapter design

| Field | Value |
|---|---|
| `allowedHosts` | `api.stripe.com`. Plain HTTP requests through the safe client; no Stripe library |
| Server settings | `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`, both or neither. Optional: `STRIPE_PORTAL_CONFIGURATION`, else the account's default portal |
| Key in the platform admin | Staff can replace the API key there; a stored one wins (D225). The test reads one of Folio's prices (`GET /v1/prices/{id}`), so the key needs to read prices and must be of the same account and mode. **Not checked with a real account yet** |
| Rights of a restricted key | Write: customers, checkout sessions, customer portal, products, prices, coupons, refunds, invoices, subscriptions (with their schedules). Read: charges, disputes |
| Webhook events | `checkout.session.completed`, `customer.deleted`, `customer.subscription.created`, `.updated`, `.deleted`, `.paused`, `.resumed`, `invoice.paid`, `.payment_failed`, `.finalized`, `.updated`, `.voided`, `.marked_uncollectible`, `charge.succeeded`, `.failed`, `.pending`, `.refunded`, `.updated`, `refund.created`, `.updated`, `.failed`, `charge.dispute.created`, `.updated`, `.closed`, `.funds_withdrawn`, `.funds_reinstated`. Others are acknowledged and dropped |

| Stripe says | Folio's state |
|---|---|
| `active`, `trialing` | `ACTIVE`, or `CANCELING` when an end is set |
| `paused` | `PAUSED` |
| `past_due`, `unpaid` | `PAST_DUE` with Folio's own grace period, then `LOCKED` |
| `canceled`, or no such customer | `LOCKED` when it was `ACTIVE` or `CANCELING`. During a grace period, that period still runs |
| `incomplete`, `incomplete_expired` | Nothing: the first payment never came |

- **Add-ons** are further lines of the subscription, one price each. Folio reads them from the lines Stripe reports.
- **Coupons** are created in Stripe at their first use, with an ID made from the code and its terms, so a second try creates no second one. A checkout with a coupon can be paid for 60 minutes; its use is held for 120 and given back after Stripe says that the checkout was not paid.
- **Invoices and payments.** Every 15 seconds the worker reads the invoices, charges and refunds of the customers with news, and of each customer once a day. An older answer never replaces a newer one.
- **Refund and retry.** Written down first, then sent with an idempotency key. Without an answer the state is unknown until Stripe's own list shows it.
- **Subscription actions of staff.** Written down first, one at a time per customer. Without an answer the worker reads the subscription every 15 seconds and sees whether it was done; without a trace after 2 minutes it counts as failed. A planned change is copied from Stripe's schedule, whoever made it.
- **What is kept.** The customer ID, the subscription ID, copies of invoices, charges and refunds without names or addresses, and the ID and type of each event. The names and addresses in an event are not stored.
- **Lost events.** Every hour the worker asks about subscriptions whose period ended without news, and about overdue payments.
- **Price unknown to Folio.** The workspace keeps its plan and an error is logged. This happens when someone changes a price in Stripe without the plan file.
- **Moving to live mode.** Customers from test mode are unknown there: their workspaces lock at the next check and can pay again.
- **Erasure.** The customer is deleted at Stripe first, so nobody is charged for a workspace that is gone. If Stripe does not answer, the erasure goes on and the log names the customer to delete by hand.
