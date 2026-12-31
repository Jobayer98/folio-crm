# MOD-BIL Billing: acceptance criteria

Status: Accepted 2026-12-21 (D140, D150).
Authoritative for: `AC-BIL-*`. Tests are in specification §L. Categories as in [Files](../files/acceptance-criteria.md).

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-BIL-001 | Given a new workspace, then it is `TRIALING` on the default plan with `trial_ends_at` set; at trial end without payment it becomes `LOCKED` | 001, 002 | TC-BIL-001 | S, X |
| AC-BIL-002 | Given a plan, then its entitlements contain only keys from the closed list; an unknown key fails seeding | 001 | TC-BIL-001 | V |
| AC-BIL-003 | Given the Owner, when they start checkout or open the portal, then they get a provider URL and Folio stores no card data | 003 | TC-BIL-004 | S |
| AC-BIL-004 | Given a valid webhook, then the subscription state changes once; the same event again changes nothing | 004 | TC-BIL-002 | S, D |
| AC-BIL-005 | Given a webhook with a bad signature, then 400 and nothing changes | 004 | TC-BIL-002 | A |
| AC-BIL-006 | Given webhooks arriving out of order, then the final state matches the provider's current subscription | 004 | TC-BIL-002 | C, R |
| AC-BIL-007 | Given a workspace at its seat limit, when someone invites a member, then 402 `SEAT_LIMIT`; after a member leaves, the invite works | 005 | TC-BIL-003 | B |
| AC-BIL-008 | Given two concurrent metered actions that together pass the limit, then exactly one succeeds and the other gets 402 `PLAN_LIMIT` | 005 | TC-BIL-003 | C, B |
| AC-BIL-009 | Given a failed payment, then the state is `PAST_DUE` with a grace end; given payment within grace, then `ACTIVE` | 006 | TC-BIL-001 | S, R |
| AC-BIL-010 | Given a `LOCKED` workspace, then reads and exports work, writes return 402 `WORKSPACE_LOCKED` except those that only take access away, every public endpoint built so far refuses submissions, and no data is deleted | 006, 008 | TC-BIL-003 | X |
| AC-BIL-011 | Given a cancellation, then the state is `CANCELING` until the period end, then `LOCKED` | 008 | TC-BIL-002 | S |
| AC-BIL-012 | Given an Admin, then they see billing but get 403 on checkout, portal and cancel; a Manager or Rep gets 403 on everything | 007 | TC-BIL-004 | A |
| AC-BIL-013 | Given each state, then the billing page and the matching banner render at 390 and 1440 px, keyboard only | 007 | TC-BIL-005 | S |
| AC-BIL-014 | Given trial end in 7 days, a payment failure, or lock in 3 days, then the Owner gets one email each, and the app shows the matching banner | 007 | TC-BIL-004 | S |
| AC-BIL-015 | Given one free seat and two open invitations accepted at the same time, then one succeeds and the other gets 402 `SEAT_LIMIT`; reactivating a member at the limit is refused too | 005 | TC-BIL-003 | C, B |
| AC-BIL-016 | Given a change to a plan below current usage, then members, active rules and keys keep working, adding or activating more returns 402, and no run history is deleted for 30 days | 005 | TC-BIL-003 | X |
| AC-BIL-017 | Given a `LOCKED` workspace, then its automation, email sync and imports do nothing, and continue after payment without a row done twice | 006 | TC-BIL-003 | X, R |
| AC-BIL-018 | Given a workspace from before billing, when billing is switched on, then it is `TRIALING` with a full trial, and running the step again changes nothing | 002 | TC-BIL-001 | S, D |
| AC-BIL-019 | Given a planned change to a plan without some modules, then the billing page names them and the date, each Owner gets one email, their lists can be exported until the change and answer 402 after it; modules without an export are named as such | 007 | TC-BIL-006 | S, X |
| AC-BIL-020 | Given the same plan with another date or interval, or a plan that loses nothing, then no new email; given the change was removed, made, canceled or is late, or the workspace waits for erasure, then a waiting email is not sent | 007 | TC-BIL-006 | D, B |
| AC-BIL-021 | Given modules that go, then Owners and Admins see the export buttons on the billing page and a banner in the last 7 days, and "Choose a plan" offers the export before paying, at 390 to 1440 px and with the keyboard | 007 | TC-BIL-005 | S |
