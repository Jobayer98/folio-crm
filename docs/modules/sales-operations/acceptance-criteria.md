# MOD-SOP Sales operations: acceptance criteria

Status: Accepted 2026-12-21 (D136, D150).
Purpose: testable criteria for every Sales operations requirement.
Depends on: [specification](specification.md).
Authoritative for: `AC-SOP-*`. Test IDs (`TC-SOP-*`) are defined in specification section L.

## In plain terms

These checks prove that quote totals are exact and identical everywhere, that a sent quote never changes, that a shared link shows one quote and nothing else, and that targets are computed from the deals themselves.

Categories: **S** success, **V** invalid input, **A** unauthorized, **T** cross-tenant, **D** duplicate request, **C** concurrency, **M** missing record, **X** invalid state, **I** integration failure, **E** empty, **L** large data, **B** boundary, **R** recovery.

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-SOP-001 | Given a duplicate SKU (any case, archived included), a negative price or more than 2 decimals, when a product is saved, then 400 or 409 `SKU_EXISTS` | 001 | TC-SOP-002 | V |
| AC-SOP-002 | Given a Manager or Rep, when they change the catalog, then 403; an archived product stays on existing quote lines and leaves the picker | 001 | TC-SOP-002 | A, X |
| AC-SOP-003 | Given lines with quantities, prices and discounts at their bounds, then each line total and the subtotal follow BR-SOP-002 exactly, and the API, page and PDF show the same numbers | 002 | TC-SOP-001 | S, B |
| AC-SOP-004 | Given a catalog line on a quote, when the product's price changes later, then the line keeps the price it was added with | 002 | TC-SOP-003 | S |
| AC-SOP-005 | Given a sent quote, when its lines or fields are changed, then 409 `QUOTE_NOT_DRAFT`, also at the database level; revising creates version 2 with the same number, and sending it supersedes version 1 | 003 | TC-SOP-003 | X |
| AC-SOP-006 | Given two quotes created at once in one workspace, then their numbers differ; a quote past valid-until in the workspace time zone becomes `EXPIRED` and its deal owner is notified | 004, 006 | TC-SOP-003 | C, X |
| AC-SOP-007 | Given acceptance with "set the deal amount", then the deal's amount equals the quote total, its stage is unchanged, and both changes are audited; a member who cannot edit the deal gets 403 | 006 | TC-SOP-003 | S, A |
| AC-SOP-008 | Given a sent quote, then a PDF is rendered from the fixed template with escaped values, stored through Files as generated, and never changes afterwards | 004 | TC-SOP-004 | S |
| AC-SOP-009 | Given a share link, then it opens the quote and its PDF without cookies, counts the view, and after revoke or expiry returns the same 404 as an unknown token; a draft quote cannot be shared | 005 | TC-SOP-004 | X, A |
| AC-SOP-010 | Given a shared quote page, then it shows only that quote's fields and PDF, never other quotes, deal details or workspace data, and sends `noindex` and `no-store` | 005 | TC-SOP-004 | A |
| AC-SOP-011 | Given a Rep, then they see only their own targets; a Manager sets targets only for their teams and members (403 otherwise); a second target for the same subject, period and metric returns 409 | 007, 008 | TC-SOP-005 | A, D |
| AC-SOP-012 | Given deals won in and outside a quarter, then attainment counts only those won in the quarter in the workspace time zone, by the owner at view time | 007 | TC-SOP-005 | S |
| AC-SOP-013 | Given an erased workspace, then products, quotes, lines, links, PDFs and targets are gone; given a contact merge, quotes point to the survivor | 009 | TC-SOP-005 | R |
| AC-SOP-014 | Given the products page, then states render at 390 and 1440 px, keyboard only | 001 | TC-SOP-006 | S |
| AC-SOP-015 | Given the quote page in each state and the deal's quotes panel, then states render at 390 and 1440 px, keyboard only | 003 | TC-SOP-006 | S |
| AC-SOP-016 | Given the targets page and the shared quote page, then states render at 390 and 1440 px, keyboard only, with progress text outside the bars | 007 | TC-SOP-006 | S |

## Expansion: invoices and payments, proposed (D145)

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-SOP-017 | Given an accepted quote, then an invoice draft is created with its lines copied; a quote that is not accepted is refused with 409 | 010 | TC-SOP-008 | S, X |
| AC-SOP-018 | Given an issued invoice, then any edit returns 409; void needs a reason and is audited | 011 | TC-SOP-008 | X |
| AC-SOP-019 | Given two invoices issued at once, then they get consecutive numbers with no gap and no duplicate | 011 | TC-SOP-008 | C |
| AC-SOP-020 | Given an invoice of $1,000.00, then a $400.00 payment makes it partly paid, $600.00 more makes it paid, and a payment over the open amount returns 400 | 012 | TC-SOP-009 | S, B |
| AC-SOP-021 | Given a payment webhook with a bad signature, then nothing changes; given the same valid payment twice, then it is recorded once | 013 | TC-SOP-009 | A, D |
| AC-SOP-022 | Given a payment link, then it is for the open amount and Folio stores only the provider's link and payment IDs | 013 | TC-SOP-009 | S |
| AC-SOP-023 | Given a Rep, then they draft invoices on their own deals but get 403 on issue, record payment and connect | 010, 012, 013 | TC-SOP-009 | A |
| AC-SOP-024 | Given the invoice page in draft, issued, overdue, partly paid, paid and void states, then it renders at 390 and 1440 px, keyboard only | 011, 012 | TC-SOP-010 | S |
