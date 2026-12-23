# MOD-SOP Sales operations: specification

Status: Proposed 2026-12-21 (D136, session S10, written under D128). Accepted 2026-12-21 (D150). Built 2026-12-23: M21-C01 (D196), M21-C02 (D197), M21-C03 (D201), M21-C04 (D198).
Purpose: let a small business quote from its own price list against a deal, send a clean PDF or a view-only link, record the customer's answer, and track sales targets, with money that never drifts and quotes that never change after they are sent.
Depends on: [post-MVP architecture §9.2](../../architecture/post-mvp-architecture.md#92-mod-sop-sales-operations-cap-090-091-094-in-w4), [Sales](../sales/specification.md), [Customers](../customers/specification.md), [Files](../files/specification.md), [Analytics](../analytics/specification.md), [Platform §14, §17](../platform/specification.md#17-public-endpoint-guard-b6-req-plt-025), decisions D03, D128.
Authoritative for (once accepted): `REQ-SOP-*`, `BR-SOP-*`, the money and rounding rule for quotes, quote states, MOD-SOP tables and operations. Not for: deals and their amounts (Sales), files (Files), tax and legal numbering (`[OPEN]`, jurisdiction).

## In plain terms

An Admin keeps a **product and service list** with prices. On a deal, a rep creates a **quote**: picks products (or types a line), sets quantities and discounts, and Folio adds it up exactly. When the quote is ready, it is **sent**: from then on it never changes; a change makes a new version that replaces the old one. The rep downloads a PDF, emails it from Folio, or shares a view-only link. When the customer answers, the rep records it as accepted or declined; quotes past their date expire by themselves.

**Targets** give each rep or team a goal per month or quarter (won value or number of deals won), and show how far along they are, computed from the deals themselves.

Quotes do not calculate tax in this release, because tax depends on the country and that is not decided yet.

## A. Overview

| | |
|---|---|
| Module | MOD-SOP, `apps/api/src/sales-operations/`, schema `packages/database/src/schema/sales-operations.ts` |
| Layer | Above Sales and Files (architecture §5). Depends on SAL, CUS, FIL, TEN, AUD, PLT |
| Release | Milestone M21 (W4) |
| In scope | Product catalog; quotes with lines, discounts and exact totals; versions and states; numbering; PDF rendering in the worker; view-only share links; recorded acceptance; expiry; sales targets and attainment; merge and erasure participants |
| Out of scope | Tax calculation and tax classes, price lists, multiple currencies (D03), customer acceptance or e-signature through the link (BR-SOP-010), invoices and payments (CAP-092, 093, after W4), product images and inventory |
| Owned data | `products`, `quotes`, `quote_lines`, `quote_share_links`, `quote_number_sequences`, `sales_targets` |

## B. Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-SOP-001 | Owners and Admins keep a product and service catalog with a unique SKU, name, description, unit and price in the workspace currency; products are archived, never deleted | M21 |
| REQ-SOP-002 | A member who can edit a deal creates quotes for it, with lines from the catalog (copied into the line) or typed by hand, quantities and per-line discounts; totals are computed exactly with one rounding rule | M21 |
| REQ-SOP-003 | A quote is `DRAFT` until sent; a sent quote is immutable; revising creates a new version that supersedes the old; accepted, declined and expired are recorded with who and when | M21 |
| REQ-SOP-004 | Each quote has a workspace-unique number, and its PDF is rendered from a fixed, sanitized template and stored through Files | M21 |
| REQ-SOP-005 | A member shares a sent quote through a view-only link with an expiry, revokes it, and sees how often it was viewed; the link shows the quote and its PDF and nothing else | M21 |
| REQ-SOP-006 | A quote past its valid-until date expires automatically; recording acceptance can optionally set the deal amount to the quote total, never the deal's stage | M21 |
| REQ-SOP-007 | Owners, Admins and Managers (for their teams) set targets per member or team per month or quarter for won value or won deal count; attainment is computed from deals when viewed | M21 |
| REQ-SOP-008 | Members see quotes of deals they can see, and targets for themselves (Managers their teams, Owners and Admins all) | M21 |
| REQ-SOP-009 | Merge re-points a quote's contact; erasure removes catalog, quotes, links, PDFs and targets | M21 |

## C. Stories

| ID | Story | REQs |
|---|---|---|
| US-SOP-001 | As a rep, I want to build a quote from our price list on the deal, so that prices are right and fast | 001, 002 |
| US-SOP-002 | As an Owner, I want a sent quote never to change, so that what the customer saw is what we keep | 003 |
| US-SOP-003 | As a rep, I want to send a link to the quote, so that the customer can open it on any device | 005 |
| US-SOP-004 | As a Manager, I want to see my team's won value against this quarter's target, so that I know where we stand | 007 |

## E. Rules

| ID | Rule |
|---|---|
| BR-SOP-001 | **Products.** SKU 1–40 (`[A-Za-z0-9._-]`), unique case-insensitive per workspace including archived; name 1–200; description at most 2,000; unit 1–20 (free text, such as "hour" or "box"); unit price ≥ 0 with 2 decimals, below 10^13; `active` (offered in new quotes, D196) and archive |
| BR-SOP-002 | **Money** (D136). Workspace currency only. Quantities: 3 decimals, > 0, below 10^9. Discount: percent from 0 to 100 with 2 decimals. Line total = round_half_up(quantity × unit price × (1 − discount/100), 2). Quote subtotal = sum of line totals, below 10^13, else 400 (D197); no tax is calculated (D136, architecture §13 question 7); an optional free-text note (≤ 500) may state tax terms. All arithmetic in exact decimals, never floating point |
| BR-SOP-003 | **Lines.** At most 200 per quote, ordered; a catalog line copies SKU, name, description, unit and price when added, and later catalog changes never alter it; a typed line has a name (1–200) and price. Lines change only in `DRAFT` |
| BR-SOP-004 | **States.** `DRAFT → SENT` (member marks sent, or sends it by email or shares it); `SENT → ACCEPTED`, `DECLINED` (recorded by a member, with optional note), `EXPIRED` (automatically after valid-until, in the workspace time zone); `SENT → SUPERSEDED` when a revision is sent. Revising a `SENT` quote creates a `DRAFT` copy with `version + 1` and the same number; a number has at most one `DRAFT` and one `SENT` version. The sent version stays open for an answer until the draft is sent; once it is accepted, the draft can no longer be sent (409 `QUOTE_ALREADY_ACCEPTED`). Sending needs at least one line (409 `QUOTE_EMPTY`). Quotes of an archived deal cannot be changed or answered (D197). `ACCEPTED`, `DECLINED`, `EXPIRED`, `SUPERSEDED` are final |
| BR-SOP-005 | **Validity.** Valid-until is required, today or later at sending; default 30 days from creation (proposed). Contact optional, from the deal's contacts. An expired quote cannot be revised; the member creates a new one |
| BR-SOP-006 | **Number.** `<prefix><year>-<sequence>` per workspace, prefix set in settings (default `Q-`; 1–10 of `A-Z a-z 0-9 . / _ -`), sequence padded to 4 digits and starting at 1 each year, incremented in the creating unit of work under a row lock; numbers are unique but may have gaps. Legal numbering requirements are `[OPEN]` (jurisdiction) |
| BR-SOP-007 | **PDF.** Rendered in the worker when a quote is sent, from a fixed template filled with escaped values (no customer HTML), stored through Files as `GENERATED` with parent `QUOTE`. Typst renders it, chosen by spike S-B (D201): a process of its own, one at a time, without credentials, at most 30 seconds. A failed attempt is repeated, at most hourly. A sent quote's PDF never changes; a draft has none |
| BR-SOP-008 | **Share links.** Only for `SENT`, `ACCEPTED` or `DECLINED` quotes. A 256-bit random token stored as a hash, shown once in the URL `/q/{token}`; expiry at most the valid-until date plus 30 days (`[OPEN]`), which is also the default; revocable; at most 5 active per quote; view count and last viewed time recorded; served through B6 with no cookies, `noindex`, `no-store`, and only the quote, the workspace, company and contact names and its PDF. A link stays open when its quote expires or is replaced, and the page says so. The links of a workspace that is locked for billing or waits for erasure answer like unknown ones. Downloading the PDF is not a view |
| BR-SOP-009 | **Acceptance** is recorded by a member who can edit the deal (D136, architecture §13 question 12). Option "Set the deal amount to this total" updates the deal through Sales' command in the same unit of work, with the option refused on a closed deal. The note is at most 500 characters. The deal's stage, won or lost status is never changed by a quote |
| BR-SOP-010 | Customer acceptance, signatures or comments through the link are not offered (a new trust boundary, D136) |
| BR-SOP-011 | **Targets.** Subject: a member or a team; period: a calendar month or quarter in the workspace time zone; metric: `WON_VALUE` (closing amounts) or `WON_COUNT`; amount > 0, below 10^13, a whole number for `WON_COUNT`. One target per subject, period and metric; only the amount can change. Attainment = deals won in the period (by won date) owned by the member or by the team's members at view time, without archived deals, as on the dashboard (D05: current state). Set by Owners and Admins for anyone, Managers for the teams they manage and those teams' members; a Manager who manages no team sets none. A new target needs an active member. Deleting a team removes its targets (D198) |
| BR-SOP-012 | **Visibility.** A quote is visible with its deal (`assertVisible` of Sales); editing needs deal edit rights. Targets: own; Managers also the teams they manage and their members; Owners and Admins all. A custom role needs `deals.read` and sees its own |
| BR-SOP-013 | **Permissions** (Tenancy catalogue): `products.manage` (Owner, Admin), `quotes.manage` follows deal edit rights (no new role permission), `targets.manage` (Owner, Admin, Manager within teams; not grantable to a custom role). `quotes.*` is not delegable to automation in W4 |

Audited actions: `product.created`, `.updated`, `.archived`, `.restored`; `quote.created`, `.updated`, `.line-changed` (counts and total only), `.sent`, `.revised`, `.accepted`, `.declined`, `.expired`, `quote-link.created`, `.revoked`; `target.set`, `.removed`. Link views are counted, not audited.

## F. Database design

All tables: `workspace_id`, composite tenant keys, RLS, migrations that only add. Money columns `numeric(15,2)`, quantities `numeric(12,3)`, percents `numeric(5,2)`.

| Table | Key columns and rules |
|---|---|
| `products` | `id`, `sku`, `name`, `description`, `unit`, `unit_price`, `active`, `archived_at`, `created_at`, `updated_at`, `version`; unique `(workspace_id, lower(sku))`; the application role cannot delete rows |
| `quotes` | `id`, `deal_id` (composite FK), `contact_id` (nullable, composite FK), `number`, `version`, `status`, `valid_until` (date), `subtotal`, `note`, `sent_at`, `decided_at`, `decided_by_membership_id`, `decision_note`, `created_by_membership_id`, `created_at`, `updated_at`, `row_version`; unique `(workspace_id, number, version)`; partial unique one `DRAFT` and one `SENT` per number; a trigger refuses changes to a sent quote. `pdf_file_id` (FIL, nullable), `pdf_due_at` and `pdf_attempts`: the PDF, or when it is tried next |
| `quote_lines` | `id`, `quote_id`, `position`, `product_id` (nullable), `sku`, `name`, `description`, `unit`, `quantity`, `unit_price`, `discount_percent`, `line_total`; a trigger refuses changes unless the quote is a `DRAFT` |
| `quote_share_links` | `id`, `quote_id`, `token_hash`, `expires_at`, `revoked_at`, `view_count`, `last_viewed_at`, `created_by_membership_id`, `created_at`; lookup by hash through a context-keyed policy (B6) |
| `quote_number_sequences` | PK `(workspace_id, year)`, `next_value`, `prefix` |
| `sales_targets` | `id`, `subject_membership_id` or `subject_team_id` (exactly one), `period_kind` (`MONTH`, `QUARTER`), `period_start` (date), `metric`, `amount`, `created_by_membership_id`, `created_at`, `updated_at`, `version`; unique per subject, period and metric; deleted with their team |

Purger (B2 `purge`): links, lines, quotes (PDFs through Files' purge), sequences, products, targets. B2 `merge` participant `sales-operations.quotes` re-points `quotes.contact_id`, on sent quotes too; B2 `file-parent` for `QUOTE` (visibility through the deal).

## G. API

YAML in `docs/openapi/modules/sales-operations/`, added chore by chore.

| Operation ID | Method and path | Permission | Notes |
|---|---|---|---|
| `listProducts`, `getProduct` | GET `/{workspaceId}/products…` | `workspace.settings.read` (every built-in role) | `q?`, `active?`, `status?` (`active`, `archived`, `all`), `sort?`, `direction?`, `page?` or `cursor?`, `limit?` |
| `createProduct`, `updateProduct`, `archiveProduct`, `restoreProduct` | `/{workspaceId}/products…` | `products.manage` | 409 `SKU_EXISTS`, `VERSION_CONFLICT`, `ALREADY_ARCHIVED`, `NOT_ARCHIVED` |
| `listDealQuotes` | GET `/{workspaceId}/deals/{dealId}/quotes` | Deal read | |
| `createQuote` | POST `/{workspaceId}/deals/{dealId}/quotes` | Deal edit | `{contactId?, validUntil?, lines?}`; `Idempotency-Key` |
| `getQuote` | GET `/{workspaceId}/quotes/{quoteId}` | Deal read | Lines, totals, versions, PDF status, links (never their addresses) |
| `updateQuote`, `setQuoteLines` | PATCH, PUT `…/{quoteId}` and `/lines` | Deal edit, `DRAFT` only | `expectedVersion`; 409 `QUOTE_NOT_DRAFT` |
| `sendQuote` | POST `…/{quoteId}/send` | Deal edit | Marks `SENT`; 409 `QUOTE_EMPTY`, `QUOTE_ALREADY_ACCEPTED`. Queues the PDF |
| `reviseQuote` | POST `…/{quoteId}/revise` | Deal edit | New `DRAFT` version; `SENT` only |
| `acceptQuote`, `declineQuote` | POST `…/accept`, `/decline` | Deal edit | `{note?}`; `updateDealAmount?` when accepting; 409 `QUOTE_NOT_SENT`, `QUOTE_EXPIRED` |
| `createQuoteLink`, `revokeQuoteLink` | POST, DELETE `…/{quoteId}/links…` | Deal edit | `{expiresOn?}`; address shown once, so a repeat makes another link. 409 `QUOTE_NOT_SHAREABLE`, `QUOTE_EXPIRED`, `LINK_LIMIT`, `LINK_PERIOD_OVER`. A link can be stopped on an archived deal too |
| `listQuoteDocuments` | GET `/{workspaceId}/quote-documents` | Deal read | PDFs of sent and accepted quotes, for the email composer |
| `viewSharedQuote`, `downloadSharedQuotePdf` | GET `/public/quotes/{token}`, `/pdf` | None (B6) | Same 404 for unknown, expired, revoked; `no-store` on refusals too |
| `listTargets` | GET `/{workspaceId}/targets` | `deals.read`; rows per BR-SOP-012 | `period?` (`2026-Q4` or `2026-12`; default: the current quarter); target, attainment and `manageable` per row |
| `setTarget`, `updateTarget`, `removeTarget` | POST, PATCH, DELETE `/{workspaceId}/targets…` | `targets.manage` | 403 outside the caller's teams; 409 `TARGET_EXISTS`, `VERSION_CONFLICT`; 400 `INACTIVE_MEMBER` |
| `getQuoteSettings`, `updateQuoteSettings` | `/{workspaceId}/settings/quotes` | Read: any member; write: Owner, Admin | Prefix |

## H. Cross-module contracts

| Used | Purpose |
|---|---|
| SAL `assertVisible`, `assertEditable`, `dealOwners`, `contactIdsOfDeal`, `setAmount(uow, actor, dealId, amount)` | Quote visibility, contacts, BR-SOP-009 |
| FIL `register`, `statusOf`; B3 | PDFs |
| SAL `wonByOwner(uow, workspaceId, owners, period)` | Attainment (BR-SOP-011) |
| TEN teams, scope, permissions; PLT B6, jobs, B2; AUD | |

| Offered | Purpose |
|---|---|
| `EVT-sales-operations.quote-status-changed.v1` (`quoteId`, `dealId`, `dealOwnerMembershipId`, `from`, `to`) | NTF (`QUOTE_STATUS_CHANGED` to the deal owner on expiry, acceptance or decline by someone else); AUT later |
| COM composer attachment source: quote PDFs of the conversation's linked deals | Send a quote by email (S7, BR-COM-015) |

## I. Security

**Threats** (threat-model section 3p on acceptance):

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-155 | I | A share link exposes other quotes, the deal or the workspace | Token per quote, hash stored, only the quote's own fields, identical 404s, expiry, revoke, B6 limits | AC-SOP-010 | Low |
| TM-156 | T | A sent quote is changed after the customer saw it | Immutability in the domain and a database check on lines of non-draft quotes; revisions are new versions | AC-SOP-005 | Low |
| TM-157 | T | Values injected into the PDF template run or mislead | Fixed template; values passed as data, never as template source; the process gets no credentials and the template loads nothing from outside | AC-SOP-008 | Low |
| TM-158 | T | Money totals drift or differ between screen and PDF | Exact decimals, one rounding rule in one domain service used by both | AC-SOP-003 | Low |
| TM-159 | D | PDF rendering exhausts the small host | One PDF at a time in its own process, 30-second limit, at most 200 lines, worker limited to 448 MiB; measured by S-B (D201) | AC-SOP-008 | Low |

## J. UI and UX

Mockups: [products.html](../../../design/mockups/products.html) (catalog), [quote-detail.html](../../../design/mockups/quote-detail.html) (quote editor and its states) and [targets.html](../../../design/mockups/targets.html).

| View | Where | Content |
|---|---|---|
| Products | `/w/{workspaceId}/products`, sidebar under Sales | Table: name with description, SKU, unit, price; search; Active, Archived or All; New product, edit, archive, restore |
| Quotes on a deal | "Quotes" panel on the deal page | Number, version, status, total, valid until; New quote |
| Quote | `/w/{workspaceId}/quotes/{id}` | Header with number, status, deal and contact; lines table (add from catalog with search, or a typed line; quantity, price, discount, total); subtotal; valid until; note; actions by state: Send, Download PDF, Email, Share link, Revise, Record accepted or declined; version history |
| Quote numbers | `/w/{workspaceId}/settings/quotes` | Prefix and the next number; read-only for Managers and Reps |
| Shared quote | `/q/{token}` | The quote as a clean document with Download PDF; no Folio navigation |
| Targets | `/w/{workspaceId}/targets`, sidebar under Sales | Quarter or month, with steps to the ones before and after; members and teams with target, amount won and a progress bar (percent and what is missing as text outside the bar); set, change and remove a target |

States per ui-ux §10. A sent quote says that it can't be changed and offers Revise. Expired, replaced and answered quotes say so above the lines. "PDF and links" on the quote page holds Download PDF, Email and Share link. An address is shown once, right after it is made.

## K. Non-functional

| Item | Target (proposed) |
|---|---|
| Totals of a 200-line quote | Under 10 ms, identical on screen and PDF |
| PDF of a 50-line quote | p95 under 10 s from send. Rendering alone: 264 ms at worst in spike S-B (D201) |
| Shared quote page | p95 under 300 ms |

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-SOP-001 | Unit | Money: rounding, discounts, bounds, exact decimals, totals equal on every path |
| TC-SOP-002 | Integration | Catalog: SKU rules, archive, permissions |
| TC-SOP-003 | Integration | Quotes: lines and snapshots, states, immutability, revisions, numbering under concurrency, expiry in the workspace time zone, acceptance and the deal amount, visibility |
| TC-SOP-004 | Integration | PDF rendering through Files, share links (hash, expiry, revoke, identical 404s, headers, limits) |
| TC-SOP-005 | Integration | Targets: subjects, periods, metrics, permissions, attainment from deals |
| TC-SOP-006 | Browser | Products, quote editor in each state, shared page, targets; 390 and 1440 px; keyboard |
| TC-SOP-007 | Performance | Spike S-B: PDF engine memory and latency on the target host, kept as a repeatable script: `scripts/spike-pdf.mjs` |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-SOP-001 to AC-SOP-016.

## M. Plan (milestone M21; chores in the [roadmap](../../implementation-plan.md#m21--sales-operations))

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M21-C01 | Product catalog and page | AC-SOP-001–002, 014 | M20 done |
| M21-C02 | Quotes: lines, money, states, revisions, numbering, expiry, acceptance; deal panel and quote page | AC-SOP-003–007, 015 | M21-C01 |
| M21-C03 | PDF rendering and share links; email attachment source | AC-SOP-008–010 | M21-C02, M17-C02; spike S-B passed |
| M21-C04 | Targets and attainment; targets page; merge and erasure participants | AC-SOP-011–013, 016 | M21-C02 |

## N. Readiness

**M21-C01 to C04 are built** (D196, D197, D198, D201).

`[OPEN]`: tax and legal numbering (jurisdiction, W10); default validity (proposed 30 days) and link expiry margin (proposed 30 days) to confirm; whether a draft quote can be deleted (today it stays, D197).

## Expansion: invoices and payments, proposed (D145)

Status: **Proposed 2026-12-21 (D145, expansion batch D138). Accepted 2026-12-21 (D150).** Adds CAP-092 and CAP-093. Folio does not become accounting software: no ledgers, no tax filing.

### In plain terms

When a quote is accepted, a member turns it into an **invoice** with one click. The invoice gets a number, a due date and a PDF. The customer pays by bank transfer (the member records it) or through a **payment link** from the workspace's own payment account (for example Stripe). Folio marks the invoice paid when the payment arrives. Tax is not calculated until the owner answers the jurisdiction question.

### Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-SOP-010 | A member creates an invoice from an accepted quote (lines copied) or from scratch on a deal; drafts are editable | M29 |
| REQ-SOP-011 | Issuing gives the invoice its number and freezes it; issued invoices change only by void (with reason) | M29 |
| REQ-SOP-012 | Members record payments (amount, date, method, reference); the invoice moves to partly paid or paid; overdue shows after the due date | M29 |
| REQ-SOP-013 | An Owner connects the workspace's payment provider account; an issued invoice can have a hosted payment link; provider payments are recorded automatically | M29 |

### Rules

| ID | Rule |
|---|---|
| BR-SOP-014 | **Number**: `<prefix><year>-<sequence>` (default `INV-`), gap-free per workspace, given at issue in the issuing unit of work. Legal numbering rules per country `[OPEN]` (jurisdiction) |
| BR-SOP-015 | **States**: `DRAFT → ISSUED → PARTLY_PAID → PAID`; `ISSUED/PARTLY_PAID → VOID` (reason 1–500; recorded payments must be refunded outside Folio first). Overdue is derived: issued, unpaid, due date passed |
| BR-SOP-016 | **Money**: same decimal and rounding rule as quotes (BR-SOP-003); payments may not exceed the open amount; currency is the workspace currency |
| BR-SOP-017 | **Tax**: none until the jurisdiction answer; an invoice note can state tax terms. Release to customers who must issue tax invoices is blocked until then |
| BR-SOP-018 | **Payment link**: created by the provider for the open amount through an INT connection with the `payments` capability (recommended Stripe, workspace's own account); webhook through B7, idempotent by provider payment ID; Folio stores no card data |
| BR-SOP-019 | **Permissions**: `invoices.write` (Owner, Admin, Manager; Reps on their own deals), `invoices.issue` and `payments.record` (Owner, Admin, Manager), `payments.connect` (Owner) |

### Database

`invoices` (`id`, `workspace_id`, `deal_id`, `quote_id`, `number`, `status`, `issued_at`, `due_date`, `contact_id`, `lines` snapshot as `invoice_lines`, `total_minor`, `paid_minor`, `note`, `void_reason`, `payment_link_url`, `version`), `invoice_lines`, `invoice_payments` (`invoice_id`, `amount_minor`, `paid_on`, `method`, `reference`, `provider_payment_id` unique, `recorded_by`), `invoice_number_sequences`.

### API

| Operation ID | Method and path | Permission |
|---|---|---|
| `createInvoice`, `updateInvoice` | POST, PATCH `/{workspaceId}/invoices…` (`fromQuoteId` optional) | `invoices.write` |
| `issueInvoice`, `voidInvoice` | POST `…/invoices/{id}/issue`, `/void` | `invoices.issue` |
| `recordPayment` | POST `…/invoices/{id}/payments` | `payments.record` |
| `createPaymentLink` | POST `…/invoices/{id}/payment-link` | `invoices.issue` |
| `listInvoices`, `getInvoice`, `getInvoicePdf` | GET | Deal visibility |
| `receivePaymentWebhook` | POST `/webhooks/payments/{connectionId}` | Provider signature |

Event: `EVT-sales-operations.invoice-paid.v1` when an invoice becomes paid (consumer: Integrations outbound webhooks).

### Security

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-183 | T | An issued invoice is changed after sending | Frozen at issue; void only, audited | AC-SOP-018 | Low |
| TM-184 | S | Forged payment webhook marks an invoice paid | Provider signature, ledger, amount checked against provider | AC-SOP-021 | Low |
| TM-185 | T | Two issues create duplicate or skipped numbers | Sequence row lock in the issuing unit of work | AC-SOP-019 | Low |

### UI

Mockup: [invoice-detail.html](../../../design/mockups/invoice-detail.html) (draft, issued with payment link, paid; record payment dialog). Deal page gets an Invoices panel beside Quotes.

### Tests

| ID | Level | Covers |
|---|---|---|
| TC-SOP-008 | Integration | Invoices: from quote, edit draft, issue, numbering under concurrency, void, money rules |
| TC-SOP-009 | Integration | Payments: manual, over-payment, provider link and webhook with a fake provider, idempotency |
| TC-SOP-010 | Browser | Invoice page states, record payment, deal panel; 390 and 1440 px; keyboard |

Criteria: AC-SOP-017 to AC-SOP-024 in [acceptance criteria](acceptance-criteria.md#expansion-invoices-and-payments-proposed-d145).

### Plan

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M29-C01 | Invoices, numbering, issue, void, PDF, manual payments; screens | AC-SOP-017–020, 024 | M28 done; jurisdiction answer for numbering and tax |
| M29-C02 | Payment provider connection, payment links, webhooks | AC-SOP-021–023 | M29-C01; payment provider chosen |
