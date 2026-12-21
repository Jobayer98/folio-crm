# MOD-MKT Marketing: acceptance criteria

Status: Accepted 2026-12-21 (D143, D150).
Authoritative for: `AC-MKT-*`. Tests are in specification §L. Categories as in [Files](../files/acceptance-criteria.md).

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-MKT-001 | Given a segment with an invalid condition or a 101st segment, then 400 naming the problem; a valid one shows a count | 001 | TC-MKT-001 | V, B |
| AC-MKT-002 | Given a Manager who sees only their team's contacts, then their campaign's recipients are only contacts they can see | 001 | TC-MKT-002 | A |
| AC-MKT-003 | Given a campaign with an unknown merge field, no postal address set, or an empty subject, then sending is refused with the reason | 003 | TC-MKT-001 | V |
| AC-MKT-004 | Given a test send, then only the author receives it, marked as a test, and no counts change | 003 | TC-MKT-003 | S |
| AC-MKT-005 | Given a segment with 3 subscribed, 1 unsubscribed, 1 unknown and 1 suppressed person, then exactly 3 messages are sent and the others are listed with why | 002, 004 | TC-MKT-002 | S |
| AC-MKT-006 | Given a worker crash mid-send, when sending resumes, then nobody gets a second copy | 004 | TC-MKT-003 | R, D |
| AC-MKT-007 | Given 50 messages left this month and 80 recipients, then 50 send, the campaign is `PAUSED`, and the author is told | 004 | TC-MKT-003 | B |
| AC-MKT-008 | Given a recipient who clicks unsubscribe, or a one-click POST, then their email consent becomes `UNSUBSCRIBED` and no later campaign reaches them | 005 | TC-MKT-004 | S |
| AC-MKT-009 | Given a hard bounce or complaint event, then the address is suppressed once, even if the event repeats | 006 | TC-MKT-003 | S, D |
| AC-MKT-010 | Given a click token, then it redirects only to the URL stored for that link; a tampered token returns 404 | 008 | TC-MKT-004 | A |
| AC-MKT-011 | Given a sent campaign, then counts for delivered, bounced, unique clicks, unsubscribed, failed and suppressed match the recipient rows | 008 | TC-MKT-003 | S |
| AC-MKT-012 | Given a WhatsApp campaign, then only approved marketing templates can be chosen and only people subscribed to WhatsApp receive it | 007 | TC-MKT-004 | V, A |
| AC-MKT-013 | Given a Rep, then campaigns and segments return 403; a Manager can draft but not send unless a role grants `campaigns.send` | 004 | TC-MKT-002 | A |
| AC-MKT-014 | Given the campaign list, editor and statistics, then loading, empty, error and data states render at 390 and 1440 px, keyboard only | 008 | TC-MKT-005 | S |
