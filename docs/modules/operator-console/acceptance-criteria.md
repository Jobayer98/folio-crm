# MOD-OPS Operator console: acceptance criteria

Status: Proposed 2026-12-24, accepted by the owner the same day (D205). AC-OPS-001 updated 2026-12-26 (D216).
Authoritative for: `AC-OPS-*`. Tests are in specification §L. Categories as in [Files](../files/acceptance-criteria.md).

## Phase 1: safe base

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-OPS-001 | Given a server without operators, the setup command invites one Super Admin and refuses when an active one exists. Configured API starts against an empty console queue exactly one invitation even concurrently. With any existing operator, startup changes nothing | 001 | TC-OPS-001 | S, X |
| AC-OPS-002 | Given a correct password, then nothing but the code step opens; with the correct code the session starts; the same code a second time is refused | 001 | TC-OPS-001 | S, A |
| AC-OPS-003 | Given an unknown email, a wrong password or a suspended operator, then the answer is the same; three wrong codes need the password again; repeated failures lock the account | 001 | TC-OPS-001 | A, V |
| AC-OPS-004 | Given a reset link, then it works once within 30 minutes, ends all sessions and still asks for the code | 001 | TC-OPS-001 | S, B |
| AC-OPS-005 | Given a session idle or older than allowed, or an operator suspended or given another role, then the next request follows the new state | 001 | TC-OPS-001 | B, X |
| AC-OPS-006 | Given a CRM user's session, then every operator operation answers 401; an operator's session opens nothing in the CRM | 001 | TC-OPS-001 | A |
| AC-OPS-007 | Given each built-in role and each operation in the contract, then the result is allowed or 403 exactly as the role table says, and a new operation without a permission fails the test | 002 | TC-OPS-002 | A |
| AC-OPS-008 | Given the operator database role, then reading any customer record, message, password hash, token or secret fails in the database, and so does writing any table of another module | 004 | TC-OPS-003 | A |
| AC-OPS-009 | Given a new table in the database, then the operator role has no right on it until one is granted, and the test lists all rights it has | 004 | TC-OPS-003 | A, X |
| AC-OPS-010 | Given a change, then its log entry is in the same transaction: when writing the entry fails, nothing changes | 003 | TC-OPS-004 | D, R |
| AC-OPS-011 | Given a refused or failed action, then it is logged as denied or failed; no role of the application can change or delete an entry | 003 | TC-OPS-004 | A |
| AC-OPS-012 | Given a change of a password, code or secret, then the log says that it changed and holds no part of it | 003 | TC-OPS-004 | A |
| AC-OPS-013 | Given each role, then sidebar, search, buttons and counts show only what it may use, and a direct address shows "Access denied" | 005 | TC-OPS-019 | A |
| AC-OPS-014 | Given the shell at 390, 768, 1024 and 1440 px, then all pages can be reached, nothing overflows, and everything works with the keyboard alone | 005 | TC-OPS-019 | S |
| AC-OPS-015 | Given a table, then search, filters, sorting, columns and page survive a reload through the address, and a change of filter returns to the first page | 005 | TC-OPS-019 | S |
| AC-OPS-016 | Given an export, then it has the filtered rows, stops at 10,000 and says so, is logged, and a cell starting with `=` cannot run as a formula | 005 | TC-OPS-004 | S, B, A |
| AC-OPS-017 | Given a slow, empty, failed or missing answer, then each screen shows its skeleton, empty, error or not-found state, and a failed dialog keeps the text typed | 005 | TC-OPS-019 | R |
| AC-OPS-018 | Given an operator, then they can change their name, title, password and preferences and end their sessions, but not their email or role | 026 | TC-OPS-005 | S, A |
| AC-OPS-019 | Given an invitation to an address outside the allowed domains, or to an existing operator, then 400 or 409; a valid one works once, for 72 hours | 024 | TC-OPS-005 | V, D |
| AC-OPS-020 | Given two active Super Admins who suspend each other at the same moment, then one succeeds and one active Super Admin remains | 024 | TC-OPS-005 | C |
| AC-OPS-021 | Given an operator, then changing their own role or status is refused, and so is giving a permission they lack; without the role Super Admin, suspending a Super Admin, changing their role, resetting their code or giving someone that role is refused | 024 | TC-OPS-005 | A |
| AC-OPS-022 | Given a suspension or a reset of the code, then a reason is required, their sessions end, and after a reset the next sign-in enrols a new code | 024 | TC-OPS-005 | S, V |
| AC-OPS-023 | Given a custom role, then an empty one, a used name or a change to a built-in one is refused, and one in use cannot be deleted | 024 | TC-OPS-005 | V |
| AC-OPS-024 | Given the audit log, then filters combine, an entry shows before and after, and there is no way to change it | 003 | TC-OPS-004 | S |
| AC-OPS-025 | Given the business list and each tab, then the figures match the database, and records of customers appear as numbers only | 007 | TC-OPS-006 | S, A |
| AC-OPS-026 | Given an ID that does not exist, then 404 with nothing else; given 10,000 businesses, then each page keeps the target time | 007 | TC-OPS-006 | V, L |
| AC-OPS-027 | Given a suspension without category, note or the correct name, then 400 and nothing changes | 008 | TC-OPS-006 | V |
| AC-OPS-028 | Given a suspended business, then members, API keys and public forms are refused within a minute, and automations, reminders, imports, sync and mail do nothing | 008 | TC-OPS-006 | S, X |
| AC-OPS-029 | Given a suspended business, then its data, subscription and billing are unchanged, and its members can work in their other workspaces | 008 | TC-OPS-006 | X |
| AC-OPS-030 | Given a reactivation, then waiting work continues, nothing runs twice, and reminders and mail whose time has passed are not sent | 008 | TC-OPS-006 | R |
| AC-OPS-031 | Given a member of a suspended workspace, then they see the suspended page without the internal note, and an Owner can open Billing, support, export and erasure | 008 | TC-OPS-020 | S |
| AC-OPS-032 | Given the user list and each tab, then the figures match the database and no hash, token or password appears in any answer | 009 | TC-OPS-007 | S, A |
| AC-OPS-033 | Given a disabled user, then sign-in and reset are refused with the usual answer, all sessions end within a minute, and memberships stay | 009 | TC-OPS-007 | S, X |
| AC-OPS-034 | Given a user locked after failures, then the correct password is refused until an operator unlocks it or the user resets the password by email | 009 | TC-OPS-007 | B |
| AC-OPS-035 | Given sessions of a user, then ending one leaves the others, and ending one that is already over changes nothing | 009 | TC-OPS-007 | S, D |
| AC-OPS-036 | Given a stopped component, then it shows as down and starts no false "healthy"; without measurements it shows as unknown | 019 | TC-OPS-008 | R |
| AC-OPS-037 | Given measurements, then availability, latency, error rate and the 90-day strip match them for each range | 019 | TC-OPS-008 | S |
| AC-OPS-038 | Given a dead job, when two operators retry it at once, then it runs once more; work already done is skipped | 020 | TC-OPS-008 | C, D |
| AC-OPS-039 | Given a pending job, then cancelling needs a reason and it never runs; a running or completed one gets 409 | 020 | TC-OPS-008 | S, V |
| AC-OPS-040 | Given a job or a webhook with customer data in it, then no answer of the API contains a value outside the allowlist | 020, 021 | TC-OPS-008 | A |
| AC-OPS-041 | Given a replay, then a new linked delivery appears; an incoming one already applied changes nothing; expired content gives 409 | 021 | TC-OPS-008 | D, B |
| AC-OPS-042 | Given known data, then each overview figure, trend and attention item matches it, for each range and month boundary | 006 | TC-OPS-009 | S, B |
| AC-OPS-043 | Given a role without billing rights, then revenue is absent from the overview's answer, not only from the screen | 006 | TC-OPS-009 | A |
| AC-OPS-044 | Given an incident, dead job, failed payment or access decision, then the operators allowed to see it get one notice each; reading all clears the count | 005 | TC-OPS-009 | S, D |

## Phase 2: money

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-OPS-045 | Given a draft with any error of BR-OPS-020, then publishing gives 409 and names each; with only warnings it publishes | 010 | TC-OPS-010 | V |
| AC-OPS-046 | Given a published version, then nothing can change it, and subscribers keep their version, price and limits after a new one | 010 | TC-OPS-010 | X |
| AC-OPS-047 | Given two operators editing one draft, then the second save on an old version gets 409 and loses nothing silently | 010 | TC-OPS-010 | C |
| AC-OPS-048 | Given Stripe fails while publishing, then the version stays a draft, and trying again creates no second price | 010 | TC-OPS-010 | R, D |
| AC-OPS-049 | Given the default plan, then archiving is refused; another archived plan is no longer offered and its subscribers continue | 010 | TC-OPS-010 | V, X |
| AC-OPS-050 | Given the plans from before the portal, then each becomes version 1 with the same price and limits, and no subscription changes | 010 | TC-OPS-010 | X, R |
| AC-OPS-051 | Given the comparison, then it shows published versions or drafts and marks what differs | 010 | TC-OPS-019 | S |
| AC-OPS-052 | Given a coupon with a used code, wrong pattern, more than 100 percent, end before start or no plan, then 400 or 409 | 013 | TC-OPS-011 | V |
| AC-OPS-053 | Given one redemption left and two businesses using it at once, then one gets it | 013 | TC-OPS-011 | C, B |
| AC-OPS-054 | Given a used coupon, then code and discount cannot change and the limit cannot go below what is used; disabling keeps discounts already given | 013 | TC-OPS-011 | V, X |
| AC-OPS-055 | Given an add-on, then the entitlement rises by its amount after Stripe confirms and falls when it ends | 013 | TC-OPS-011 | S |
| AC-OPS-056 | Given invoices and payments at Stripe, then the lists match them once each, also when messages arrive twice or out of order | 012 | TC-OPS-012 | D, R |
| AC-OPS-057 | Given a refund below 0.50 or above what is left, then 400 or 409; two at once never pass the payment | 012 | TC-OPS-012 | B, C |
| AC-OPS-058 | Given Stripe does not answer a refund or retry, then the screen says the result is unknown, and trying again never charges or refunds twice | 012 | TC-OPS-012 | R, D |
| AC-OPS-059 | Given a paid or void invoice, then retry is refused; given an open one, then the result appears when Stripe reports it | 012 | TC-OPS-012 | V, S |
| AC-OPS-060 | Given known payments, coupons, annual plans and refunds, then MRR and net revenue follow BR-OPS-028, and two currencies are not added | 012 | TC-OPS-012 | S, B |
| AC-OPS-061 | Given an upgrade, then it applies now and the preview matches the amount Stripe adds; a downgrade waits for the renewal and can be removed | 011 | TC-OPS-013 | S |
| AC-OPS-062 | Given a plan below current use, then the dialog names each exceeded limit and lost module, and nothing is deleted after the change | 011 | TC-OPS-013 | X |
| AC-OPS-063 | Given a trial, then 3, 7 or 14 days are added once with a reason; an expired one reopens and the business can write again | 011 | TC-OPS-013 | S, V |
| AC-OPS-064 | Given a paused subscription, then nothing is charged and the business is read-only; resuming starts a new period today | 011 | TC-OPS-013 | S, X |
| AC-OPS-065 | Given a cancellation at period end, then access lasts until then and it can be undone; an immediate one makes the business read-only now, without a refund | 011 | TC-OPS-013 | S |
| AC-OPS-066 | Given an action that the state does not allow, then 409 and nothing is sent to Stripe | 011 | TC-OPS-013 | V |

## Phase 3: product control

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-OPS-067 | Given each combination of availability, flag, plan and role, then a feature is open only when all four allow it, in the API as well as on screen | 014 | TC-OPS-014 | A |
| AC-OPS-068 | Given a module set to "planned", then it disappears for businesses, its data stays, and a plan version with it cannot be published | 014 | TC-OPS-014 | X |
| AC-OPS-069 | Given a rollout raised step by step, then every business that had the feature keeps it, and the share is close to the percentage | 015 | TC-OPS-014 | S, B |
| AC-OPS-070 | Given the global switch off, then no business has the feature within a minute, also included ones; switching on restores the earlier rules | 015 | TC-OPS-014 | X |
| AC-OPS-071 | Given a flag change, then the preview's numbers match the result, a reason is required and the history shows it; the key can never change | 015 | TC-OPS-014 | S, V |
| AC-OPS-072 | Given a flag that cannot be read, then the feature is off and the CRM keeps working | 015 | TC-OPS-014 | R |
| AC-OPS-073 | Given a stored secret, then no answer, log or error contains more than its last four characters | 016 | TC-OPS-015 | A |
| AC-OPS-074 | Given a new secret that fails the test, then the old one stays in use | 016 | TC-OPS-015 | R, V |
| AC-OPS-075 | Given a disabled provider, then sync stops and its webhooks are refused; enabling continues the same connections without loss of their settings | 016 | TC-OPS-015 | S, R |
| AC-OPS-076 | Given a provider's connections and logs, then business, state and error codes appear, never tokens or customer content | 016 | TC-OPS-015 | A |
| AC-OPS-077 | Given an unknown or missing required variable, or HTML, then publishing is refused or the text appears as plain text | 017 | TC-OPS-016 | V, A |
| AC-OPS-078 | Given a published version, then the next email uses it; restoring an old one makes a draft and sends nothing | 017 | TC-OPS-016 | S |
| AC-OPS-079 | Given a test send, then it goes only to the operator's own address | 017 | TC-OPS-016 | A |
| AC-OPS-080 | Given a stored template that cannot be used, then the email from the code is sent and operators see an error | 017 | TC-OPS-016 | R |
| AC-OPS-081 | Given an announcement for all, for businesses or for plans, then exactly their members see it, from its start to its end | 018 | TC-OPS-016 | S, B, T |
| AC-OPS-082 | Given a scheduled announcement, then editing makes it a draft; a published one cannot be edited; archiving removes it from the CRM | 018 | TC-OPS-016 | S, V |
| AC-OPS-083 | Given an info announcement, then a member closes it for good; a critical one stays; text with markup appears as plain text | 018 | TC-OPS-020 | S, A |

## Phase 4: support

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-OPS-084 | Given a member, then they can write to support and see their own requests; another workspace's request gives 404 | 022 | TC-OPS-017 | S, T |
| AC-OPS-085 | Given a reply, then the requester gets one email, the status is pending and the ticket has an assignee; an answer reopens it | 022 | TC-OPS-017 | S, D |
| AC-OPS-086 | Given an internal note, then no answer or email on the customer's side contains it | 022 | TC-OPS-017 | A |
| AC-OPS-087 | Given an empty message, one over 2,000 characters, or many requests in a short time, then 400 or 429 | 022 | TC-OPS-017 | V, B |
| AC-OPS-088 | Given the help form and the list of requests, then they work at 390 and 1440 px with the keyboard alone | 022 | TC-OPS-020 | S |
| AC-OPS-089 | Given a request for access, then nothing opens before an Owner approves; an Admin, Manager or Rep cannot decide | 023 | TC-OPS-017 | A |
| AC-OPS-090 | Given approved access, then only the approved scopes open, read only, for that business, for the operator who asked | 023 | TC-OPS-017 | A, T |
| AC-OPS-091 | Given the end of the time, or an end by either side, then the next request is refused | 023 | TC-OPS-017 | B, X |
| AC-OPS-092 | Given approve and withdraw at the same moment, then one wins and both sides see the same state | 023 | TC-OPS-017 | C |
| AC-OPS-093 | Given any scope, then no answer contains leads, deals, contacts, companies, activities, files or conversations | 023 | TC-OPS-003 | A |
| AC-OPS-094 | Given access, then each view is in the operator log and in the Owner's list | 023 | TC-OPS-017 | S |
| AC-OPS-095 | Given an Owner, then the page shows who asks, why, what and how long; the email's link opens this page and approves nothing by itself | 023 | TC-OPS-020 | S, A |

## Phase 5: settings

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-OPS-096 | Given a value outside its limits, then 400 names the field and nothing of the section is saved | 025 | TC-OPS-018 | V |
| AC-OPS-097 | Given a security-sensitive or destructive section, then `settings.manage` alone gives 403, and a missing reason or typed word gives 400 | 025 | TC-OPS-018 | A, V |
| AC-OPS-098 | Given a network list without the operator's own address, then it is refused; from outside the list even sign-in is refused | 025 | TC-OPS-018 | A, V |
| AC-OPS-099 | Given a new session length, password length or lock limit, then new sessions and passwords follow it; nobody is locked out by the change itself | 025 | TC-OPS-018 | S, B |
| AC-OPS-100 | Given registration by invitation or closed, then new workspaces are refused as described and invited members can still join | 025 | TC-OPS-018 | S |
| AC-OPS-101 | Given a blocked domain, then registration with it is refused, also in capitals or as a subdomain | 025 | TC-OPS-018 | V |
| AC-OPS-102 | Given an email configuration whose test fails, then the old one stays in use | 025 | TC-OPS-018 | R |
| AC-OPS-103 | Given a shorter retention, then only data older than the new period is removed at the next purge; a longer one removes nothing | 025 | TC-OPS-018 | B, X |
| AC-OPS-104 | Given maintenance with reading, then reads work and changes answer 503; without reading, the CRM shows the page; the portal, health checks and payment webhooks work | 025 | TC-OPS-018 | S, X |
| AC-OPS-105 | Given the end of maintenance, then waiting work continues and nothing runs twice | 025 | TC-OPS-018 | R |
| AC-OPS-106 | Given maintenance or its planned time, then members see the message in the CRM at 390 and 1440 px | 025 | TC-OPS-020 | S |
| AC-OPS-107 | Given new subscription defaults, then only new subscriptions use them | 025 | TC-OPS-018 | X |
| AC-OPS-108 | Given two operators saving the same section, then the second on the old version gets 409 | 025 | TC-OPS-018 | C |
| AC-OPS-109 | Given a notice kind switched off, then nobody gets it; each operator's own preferences apply to the rest | 025 | TC-OPS-018 | S |
| AC-OPS-110 | Given the switch for the administrators' code, then it cannot be turned off, on screen or through the API | 025 | TC-OPS-018 | A |
